//! Extended system capabilities: process extras, memory/disk detail, GPUs,
//! battery, drives, service/startup control, directory compare, search filters.
//! Per-OS backends; unavailable data is omitted silently.
use serde_json::{json, Value};
use std::path::Path;

fn cmd_out(prog: &str, args: &[&str]) -> Option<String> {
    std::process::Command::new(prog).args(args).output().ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
}

pub fn process_extra(pid: u32) -> Value {
    let mut user: Option<String> = None;
    let mut fds: Option<u64> = None;
    let mut has_window: Option<bool> = None;
    let mut connections: Vec<Value> = Vec::new();
    #[cfg(target_os = "macos")]
    {
        if let Some(out) = cmd_out("ps", &["-o", "user=", "-p", &pid.to_string()]) { user = Some(out.trim().to_string()); }
        if let Some(out) = cmd_out("lsof", &["-nP", "-p", &pid.to_string()]) {
            fds = Some(out.lines().count() as u64);
            for line in out.lines() {
                if line.contains("TCP") || line.contains("UDP") {
                    let f: Vec<&str> = line.split_whitespace().collect();
                    if f.len() >= 9 { connections.push(json!({"proto": f[7], "local": f[8], "state": f.get(9).unwrap_or(&"")})); }
                }
            }
        }
        if let Some(out) = cmd_out("lsappinfo", &["info", "-only", "pid", "-app", &pid.to_string()]) { has_window = Some(!out.trim().is_empty()); }
    }
    #[cfg(target_os = "linux")]
    {
        if let Ok(s) = std::fs::read_to_string(format!("/proc/{}/status", pid)) {
            for line in s.lines() { if line.starts_with("Uid:") { user = line.split_whitespace().nth(1).map(String::from); } }
        }
        if let Ok(rd) = std::fs::read_dir(format!("/proc/{}/fd", pid)) { fds = Some(rd.count() as u64); }
    }
    #[cfg(windows)]
    {
        use windows::core::BOOL;
        use windows::Win32::Foundation::{LPARAM, HWND};
        use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowThreadProcessId, IsWindowVisible};
        struct Ctx { pid: u32, found: bool }
        unsafe extern "system" fn cb(h: HWND, l: LPARAM) -> BOOL {
            let c = &mut *(l.0 as *mut Ctx);
            let mut p: u32 = 0;
            GetWindowThreadProcessId(h, Some(&mut p));
            if p == c.pid && IsWindowVisible(h).as_bool() { c.found = true; }
            BOOL(1)
        }
        let mut ctx = Ctx { pid, found: false };
        unsafe { let _ = EnumWindows(Some(cb), LPARAM(&mut ctx as *mut _ as isize)); }
        has_window = Some(ctx.found);
        if let Some(out) = cmd_out("netstat", &["-ano"]) {
            for line in out.lines() {
                let f: Vec<&str> = line.split_whitespace().collect();
                if f.len() >= 5 && f[f.len() - 1] == pid.to_string() && (f[0] == "TCP" || f[0] == "UDP") {
                    connections.push(json!({"proto": f[0], "local": f[1], "remote": f[2], "state": f.get(3).unwrap_or(&"")}));
                }
            }
        }
        if let Some(out) = cmd_out("tasklist", &["/FI", &format!("PID eq {}", pid), "/V", "/FO", "CSV"]) {
            if let Some(line) = line_ok(&out) { user = Some(line.trim_matches('"').to_string()); }
        }
    }
    json!({"pid": pid, "user": user, "fds": fds, "hasWindow": has_window, "connections": connections})
}

#[cfg(windows)]
fn line_ok(out: &str) -> Option<&str> { out.lines().nth(1).and_then(|l| l.split(',').next()) }

