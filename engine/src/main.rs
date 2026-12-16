//! pulse-engine: cross-platform system engine for dsh-pulse.
//! Line-delimited JSON-RPC over stdio: {"id":n,"method":"...","params":{...}}
//! -> {"id":n,"result":...} | {"id":n,"error":{"code","message"}}.
//! Clean-room implementation over public OS APIs (sysinfo + per-OS crates).
mod fs;
mod sys;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::io::{BufRead, Write};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use sysinfo::{Components, Disks, Networks, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

const RING_CAP: usize = 86_400; // 24h at 1Hz

#[derive(Clone, Copy)]
struct Sample {
    ts: u64,
    cpu: f32,
    mem: f32,
    disk_r: f64,
    disk_w: f64,
    net_rx: f64,
    net_tx: f64,
    temp: f32,
    freq: f32,
    mem_avail: f32,
    procs: u32,
}

struct Shared {
    sys: System,
    disks: Disks,
    networks: Networks,
    components: Components,
    ring: VecDeque<Sample>,
    slow: VecDeque<Sample>,
    events: VecDeque<Value>,
    tick: u64,
    last_request: Instant,
    last_slow_ts: u64,
    last_evt_ts: u64,
    started: Instant,
}

fn now_ts() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn refresh_all(s: &mut Shared, full: bool) {
    s.sys.refresh_cpu_usage();
    s.sys.refresh_memory();
    let slow = s.tick % 10 == 0;
    if full {
        let kind = ProcessRefreshKind::nothing().with_cpu().with_memory().with_disk_usage();
        let kind = if slow { kind.with_exe(UpdateKind::Always).with_cmd(UpdateKind::Always) } else { kind };
        s.sys.refresh_processes_specifics(ProcessesToUpdate::All, true, kind);
    }
    s.disks.refresh(true);
    s.networks.refresh(true);
    if slow { s.components.refresh(true); }
    let disk_r: f64 = s.disks.iter().map(|d| d.usage().read_bytes as f64).sum();
    let disk_w: f64 = s.disks.iter().map(|d| d.usage().written_bytes as f64).sum();
    let net_rx: f64 = s.networks.iter().map(|(_, n)| n.received() as f64).sum();
    let net_tx: f64 = s.networks.iter().map(|(_, n)| n.transmitted() as f64).sum();
    let mem = if s.sys.total_memory() > 0 {
        s.sys.used_memory() as f32 / s.sys.total_memory() as f32 * 100.0
    } else { 0.0 };
    let temp = s.components.iter().filter_map(|c| c.temperature()).filter(|t| *t > 0.0 && *t < 110.0).fold(0.0f32, f32::max);
    let freq = s.sys.cpus().first().map(|c| c.frequency() as f32).unwrap_or(0.0);
    let mem_avail = s.sys.available_memory() as f32 / 1048576.0;
    let procs = s.sys.processes().len() as u32;
    let sample = Sample { ts: now_ts(), cpu: s.sys.global_cpu_usage(), mem, disk_r, disk_w, net_rx, net_tx, temp, freq, mem_avail, procs };
    s.ring.push_back(sample);
    while s.ring.len() > RING_CAP { s.ring.pop_front(); }
    s.tick += 1;
    let now = now_ts();
    if now.saturating_sub(s.last_evt_ts) > 60 && (sample.cpu > 90.0 || sample.mem > 92.0) {
        s.last_evt_ts = now;
        s.events.push_back(json!({"ts": now, "kind": "threshold", "msg": format!("cpu {:.0}% mem {:.0}%", sample.cpu, sample.mem)}));
        while s.events.len() > 2000 { s.events.pop_front(); }
    }
    if now.saturating_sub(s.last_slow_ts) >= 30 {
        s.last_slow_ts = now;
        let last: Vec<Sample> = s.ring.iter().rev().take(30).cloned().collect();
        if !last.is_empty() {
            let n = last.len() as f64;
            let avg = Sample {
                ts: last[0].ts,
                cpu: last.iter().map(|x| x.cpu as f64).sum::<f64>() as f32 / n as f32,
                mem: last.iter().map(|x| x.mem as f64).sum::<f64>() as f32 / n as f32,
                disk_r: last.iter().map(|x| x.disk_r).sum::<f64>() / n,
                disk_w: last.iter().map(|x| x.disk_w).sum::<f64>() / n,
                net_rx: last.iter().map(|x| x.net_rx).sum::<f64>() / n,
                net_tx: last.iter().map(|x| x.net_tx).sum::<f64>() / n,
                temp: last.iter().map(|x| x.temp as f64).sum::<f64>() as f32 / n as f32,
                freq: last.iter().map(|x| x.freq as f64).sum::<f64>() as f32 / n as f32,
                mem_avail: last.iter().map(|x| x.mem_avail as f64).sum::<f64>() as f32 / n as f32,
                procs: last.iter().map(|x| x.procs as u64).sum::<u64>() as u32 / n as u32,
            };
            s.slow.push_back(avg);
            while s.slow.len() > 86400 { s.slow.pop_front(); }
        }
    }
}

fn err(code: &str, msg: String) -> Value { json!({"code": code, "message": msg}) }

fn overview(s: &Shared) -> Value {
    let cpus = s.sys.cpus();
    let per: Vec<f32> = cpus.iter().map(|c| c.cpu_usage()).collect();
    let mut disks: Vec<Value> = Vec::new();
    for d in s.disks.iter() {
        // APFS/Btrfs expose one physical disk per volume; dedupe identical devices.
        let dup = disks.iter().any(|p| p["name"] == json!(d.name().to_string_lossy()) && p["totalBytes"] == json!(d.total_space()));
        if dup { continue; }
        disks.push(json!({
            "name": d.name().to_string_lossy(),
            "mount": d.mount_point().to_string_lossy(),
            "totalBytes": d.total_space(),
            "availableBytes": d.available_space(),
            "readKiBps": d.usage().read_bytes as f64 / 1024.0,
            "writeKiBps": d.usage().written_bytes as f64 / 1024.0,
            "isRemovable": d.is_removable(),
        }));
    }
    let nets: Vec<Value> = s.networks.iter().map(|(name, n)| json!({
        "name": name,
        "receiveKiBps": n.received() as f64 / 1024.0,
        "sendKiBps": n.transmitted() as f64 / 1024.0,
        "mac": n.mac_address().to_string(),
    })).collect();
    let temps: Vec<Value> = s.components.iter().filter_map(|c| c.temperature().map(|t| json!({
        "label": c.label(), "celsius": t,
    }))).collect();
    json!({
        "cpu": {
            "usagePercent": s.sys.global_cpu_usage(),
            "perCore": per,
            "name": cpus.first().map(|c| c.brand().to_string()).unwrap_or_default(),
            "frequencyMhz": cpus.first().map(|c| c.frequency()).unwrap_or(0),
            "cores": cpus.len(),
            "physicalCores": sysinfo::System::physical_core_count().unwrap_or(0),
            "perCoreFreq": cpus.iter().map(|c| c.frequency()).collect::<Vec<_>>(),
        },
        "memory": {
            "totalMiB": s.sys.total_memory() / 1048576,
            "usedMiB": s.sys.used_memory() / 1048576,
            "availableMiB": s.sys.available_memory() / 1048576,
            "usedPercent": if s.sys.total_memory() > 0 { s.sys.used_memory() as f32 / s.sys.total_memory() as f32 * 100.0 } else { 0.0 },
            "swapTotalMiB": s.sys.total_swap() / 1048576,
            "swapUsedMiB": s.sys.used_swap() / 1048576,
        },
        "disks": disks,
        "networkAdapters": nets,
        "temperatures": temps,
        "processes": { "count": s.sys.processes().len() },
        "uptimeHours": System::uptime() as f64 / 3600.0,
        "sampleAgeSeconds": 0.0,
    })
}

fn processes(s: &Shared, p: &Value) -> Value {
    let sort = p.get("sort").and_then(|v| v.as_str()).unwrap_or("cpu");
    let limit = p.get("limit").and_then(|v| v.as_u64()).unwrap_or(40).min(500) as usize;
    let filter = p.get("nameContains").and_then(|v| v.as_str()).unwrap_or("").to_lowercase();
    let mut rows: Vec<Value> = s.sys.processes().iter().filter_map(|(pid, pr)| {
        let name = pr.name().to_string_lossy().to_string();
        if !filter.is_empty() && !name.to_lowercase().contains(&filter) { return None; }
        Some(json!({
            "pid": pid.as_u32(),
            "name": name,
            "cpuPercent": pr.cpu_usage(),
            "memoryMiB": pr.memory() / 1048576,
            "diskReadKiBps": pr.disk_usage().read_bytes as f64 / 1024.0,
            "diskWriteKiBps": pr.disk_usage().written_bytes as f64 / 1024.0,
            "status": format!("{:?}", pr.status()),
            "parentPid": pr.parent().map(|x| x.as_u32()),
            "exe": pr.exe().map(|x| x.to_string_lossy().to_string()),
            "startTime": pr.start_time(),
        }))
    }).collect();
    let key = |v: &Value| -> f64 {
        match sort {
            "memory" => v["memoryMiB"].as_f64().unwrap_or(0.0),
            "disk" => v["diskReadKiBps"].as_f64().unwrap_or(0.0) + v["diskWriteKiBps"].as_f64().unwrap_or(0.0),
            _ => v["cpuPercent"].as_f64().unwrap_or(0.0),
        }
    };
    rows.sort_by(|a, b| key(b).partial_cmp(&key(a)).unwrap_or(std::cmp::Ordering::Equal));
    rows.truncate(limit);
    json!({ "processes": rows, "total": s.sys.processes().len() })
}

fn process_detail(s: &Shared, p: &Value) -> Result<Value, Value> {
    let pid = p.get("pid").and_then(|v| v.as_u64()).ok_or_else(|| err("bad-request", "pid required".into()))?;
    let pr = s.sys.process(sysinfo::Pid::from_u32(pid as u32))
        .ok_or_else(|| err("not-found", format!("no process {pid}")))?;
    let children: Vec<u32> = s.sys.processes().iter()
        .filter(|(_, c)| c.parent().map(|x| x.as_u32() == pid as u32).unwrap_or(false))
        .map(|(cp, _)| cp.as_u32()).collect();
    Ok(json!({
        "pid": pid,
        "name": pr.name().to_string_lossy(),
        "exe": pr.exe().map(|x| x.to_string_lossy().to_string()),
        "cmd": pr.cmd().iter().map(|x| x.to_string_lossy().to_string()).collect::<Vec<_>>(),
        "parentPid": pr.parent().map(|x| x.as_u32()),
        "children": children,
        "cpuPercent": pr.cpu_usage(),
        "memoryMiB": pr.memory() / 1048576,
        "status": format!("{:?}", pr.status()),
        "startTime": pr.start_time(),
        "diskReadKiBps": pr.disk_usage().read_bytes as f64 / 1024.0,
        "diskWriteKiBps": pr.disk_usage().written_bytes as f64 / 1024.0,
    }))
}

fn history(s: &Shared, p: &Value) -> Value {
    let keys: Vec<String> = p.get("keys").and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
        .unwrap_or_else(|| vec!["cpu".into()]);
    let minutes = p.get("minutes").and_then(|v| v.as_u64()).unwrap_or(60).min(1440);
    let points = p.get("points").and_then(|v| v.as_u64()).unwrap_or(90).clamp(2, 200) as usize;
    let cutoff = now_ts() - minutes * 60;
    let source: &VecDeque<Sample> = if minutes > 1440 { &s.slow } else { &s.ring };
    let samples: Vec<&Sample> = source.iter().filter(|x| x.ts >= cutoff).collect();
    let bucket = (minutes * 60) as f64 / points as f64;
    let mut series = serde_json::Map::new();
    let mut at: Vec<u64> = Vec::new();
    for k in &keys {
        let mut mean = Vec::new(); let mut max = Vec::new();
        at.clear();
        for i in 0..points {
            let lo = cutoff as f64 + i as f64 * bucket;
            let hi = lo + bucket;
            let vals: Vec<f32> = samples.iter().filter(|x| (x.ts as f64) >= lo && (x.ts as f64) < hi)
                .map(|x| match k.as_str() {
                    "memory" => x.mem, "diskRead" => x.disk_r as f32, "diskWrite" => x.disk_w as f32,
                    "netRx" => x.net_rx as f32, "netTx" => x.net_tx as f32,
                    "cpuTemp" => x.temp, "cpuFreq" => x.freq, "memAvailable" => x.mem_avail, "procCount" => x.procs as f32,
                    _ => x.cpu,
                }).collect();
            at.push(lo as u64);
            if vals.is_empty() { mean.push(Value::Null); max.push(Value::Null); }
            else {
                mean.push(json!(vals.iter().sum::<f32>() / vals.len() as f32));
                max.push(json!(vals.iter().cloned().fold(f32::MIN, f32::max)));
            }
        }
        series.insert(k.clone(), json!({"unit": if k == "memory" {"percent"} else if k.starts_with("disk") || k.starts_with("net") {"KiBps"} else {"percent"}, "mean": mean, "max": max}));
    }
    json!({"bucketSeconds": bucket, "at": at, "series": series, "gaps": []})
}

fn events(s: &Shared, p: &Value) -> Value {
    let hours = p.get("hours").and_then(|v| v.as_u64()).unwrap_or(24).min(720);
    let cutoff = now_ts() - hours * 3600;
    let source: &VecDeque<Sample> = if hours > 24 { &s.slow } else { &s.ring };
    let mut out = Vec::new();
    let mut run: Option<(u64, f32)> = None;
    for x in source.iter().filter(|x| x.ts >= cutoff) {
        if x.cpu > 85.0 {
            run = Some(match run { Some((st, pk)) => (st, pk.max(x.cpu)), None => (x.ts, x.cpu) });
        } else if let Some((st, pk)) = run.take() {
            if x.ts - st >= 3 { out.push(json!({"from": st, "to": x.ts, "kind": "cpu", "peak": pk})); }
        }
    }
    let timeline: Vec<Value> = s.events.iter().filter(|e| e.get("ts").and_then(|v| v.as_u64()).unwrap_or(0) >= cutoff).cloned().collect();
    json!({"events": out, "timeline": timeline})
}

fn services() -> Value {
    let out = std::process::Command::new(if cfg!(windows) { "powershell.exe" } else if cfg!(target_os = "macos") { "launchctl" } else { "systemctl" })
        .args(if cfg!(windows) { vec!["-NoProfile", "-NonInteractive", "-Command", "Get-Service | Select-Object Name,Status,StartType | ConvertTo-Json -Compress"] }
              else if cfg!(target_os = "macos") { vec!["list"] }
              else { vec!["list-units", "--type=service", "--all", "--no-pager", "--plain"] })
        .output();
    let mut rows: Vec<Value> = Vec::new();
    if let Ok(o) = out {
        let text = String::from_utf8_lossy(&o.stdout).to_string();
        if cfg!(windows) {
            if let Ok(v) = serde_json::from_str::<Value>(&text) {
                let arr = if v.is_array() { v.as_array().unwrap().clone() } else { vec![v] };
                for x in arr { rows.push(json!({"name": x["Name"], "state": x["Status"].to_string(), "startType": x["StartType"].to_string()})); }
            }
        } else if cfg!(target_os = "macos") {
            for line in text.lines().skip(1) {
                let f: Vec<&str> = line.split_whitespace().collect();
                if f.len() >= 3 { rows.push(json!({"name": f[2], "state": if f[0] == "-" {"stopped"} else {"running"}, "pid": f[0]})); }
            }
        } else {
            for line in text.lines() {
                let f: Vec<&str> = line.split_whitespace().collect();
                if f.len() >= 4 && f[0].ends_with(".service") { rows.push(json!({"name": f[0], "state": f[3], "startType": f[2]})); }
            }
        }
    }
    json!({"services": rows})
}

fn startup() -> Value {
    let mut rows: Vec<Value> = Vec::new();
    if cfg!(windows) {
        for hive in ["HKCU", "HKLM"] {
            if let Ok(o) = std::process::Command::new("reg.exe").args(["query", &format!(r"{hive}\Software\Microsoft\Windows\CurrentVersion\Run")]).output() {
                let text = String::from_utf8_lossy(&o.stdout).to_string();
                for line in text.lines() {
                    let parts: Vec<&str> = line.splitn(3, "    ").collect();
                    if parts.len() == 3 && !parts[0].trim().is_empty() && parts[1].starts_with("REG_") {
                        rows.push(json!({"name": parts[0].trim(), "location": parts[2].trim(), "enabled": true, "hive": hive}));
                    }
                }
            }
        }
    } else if cfg!(target_os = "macos") {
        for dir in [format!("{}/Library/LaunchAgents", std::env::var("HOME").unwrap_or_default()), "/Library/LaunchAgents".to_string()] {
            if let Ok(rd) = std::fs::read_dir(&dir) {
                for e in rd.flatten() {
                    rows.push(json!({"name": e.file_name().to_string_lossy(), "location": e.path().to_string_lossy(), "enabled": true}));
                }
            }
        }
    } else if let Ok(rd) = std::fs::read_dir(format!("{}/.config/autostart", std::env::var("HOME").unwrap_or_default())) {
        for e in rd.flatten() { rows.push(json!({"name": e.file_name().to_string_lossy(), "location": e.path().to_string_lossy(), "enabled": true})); }
    }
    json!({"startup": rows})
}

fn do_op(s: &mut Shared, p: &Value) -> Result<Value, Value> {
    let op = p.get("op").and_then(|v| v.as_str()).unwrap_or("");
    let pid = p.get("pid").and_then(|v| v.as_u64()).ok_or_else(|| err("bad-request", "pid required".into()))?;
    let syspid = sysinfo::Pid::from_u32(pid as u32);
    if s.sys.process(syspid).is_none() {
        s.sys.refresh_processes_specifics(ProcessesToUpdate::Some(&[syspid]), true, ProcessRefreshKind::nothing().with_cpu().with_memory());
    }
    let pr = s.sys.process(syspid).ok_or_else(|| err("not-found", format!("no process {pid}")))?;
    if op == "kill" {
        #[cfg(windows)]
        {
            use windows::Win32::Foundation::CloseHandle;
            use windows::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE, PROCESS_QUERY_LIMITED_INFORMATION};
            let h = unsafe { OpenProcess(PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION, false, pid as u32) }
                .map_err(|e| err("open-failed", e.to_string()))?;
            let r = unsafe { TerminateProcess(h, 1) };
            unsafe { let _ = CloseHandle(h); }
            return r.map(|_| json!({"ok": true})).map_err(|e| err("kill-failed", e.to_string()));
        }
        #[cfg(unix)]
        {
            return if pr.kill() { Ok(json!({"ok": true})) } else { Err(err("kill-failed", "process not killed".into())) };
        }
    }
    if !["priority", "eco", "suspend", "resume", "io_priority", "mem_priority"].contains(&op) {
        return Err(err("bad-op", format!("unknown op {op}")));
    }
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::{CloseHandle, HANDLE};
        use windows::Win32::System::Threading::{
            OpenProcess, SetPriorityClass, SetProcessInformation, ProcessPowerThrottling,
            PROCESS_POWER_THROTTLING_STATE, PROCESS_POWER_THROTTLING_EXECUTION_SPEED,
            PROCESS_SET_INFORMATION, PROCESS_SUSPEND_RESUME, PROCESS_QUERY_LIMITED_INFORMATION,
            IDLE_PRIORITY_CLASS, BELOW_NORMAL_PRIORITY_CLASS, NORMAL_PRIORITY_CLASS,
            ABOVE_NORMAL_PRIORITY_CLASS, HIGH_PRIORITY_CLASS,
        };
        #[link(name = "ntdll")]
        extern "system" {
            fn NtSuspendProcess(h: HANDLE) -> i32;
            fn NtResumeProcess(h: HANDLE) -> i32;
        }
        let h = unsafe { OpenProcess(PROCESS_SET_INFORMATION | PROCESS_SUSPEND_RESUME | PROCESS_QUERY_LIMITED_INFORMATION, false, pid as u32) }
            .map_err(|e| err("open-failed", e.to_string()))?;
        let result = match op {
            "priority" => {
                let cls = p.get("priority").and_then(|v| v.as_str()).unwrap_or("Normal");
                if cls == "RealTime" { Err(err("not-allowed", "RealTime priority is refused".into())) }
                else {
                    let flag = match cls { "Idle" => IDLE_PRIORITY_CLASS, "BelowNormal" => BELOW_NORMAL_PRIORITY_CLASS, "AboveNormal" => ABOVE_NORMAL_PRIORITY_CLASS, "High" => HIGH_PRIORITY_CLASS, _ => NORMAL_PRIORITY_CLASS };
                    unsafe { SetPriorityClass(h, flag) }.map(|_| json!({"ok": true})).map_err(|e| err("priority-failed", e.to_string()))
                }
            }
        "io_priority" | "mem_priority" => {
            #[cfg(windows)]
            {
                use windows::Win32::System::Threading::{OpenProcess, SetProcessInformation, ProcessMemoryPriority, MEMORY_PRIORITY_INFORMATION, PROCESS_INFORMATION_CLASS, PROCESS_SET_INFORMATION};
                #[repr(C)]
                struct IoPriorityInfo { IoPriority: u32 }
                let pid = p.get("pid").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                let val = p.get("value").and_then(|v| v.as_u64()).unwrap_or(2) as u32;
                let h = unsafe { OpenProcess(PROCESS_SET_INFORMATION, false, pid) }.map_err(|e| err("op-io", e.to_string()))?;
                let ok = if op == "io_priority" {
                    let info = IoPriorityInfo { IoPriority: val };
                    unsafe { SetProcessInformation(h, PROCESS_INFORMATION_CLASS(33), &info as *const _ as *const _, std::mem::size_of::<IoPriorityInfo>() as u32) }.is_ok()
                } else {
                    let info = MEMORY_PRIORITY_INFORMATION { MemoryPriority: windows::Win32::System::Threading::MEMORY_PRIORITY(val) };
                    unsafe { SetProcessInformation(h, ProcessMemoryPriority, &info as *const _ as *const _, std::mem::size_of::<MEMORY_PRIORITY_INFORMATION>() as u32) }.is_ok()
                };
                unsafe { let _ = windows::Win32::Foundation::CloseHandle(h); }
                if !ok { return Err(err("op-failed", "SetProcessInformation failed".into())); }
                return Ok(json!({"ok": true, "pid": pid, "value": val}));
            }
            #[cfg(not(windows))]
            { return Err(err("bad-op", "io/mem priority is Windows-only".into())); }
        }
        "eco" => {
                let on = p.get("on").and_then(|v| v.as_bool()).unwrap_or(true);
                let mut state = PROCESS_POWER_THROTTLING_STATE { ControlMask: PROCESS_POWER_THROTTLING_EXECUTION_SPEED, StateMask: if on { PROCESS_POWER_THROTTLING_EXECUTION_SPEED } else { 0 }, ..Default::default() };
                unsafe { SetProcessInformation(h, ProcessPowerThrottling, &mut state as *mut _ as *mut _, std::mem::size_of::<PROCESS_POWER_THROTTLING_STATE>() as u32) }
                    .map(|_| json!({"ok": true})).map_err(|e| err("eco-failed", e.to_string()))
            }
            "suspend" | "resume" => {
                let st = unsafe { if op == "suspend" { NtSuspendProcess(h) } else { NtResumeProcess(h) } };
                if st == 0 { Ok(json!({"ok": true})) } else { Err(err("suspend-failed", format!("NTSTATUS {st:#x}"))) }
            }
            _ => Err(err("bad-op", format!("unknown op {op}"))),
        };
        unsafe { let _ = CloseHandle(h); }
        result
    }
    #[cfg(unix)]
    {
        match op {
            "priority" => {
                let cls = p.get("priority").and_then(|v| v.as_str()).unwrap_or("Normal");
                if cls == "RealTime" { return Err(err("not-allowed", "RealTime priority is refused".into())); }
                let nice: i32 = match cls { "Idle" => 19, "BelowNormal" => 10, "AboveNormal" => -5, "High" => -10, _ => 0 };
                if unsafe { libc::setpriority(libc::PRIO_PROCESS, pid as u32, nice) } != 0 { return Err(err("priority-failed", "setpriority failed (permission?)".into())); }
                Ok(json!({"ok": true}))
            }
            "suspend" | "resume" => {
                let sig = if op == "suspend" { libc::SIGSTOP } else { libc::SIGCONT };
                if unsafe { libc::kill(pid as i32, sig) } != 0 { return Err(err("suspend-failed", "signal failed".into())); }
                Ok(json!({"ok": true}))
            }
            "eco" => Err(err("not-allowed", "eco mode is Windows-only".into())),
            _ => Err(err("bad-op", format!("unknown op {op}"))),
        }
    }
}