pub fn memory_detail() -> Value {
    #[cfg(target_os = "macos")]
    {
        if let Some(out) = cmd_out("vm_stat", &[]) {
            let mut page: u64 = 4096;
            let mut get = |key: &str| -> u64 {
                for line in out.lines() {
                    if line.starts_with(key) {
                        let v: String = line.split(':').nth(1).unwrap_or("").chars().filter(|c| c.is_ascii_digit()).collect();
                        return v.parse().unwrap_or(0);
                    }
                }
                0
            };
            if let Some(l) = out.lines().next() { if let Some(v) = l.split("page size of ").nth(1) { page = v.chars().take_while(|c| c.is_ascii_digit()).collect::<String>().parse().unwrap_or(4096); } }
            let free = get("Pages free") * page;
            let active = get("Pages active") * page;
            let inactive = get("Pages inactive") * page;
            let speculative = get("Pages speculative") * page;
            let wired = get("Pages wired down") * page;
            let compressed = get("Pages occupied by compressor") * page;
            let cached = get("File-backed pages") * page;
            let purgeable = get("Pages purgeable") * page;
            return json!({"free": free, "active": active, "inactive": inactive, "speculative": speculative, "wired": wired, "compressed": compressed, "cached": cached, "purgeable": purgeable});
        }
    }
    #[cfg(target_os = "linux")]
    {
        if let Ok(s) = std::fs::read_to_string("/proc/meminfo") {
            let mut m = serde_json::Map::new();
            for line in s.lines() {
                let f: Vec<&str> = line.split_whitespace().collect();
                if f.len() >= 2 { m.insert(f[0].trim_end_matches(':').to_string(), json!(f[1].parse::<u64>().unwrap_or(0) * 1024)); }
            }
            return Value::Object(m);
        }
    }
    #[cfg(windows)]
    {
        use windows::Win32::System::ProcessStatus::{GetPerformanceInfo, PERFORMANCE_INFORMATION};
        let mut pi = PERFORMANCE_INFORMATION::default();
        pi.cb = std::mem::size_of::<PERFORMANCE_INFORMATION>() as u32;
        if unsafe { GetPerformanceInfo(&mut pi, pi.cb) }.is_ok() {
            let p = pi.PageSize as u64;
            return json!({"commitTotal": (pi.CommitTotal as u64) * p, "commitLimit": (pi.CommitLimit as u64) * p, "physicalTotal": (pi.PhysicalTotal as u64) * p, "physicalAvailable": (pi.PhysicalAvailable as u64) * p, "systemCache": (pi.SystemCache as u64) * p, "kernelTotal": (pi.KernelTotal as u64) * p, "kernelPaged": (pi.KernelPaged as u64) * p, "kernelNonpaged": (pi.KernelNonpaged as u64) * p, "handleCount": pi.HandleCount, "processCount": pi.ProcessCount, "threadCount": pi.ThreadCount});
        }
    }
    json!({})
}

pub fn disk_detail(path: &str) -> Value {
    #[cfg(target_os = "macos")]
    {
        if let Some(out) = cmd_out("diskutil", &["info", path]) {
            let mut m = serde_json::Map::new();
            for line in out.lines() {
                if let Some((k, v)) = line.split_once(':') {
                    let k = k.trim(); let v = v.trim();
                    match k {
                        "Device / Media Name" | "Media Name" => { m.insert("model".into(), json!(v)); }
                        "Solid State" => { m.insert("ssd".into(), json!(v == "Yes")); }
                        "Protocol" => { m.insert("protocol".into(), json!(v)); }
                        "SMART Status" => { m.insert("smart".into(), json!(v)); }
                        "Bytes Read" => { m.insert("bytesRead".into(), json!(v)); }
                        "Bytes Written" => { m.insert("bytesWritten".into(), json!(v)); }
                        "Disk Size" => { m.insert("size".into(), json!(v)); }
                        _ => {}
                    }
                }
            }
            return Value::Object(m);
        }
    }
    #[cfg(target_os = "linux")]
    {
        let mut m = serde_json::Map::new();
        if let Ok(s) = std::fs::read_to_string("/sys/block/sda/device/model") { m.insert("model".into(), json!(s.trim())); }
        if let Ok(s) = std::fs::read_to_string("/sys/block/sda/queue/rotational") { m.insert("ssd".into(), json!(s.trim() == "0")); }
        if let Ok(s) = std::fs::read_to_string("/sys/block/sda/stat") {
            let f: Vec<&str> = s.split_whitespace().collect();
            if f.len() >= 7 { m.insert("sectorsRead".into(), json!(f[2])); m.insert("sectorsWritten".into(), json!(f[6])); }
        }
        return Value::Object(m);
    }
    #[cfg(windows)]
    {
        if let Some(out) = cmd_out("powershell.exe", &["-NoProfile", "-Command", "Get-PhysicalDisk | Select-Object FriendlyName,MediaType,BusType,HealthStatus,Size | ConvertTo-Json -Compress"]) {
            if let Ok(v) = serde_json::from_str::<Value>(&out) { return v; }
        }
    }
    json!({})
}

pub fn gpus() -> Value {
    #[cfg(target_os = "macos")]
    {
        if let Some(out) = cmd_out("ioreg", &["-r", "-c", "IOAccelerator", "-d", "1"]) {
            let mut g: Vec<Value> = Vec::new();
            let mut cur = serde_json::Map::new();
            for line in out.lines() {
                if line.contains("\"Model\" = ") { if !cur.is_empty() { g.push(Value::Object(std::mem::take(&mut cur))); } cur.insert("name".into(), json!(line.split('"').nth(3).unwrap_or(""))); }
                if line.contains("\"PerformanceStatistics\" = ") {
                    if let Some(seg) = line.split('{').nth(1) {
                        for kv in seg.split(',') {
                            if let Some((k, v)) = kv.split_once('=') {
                                let k = k.trim().trim_matches('"'); let v: String = v.chars().filter(|c| c.is_ascii_digit()).collect();
                                if k == "Device Utilization %" { cur.insert("usagePercent".into(), json!(v.parse::<f64>().unwrap_or(0.0))); }
                            }
                        }
                    }
                }
            }
            if !cur.is_empty() { g.push(Value::Object(cur)); }
            return json!({"gpus": g});
        }
    }
    #[cfg(windows)]
    {
        if let Some(out) = cmd_out("powershell.exe", &["-NoProfile", "-Command", "Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,DriverVersion | ConvertTo-Json -Compress"]) {
            if let Ok(v) = serde_json::from_str::<Value>(&out) { return json!({"gpus": v}); }
        }
    }
    json!({"gpus": []})
}

pub fn battery() -> Value {
    #[cfg(target_os = "macos")]
    {
        if let Some(out) = cmd_out("pmset", &["-g", "batt"]) {
            let mut m = serde_json::Map::new();
            for line in out.lines() {
                if line.contains('%') {
                    if let Some(pct) = line.split_whitespace().find(|t| t.ends_with('%') || t.ends_with("%;")) { m.insert("percent".into(), json!(pct.trim_end_matches("%;").parse::<f64>().unwrap_or(0.0))); }
                    m.insert("charging".into(), json!(line.contains("charging") && !line.contains("discharging") && !line.contains("not charging")));
                    m.insert("onAC".into(), json!(line.contains("AC Power")));
                }
            }
            return Value::Object(m);
        }
    }
    #[cfg(target_os = "linux")]
    {
        let mut m = serde_json::Map::new();
        if let Ok(s) = std::fs::read_to_string("/sys/class/power_supply/BAT0/capacity") { m.insert("percent".into(), json!(s.trim().parse::<f64>().unwrap_or(0.0))); }
        if let Ok(s) = std::fs::read_to_string("/sys/class/power_supply/BAT0/status") { m.insert("charging".into(), json!(s.trim() == "Charging")); }
        return Value::Object(m);
    }
    #[cfg(windows)]
    {
        use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
        let mut st = SYSTEM_POWER_STATUS::default();
        if unsafe { GetSystemPowerStatus(&mut st) }.is_ok() {
            return json!({"percent": st.BatteryLifePercent, "charging": (st.BatteryFlag as u32) & 8 != 0, "onAC": st.ACLineStatus == 1, "secondsLeft": st.BatteryLifeTime});
        }
    }
    json!({})
}