fn main() {
    let shared = Arc::new(Mutex::new(Shared {
        sys: System::new(),
        disks: Disks::new_with_refreshed_list(),
        networks: Networks::new_with_refreshed_list(),
        components: Components::new_with_refreshed_list(),
        ring: VecDeque::new(),
        slow: VecDeque::new(),
        events: VecDeque::new(),
        tick: 0,
        last_request: Instant::now(),
        last_slow_ts: 0,
        last_evt_ts: 0,
        started: Instant::now(),
    }));
    {
        let sh = shared.clone();
        std::thread::spawn(move || loop {
            let (interval, full) = {
                let g = sh.lock().unwrap();
                let active = g.last_request.elapsed() < Duration::from_secs(60);
                if active { (1u64, true) } else { (5u64, g.tick % 4 == 0) }
            };
            { let mut g = sh.lock().unwrap(); refresh_all(&mut g, full); }
            std::thread::sleep(Duration::from_secs(interval));
        });
    }
    // First sample synchronously so the very first overview already has data.
    { let mut g = shared.lock().unwrap(); refresh_all(&mut g, true); }
    std::panic::set_hook(Box::new(|info| { eprintln!("pulse-engine panic: {info}"); std::process::exit(1); }));
    println!("{}", json!({"event": "ready", "name": "pulse-engine", "version": env!("CARGO_PKG_VERSION"), "platform": std::env::consts::OS, "arch": std::env::consts::ARCH}));
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout();
    for line in stdin.lock().lines() {
        let line = match line { Ok(l) => l, Err(_) => break };
        if line.trim().is_empty() { continue; }
        let req: Value = match serde_json::from_str(&line) { Ok(v) => v, Err(e) => { let _ = writeln!(stdout, "{}", json!({"id": null, "error": err("bad-json", e.to_string())})); continue; } };
        let id = req.get("id").cloned().unwrap_or(Value::Null);
        let method = req.get("method").and_then(|v| v.as_str()).unwrap_or("");
        let params = req.get("params").cloned().unwrap_or(json!({}));
        let result = {
            let mut g = shared.lock().unwrap();
            g.last_request = Instant::now();
            match method {
                "hello" => Ok(json!({"name": "pulse-engine", "version": env!("CARGO_PKG_VERSION"), "platform": std::env::consts::OS, "arch": std::env::consts::ARCH, "uptimeSeconds": g.started.elapsed().as_secs()})),
                "overview" => Ok(overview(&g)),
                "processes" => {
                    let kind = ProcessRefreshKind::nothing().with_cpu().with_memory().with_disk_usage().with_exe(UpdateKind::Always).with_cmd(UpdateKind::Always);
                    g.sys.refresh_processes_specifics(ProcessesToUpdate::All, true, kind);
                    Ok(processes(&g, &params))
                },
                "process" => process_detail(&g, &params),
                "history" => Ok(history(&g, &params)),
                "events" => Ok(events(&g, &params)),
                "services" => Ok(services()),
                "startup" => Ok(startup()),
                "op" => {
                    let r = do_op(&mut g, &params);
                    if r.is_ok() {
                        let now = now_ts();
                        g.events.push_back(json!({"ts": now, "kind": "op", "msg": format!("{} pid={}", params.get("op").and_then(|v| v.as_str()).unwrap_or(""), params.get("pid").and_then(|v| v.as_u64()).unwrap_or(0))}));
                        while g.events.len() > 2000 { g.events.pop_front(); }
                    }
                    r
                },
                "fs_list" => fs::list(&params),
                "fs_info" => fs::info(&params),
                "fs_search" => fs::search(&params),
                "fs_grep" => Ok(sys::grep_content(
                    params.get("root").and_then(|v| v.as_str()).unwrap_or(""),
                    params.get("query").and_then(|v| v.as_str()).unwrap_or(""),
                    params.get("limit").and_then(|v| v.as_u64()).unwrap_or(100).min(300) as usize)),
                "fs_hash" => Ok(sys::file_hash(
                    params.get("path").and_then(|v| v.as_str()).unwrap_or(""),
                    params.get("algo").and_then(|v| v.as_str()).unwrap_or("sha256"))),
                "fs_search2" => Ok(sys::search_filtered(
                    params.get("root").and_then(|v| v.as_str()).unwrap_or(""),
                    params.get("query").and_then(|v| v.as_str()).unwrap_or(""),
                    params.get("kind").and_then(|v| v.as_str()),
                    params.get("minSize").and_then(|v| v.as_u64()),
                    params.get("maxSize").and_then(|v| v.as_u64()),
                    params.get("sinceDays").and_then(|v| v.as_u64()),
                    params.get("regex").and_then(|v| v.as_bool()).unwrap_or(false),
                    params.get("limit").and_then(|v| v.as_u64()).unwrap_or(200).min(500) as usize)),
                "process_extra" => Ok(sys::process_extra(params.get("pid").and_then(|v| v.as_u64()).unwrap_or(0) as u32)),
                "memory_detail" => Ok(sys::memory_detail()),
                "disk_detail" => Ok(sys::disk_detail(params.get("path").and_then(|v| v.as_str()).unwrap_or("/"))),
                "gpus" => Ok(sys::gpus()),
                "battery" => Ok(sys::battery()),
                "drives" => Ok(sys::drives()),
                "dir_diff" => Ok(sys::dir_diff(params.get("a").and_then(|v| v.as_str()).unwrap_or(""), params.get("b").and_then(|v| v.as_str()).unwrap_or(""))),
                "service_op" => sys::service_op(params.get("op").and_then(|v| v.as_str()).unwrap_or(""), params.get("name").and_then(|v| v.as_str()).unwrap_or(""), params.get("startType").and_then(|v| v.as_str())),
                "startup_op" => sys::startup_op(params.get("op").and_then(|v| v.as_str()).unwrap_or(""), params.get("name").and_then(|v| v.as_str()).unwrap_or(""), params.get("location").and_then(|v| v.as_str()).unwrap_or("")),
                "fs_op" => fs::op(&params),
                _ => Err(err("unknown-method", format!("no method {method}"))),
            }
        };
        let resp = match result { Ok(r) => json!({"id": id, "result": r}), Err(e) => json!({"id": id, "error": e}) };
        let _ = writeln!(stdout, "{}", resp);
        let _ = stdout.flush();
    }
}