pub fn drives() -> Value {
    let mut out: Vec<Value> = Vec::new();
    #[cfg(windows)]
    {
        use windows::Win32::Storage::FileSystem::GetLogicalDrives;
        let mask = unsafe { GetLogicalDrives() };
        for i in 0..26u32 {
            if mask & (1 << i) != 0 {
                let letter = (b'A' + i as u8) as char;
                out.push(json!({"name": format!("{}:", letter), "path": format!("{}:\\", letter)}));
            }
        }
    }
    #[cfg(unix)]
    {
        out.push(json!({"name": "/", "path": "/"}));
        for dir in ["/Volumes", "/mnt", "/media"] {
            if let Ok(rd) = std::fs::read_dir(dir) {
                for e in rd.flatten() { out.push(json!({"name": e.file_name().to_string_lossy(), "path": e.path().to_string_lossy()})); }
            }
        }
    }
    json!({"drives": out})
}

pub fn dir_diff(a: &str, b: &str) -> Value {
    let list = |p: &str| -> std::collections::BTreeMap<String, (u64, u64)> {
        let mut m = std::collections::BTreeMap::new();
        if let Ok(rd) = std::fs::read_dir(p) {
            for e in rd.flatten() {
                let md = e.metadata().ok();
                m.insert(e.file_name().to_string_lossy().to_string(), (md.as_ref().map(|x| x.len()).unwrap_or(0), md.and_then(|x| x.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0)));
            }
        }
        m
    };
    let ma = list(a); let mb = list(b);
    let mut only_a: Vec<String> = Vec::new(); let mut only_b: Vec<String> = Vec::new(); let mut differ: Vec<String> = Vec::new();
    for (k, v) in &ma { match mb.get(k) { None => only_a.push(k.clone()), Some(w) => if v != w { differ.push(k.clone()); } } }
    for k in mb.keys() { if !ma.contains_key(k) { only_b.push(k.clone()); } }
    json!({"onlyA": only_a, "onlyB": only_b, "differ": differ})
}

pub fn service_op(op: &str, name: &str, start_type: Option<&str>) -> Result<Value, Value> {
    #[cfg(windows)]
    {
        let args: Vec<String> = match op {
            "start" => vec!["start".into(), name.into()],
            "stop" => vec!["stop".into(), name.into()],
            "delete" => vec!["delete".into(), name.into()],
            "set_start_type" => vec!["config".into(), name.into(), "start=".into(), start_type.unwrap_or("demand").into()],
            _ => return Err(super::err("bad-op", "unknown service op".into())),
        };
        let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
        let out = std::process::Command::new("sc.exe").args(&refs).output().map_err(|e| super::err("svc-io", e.to_string()))?;
        if !out.status.success() { return Err(super::err("svc-failed", String::from_utf8_lossy(&out.stdout).to_string())); }
        return Ok(json!({"ok": true}));
    }
    #[cfg(target_os = "macos")]
    {
        let r = match op {
            "start" => cmd_out("launchctl", &["kickstart", "-k", &format!("system/{}", name)]),
            "stop" => cmd_out("launchctl", &["kill", "TERM", &format!("system/{}", name)]),
            _ => None,
        };
        return match r { Some(_) => Ok(json!({"ok": true})), None => Err(super::err("svc-failed", "launchctl op failed".into())) };
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let act = match op { "start" => "start", "stop" => "stop", "delete" => "disable", _ => return Err(super::err("bad-op", "unknown service op".into())) };
        let out = std::process::Command::new("systemctl").args([act, name]).output().map_err(|e| super::err("svc-io", e.to_string()))?;
        if !out.status.success() { return Err(super::err("svc-failed", String::from_utf8_lossy(&out.stderr).to_string())); }
        return Ok(json!({"ok": true}));
    }
    #[allow(unreachable_code)]
    Err(super::err("bad-op", "unsupported".into()))
}

pub fn startup_op(op: &str, name: &str, location: &str) -> Result<Value, Value> {
    #[cfg(windows)]
    {
        let key = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
        let r = match op {
            "delete" => std::process::Command::new("reg.exe").args(["delete", key, "/v", name, "/f"]).output(),
            "disable" | "enable" => {
                let approved = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run";
                let data = if op == "disable" { "030000000000000000000000" } else { "020000000000000000000000" };
                std::process::Command::new("reg.exe").args(["add", approved, "/v", name, "/t", "REG_BINARY", "/d", data, "/f"]).output()
            }
            _ => return Err(super::err("bad-op", "unknown startup op".into())),
        };
        let out = r.map_err(|e| super::err("startup-io", e.to_string()))?;
        if !out.status.success() { return Err(super::err("startup-failed", String::from_utf8_lossy(&out.stderr).to_string())); }
        return Ok(json!({"ok": true}));
    }
    #[cfg(target_os = "macos")]
    {
        let _ = location;
        let r = match op {
            "disable" => cmd_out("launchctl", &["disable", &format!("gui/{}", uid()), name]),
            "enable" => cmd_out("launchctl", &["enable", &format!("gui/{}", uid()), name]),
            "delete" => std::fs::remove_file(location).ok().map(|_| String::new()),
            _ => return Err(super::err("bad-op", "unknown startup op".into())),
        };
        return match r { Some(_) => Ok(json!({"ok": true})), None => Err(super::err("startup-failed", "op failed".into())) };
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let r = match op {
            "delete" => std::fs::remove_file(location).ok().map(|_| String::new()),
            "disable" => std::fs::rename(location, format!("{}.disabled", location)).ok().map(|_| String::new()),
            "enable" => std::fs::rename(format!("{}.disabled", location), location).ok().map(|_| String::new()),
            _ => return Err(super::err("bad-op", "unknown startup op".into())),
        };
        return match r { Some(_) => Ok(json!({"ok": true})), None => Err(super::err("startup-failed", "op failed".into())) };
    }
    #[allow(unreachable_code)]
    Err(super::err("bad-op", "unsupported".into()))
}

#[cfg(target_os = "macos")]
fn uid() -> String { std::env::var("UID").unwrap_or_else(|_| cmd_out("id", &["-u"]).unwrap_or_else(|| "501".into()).trim().to_string()) }

pub fn search_filtered(root: &str, query: &str, kind: Option<&str>, min_size: Option<u64>, max_size: Option<u64>, since_days: Option<u64>, regex: bool, limit: usize) -> Value {
    let re = if regex { regex_lite::Regex::new(query).ok() } else { None };
    let q = query.to_lowercase();
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let mut hits: Vec<Value> = Vec::new();
    let mut visited: usize = 0;
    let walker = walkdir::WalkDir::new(root).max_depth(8).follow_links(false).into_iter()
        .filter_entry(|e| { let n = e.file_name().to_string_lossy(); !(n.starts_with('.') || n == "node_modules" || n == "target" || n == "Library" || n == "AppData") });
    for e in walker {
        visited += 1;
        if visited > 300_000 || hits.len() >= limit { break; }
        let e = match e { Ok(e) => e, Err(_) => continue };
        let name = e.file_name().to_string_lossy().to_string();
        let matched = match &re { Some(r) => r.is_match(&name), None => name.to_lowercase().contains(&q) };
        if !matched { continue; }
        let md = match e.metadata() { Ok(m) => m, Err(_) => continue };
        let size = md.len();
        let mtime = md.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
        if let Some(k) = kind {
            let is_dir = md.is_dir();
            let ext = Path::new(&name).extension().map(|x| x.to_string_lossy().to_lowercase()).unwrap_or_default();
            let ok = match k { "dir" => is_dir, "file" => !is_dir, "image" => ["png","jpg","jpeg","gif","webp","svg","bmp"].contains(&ext.as_str()), "video" => ["mp4","m4v","webm","mov","mkv"].contains(&ext.as_str()), "audio" => ["mp3","wav","ogg","m4a","flac"].contains(&ext.as_str()), "doc" => ["doc","docx","pdf","ppt","pptx","xls","xlsx","md","txt"].contains(&ext.as_str()), "archive" => ["zip","tar","tgz","gz","7z","rar"].contains(&ext.as_str()), "code" => ["rs","ts","js","py","go","json","html","css","sh"].contains(&ext.as_str()), _ => true };
            if !ok { continue; }
        }
        if let Some(mn) = min_size { if size < mn { continue; } }
        if let Some(mx) = max_size { if size > mx { continue; } }
        if let Some(d) = since_days { if now.saturating_sub(mtime) > d * 86400 { continue; } }
        hits.push(json!({"name": name, "path": e.path().to_string_lossy(), "isDir": md.is_dir(), "size": size, "mtimeSecs": mtime, "ext": Path::new(&name).extension().map(|x| x.to_string_lossy().to_lowercase()).unwrap_or_default()}));
    }
    json!({"hits": hits, "visited": visited, "complete": visited <= 300_000 && hits.len() < limit})
}

pub fn grep_content(root: &str, query: &str, limit: usize) -> Value {
    let q = query.to_lowercase();
    if q.is_empty() { return json!({"hits": [], "scanned": 0}); }
    let mut hits: Vec<Value> = Vec::new();
    let mut scanned: usize = 0;
    let mut bytes: u64 = 0;
    let walker = walkdir::WalkDir::new(root).max_depth(6).follow_links(false).into_iter()
        .filter_entry(|e| { let n = e.file_name().to_string_lossy(); !(n.starts_with('.') || n == "node_modules" || n == "target" || n == "Library" || n == "AppData" || n == "vendor-bin") });
    for e in walker {
        if hits.len() >= limit || scanned > 50_000 || bytes > 200_000_000 { break; }
        let e = match e { Ok(e) => e, Err(_) => continue };
        if !e.file_type().is_file() { continue; }
        let md = match e.metadata() { Ok(m) => m, Err(_) => continue };
        if md.len() > 1_048_576 { continue; }
        scanned += 1;
        let data = match std::fs::read(e.path()) { Ok(d) => d, Err(_) => continue };
        bytes += data.len() as u64;
        if data.iter().take(8000).any(|b| *b == 0) { continue; }
        let text = String::from_utf8_lossy(&data);
        let lower = text.to_lowercase();
        if let Some(pos) = lower.find(&q) {
            let line_no = text[..pos].matches('\n').count() + 1;
            let line = text.lines().nth(line_no - 1).unwrap_or("").trim().to_string();
            hits.push(json!({"path": e.path().to_string_lossy(), "line": line_no, "text": line.chars().take(200).collect::<String>()}));
        }
    }
    json!({"hits": hits, "scanned": scanned, "complete": hits.len() < limit && scanned <= 50_000})
}

pub fn file_hash(path: &str, algo: &str) -> Value {
    use std::io::Read;
    let mut f = match std::fs::File::open(path) { Ok(f) => f, Err(e) => return json!({"error": e.to_string()}) };
    let md = f.metadata().ok();
    let size = md.map(|m| m.len()).unwrap_or(0);
    if size > 2_147_483_648 { return json!({"error": "file too large"}); }
    let mut buf = Vec::new();
    if f.read_to_end(&mut buf).is_err() { return json!({"error": "read failed"}); }
    let digest = match algo {
        "md5" => format!("{:x}", md5::compute(&buf)),
        "sha1" => {
            let mut h = sha1_smol::Sha1::new();
            h.update(&buf);
            h.digest().to_string()
        }
        _ => {
            use sha2::Digest;
            let mut h = sha2::Sha256::new();
            h.update(&buf);
            format!("{:x}", h.finalize())
        }
    };
    json!({"path": path, "algo": algo, "size": size, "hash": digest})
}
