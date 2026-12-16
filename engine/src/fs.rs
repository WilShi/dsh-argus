//! File-system core: listing, name search, and gated mutations.
//! Mutations are only reachable through the host's propose->confirm nonce gate.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

fn meta_json(p: &Path, name: String) -> Value {
    let md = std::fs::metadata(p).ok();
    let is_dir = md.as_ref().map(|m| m.is_dir()).unwrap_or(false);
    let size = md.as_ref().map(|m| m.len()).unwrap_or(0);
    let mtime = md.and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs()).unwrap_or(0);
    let ext = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    json!({"name": name, "path": p.to_string_lossy(), "isDir": is_dir, "size": size, "mtimeSecs": mtime, "ext": ext})
}

pub fn list(params: &Value) -> Result<Value, Value> {
    let path = params.get("path").and_then(|v| v.as_str()).unwrap_or("");
    if path.is_empty() { return Err(super::err("bad-request", "path required".into())); }
    let rd = std::fs::read_dir(path).map_err(|e| super::err("fs-io", e.to_string()))?;
    let mut entries: Vec<Value> = Vec::new();
    for e in rd.flatten() {
        if entries.len() >= 2000 { break; }
        entries.push(meta_json(&e.path(), e.file_name().to_string_lossy().to_string()));
    }
    entries.sort_by(|a, b| {
        let da = a["isDir"].as_bool().unwrap_or(false);
        let db = b["isDir"].as_bool().unwrap_or(false);
        db.cmp(&da).then_with(|| a["name"].as_str().unwrap_or("").to_lowercase().cmp(&b["name"].as_str().unwrap_or("").to_lowercase()))
    });
    Ok(json!({"path": path, "entries": entries, "truncated": entries.len() >= 2000}))
}

pub fn search(params: &Value) -> Result<Value, Value> {
    let query = params.get("query").and_then(|v| v.as_str()).unwrap_or("").to_lowercase();
    if query.len() < 2 { return Err(super::err("bad-request", "query must be at least 2 characters".into())); }
    let root = params.get("root").and_then(|v| v.as_str()).map(String::from)
        .unwrap_or_else(|| std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")).unwrap_or_else(|_| "/".into()));
    let limit = params.get("limit").and_then(|v| v.as_u64()).unwrap_or(100).min(500) as usize;
    let mut hits: Vec<Value> = Vec::new();
    let mut visited: usize = 0;
    let walker = walkdir::WalkDir::new(&root).max_depth(8).follow_links(false).into_iter()
        .filter_entry(|e| {
            let n = e.file_name().to_string_lossy();
            !(n.starts_with('.') || n == "node_modules" || n == "target" || n == "Library" || n == "AppData" || n == "$Recycle.Bin" || n == "System Volume Information")
        });
    for e in walker {
        visited += 1;
        if visited > 300_000 || hits.len() >= limit { break; }
        let e = match e { Ok(e) => e, Err(_) => continue };
        let n = e.file_name().to_string_lossy().to_lowercase();
        if n.contains(&query) {
            hits.push(meta_json(e.path(), e.file_name().to_string_lossy().to_string()));
        }
    }
    Ok(json!({"query": query, "root": root, "hits": hits, "visited": visited, "complete": visited <= 300_000 && hits.len() < limit}))
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in walkdir::WalkDir::new(from).min_depth(1) {
        let e = e.map_err(|x| std::io::Error::new(std::io::ErrorKind::Other, x.to_string()))?;
        let rel = e.path().strip_prefix(from).unwrap();
        let dst = to.join(rel);
        if e.file_type().is_dir() { std::fs::create_dir_all(&dst)?; }
        else { std::fs::copy(e.path(), &dst)?; }
    }
    Ok(())
}

pub fn info(params: &Value) -> Result<Value, Value> {
    let path = params.get("path").and_then(|v| v.as_str()).unwrap_or("");
    if path.is_empty() { return Err(super::err("bad-request", "path required".into())); }
    let p = Path::new(path);
    let md = std::fs::metadata(p).map_err(|e| super::err("fs-io", e.to_string()))?;
    let mtime = md.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
    let mut items: u64 = 0;
    let mut bytes: u64 = 0;
    let mut truncated = false;
    if md.is_dir() {
        for e in walkdir::WalkDir::new(p).min_depth(1).max_depth(6) {
            if items >= 20000 { truncated = true; break; }
            let e = match e { Ok(e) => e, Err(_) => continue };
            items += 1;
            if e.file_type().is_file() { bytes += e.metadata().map(|m| m.len()).unwrap_or(0); }
        }
    } else { bytes = md.len(); }
    Ok(json!({
        "path": path,
        "name": p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| path.to_string()),
        "isDir": md.is_dir(),
        "size": md.len(),
        "totalBytes": bytes,
        "items": items,
        "truncated": truncated,
        "mtimeSecs": mtime,
        "ext": p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default(),
        "readonly": md.permissions().readonly(),
    }))
}

pub fn op(params: &Value) -> Result<Value, Value> {
    let op = params.get("op").and_then(|v| v.as_str()).unwrap_or("");
    let paths: Vec<PathBuf> = params.get("paths").and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_str().map(PathBuf::from)).collect())
        .unwrap_or_default();
    let get = |k: &str| params.get(k).and_then(|v| v.as_str()).map(PathBuf::from);
    match op {
        "mkdir" => {
            let p = get("path").ok_or_else(|| super::err("bad-request", "path required".into()))?;
            std::fs::create_dir_all(&p).map_err(|e| super::err("fs-io", e.to_string()))?;
            Ok(json!({"ok": true, "path": p.to_string_lossy()}))
        }
        "rename" | "move" => {
            let from = get("from").ok_or_else(|| super::err("bad-request", "from required".into()))?;
            let to = get("to").ok_or_else(|| super::err("bad-request", "to required".into()))?;
            if to.exists() { return Err(super::err("fs-exists", "destination exists".into())); }
            if std::fs::rename(&from, &to).is_err() {
                if from.is_dir() { copy_dir(&from, &to).map_err(|e| super::err("fs-io", e.to_string()))?; std::fs::remove_dir_all(&from).map_err(|e| super::err("fs-io", e.to_string()))?; }
                else { std::fs::copy(&from, &to).map_err(|e| super::err("fs-io", e.to_string()))?; std::fs::remove_file(&from).map_err(|e| super::err("fs-io", e.to_string()))?; }
            }
            Ok(json!({"ok": true, "from": from.to_string_lossy(), "to": to.to_string_lossy()}))
        }
        "copy" => {
            let from = get("from").ok_or_else(|| super::err("bad-request", "from required".into()))?;
            let to = get("to").ok_or_else(|| super::err("bad-request", "to required".into()))?;
            if to.exists() { return Err(super::err("fs-exists", "destination exists".into())); }
            if let Some(parent) = to.parent() { std::fs::create_dir_all(parent).map_err(|e| super::err("fs-io", e.to_string()))?; }
            if from.is_dir() { copy_dir(&from, &to).map_err(|e| super::err("fs-io", e.to_string()))?; }
            else { std::fs::copy(&from, &to).map_err(|e| super::err("fs-io", e.to_string()))?; }
            Ok(json!({"ok": true, "from": from.to_string_lossy(), "to": to.to_string_lossy()}))
        }
        "open" => {
            let p = get("path").ok_or_else(|| super::err("bad-request", "path required".into()))?;
            if !p.exists() { return Err(super::err("fs-io", "no such file".into())); }
            #[cfg(target_os = "macos")]
            let cmd = "open";
            #[cfg(target_os = "windows")]
            let cmd = "explorer.exe";
            #[cfg(all(unix, not(target_os = "macos")))]
            let cmd = "xdg-open";
            std::process::Command::new(cmd).arg(&p).spawn().map_err(|e| super::err("fs-io", e.to_string()))?;
            Ok(json!({"ok": true, "path": p.to_string_lossy()}))
        }
        "terminal" => {
            let p = get("path").ok_or_else(|| super::err("bad-request", "path required".into()))?;
            if !p.is_dir() { return Err(super::err("fs-io", "not a directory".into())); }
            #[cfg(target_os = "macos")]
            let r = std::process::Command::new("open").args(["-a", "Terminal", &p.to_string_lossy()]).spawn();
            #[cfg(target_os = "windows")]
            let r = std::process::Command::new("cmd.exe").args(["/c", "start", "", "wt.exe", "-d", &p.to_string_lossy()]).spawn()
                .or_else(|_| std::process::Command::new("cmd.exe").args(["/c", "start", "", "cmd.exe", "/K", &format!("cd /d {}", p.to_string_lossy())]).spawn());
            #[cfg(all(unix, not(target_os = "macos")))]
            let r = std::process::Command::new("x-terminal-emulator").arg(format!("--working-directory={}", p.to_string_lossy())).spawn()
                .or_else(|_| std::process::Command::new("gnome-terminal").arg(format!("--working-directory={}", p.to_string_lossy())).spawn())
                .or_else(|_| std::process::Command::new("konsole").arg("--workdir").arg(p.as_os_str()).spawn())
                .or_else(|_| std::process::Command::new("xterm").arg("-e").arg(format!("cd {} && $SHELL", p.to_string_lossy())).spawn());
            r.map_err(|e| super::err("fs-io", e.to_string()))?;
            Ok(json!({"ok": true, "path": p.to_string_lossy()}))
        }
        "reveal" => {
            let p = get("path").ok_or_else(|| super::err("bad-request", "path required".into()))?;
            if !p.exists() { return Err(super::err("fs-io", "no such file".into())); }
            #[cfg(target_os = "macos")]
            let args: Vec<String> = vec!["-R".into(), p.to_string_lossy().to_string()];
            #[cfg(target_os = "macos")]
            let cmd = "open";
            #[cfg(target_os = "windows")]
            let args: Vec<String> = vec![format!("/select,{}", p.to_string_lossy())];
            #[cfg(target_os = "windows")]
            let cmd = "explorer.exe";
            #[cfg(all(unix, not(target_os = "macos")))]
            let args: Vec<String> = vec![p.parent().map(|x| x.to_string_lossy().to_string()).unwrap_or_else(|| ".".into())];
            #[cfg(all(unix, not(target_os = "macos")))]
            let cmd = "xdg-open";
            std::process::Command::new(cmd).args(&args).spawn().map_err(|e| super::err("fs-io", e.to_string()))?;
            Ok(json!({"ok": true, "path": p.to_string_lossy()}))
        }
        "trash" => {
            if paths.is_empty() { return Err(super::err("bad-request", "paths required".into())); }
            trash::delete_all(&paths).map_err(|e| super::err("fs-io", e.to_string()))?;
            Ok(json!({"ok": true, "count": paths.len()}))
        }
        "delete" => {
            if paths.is_empty() { return Err(super::err("bad-request", "paths required".into())); }
            for p in &paths {
                if p.is_dir() { std::fs::remove_dir_all(p).map_err(|e| super::err("fs-io", e.to_string()))?; }
                else { std::fs::remove_file(p).map_err(|e| super::err("fs-io", e.to_string()))?; }
            }
            Ok(json!({"ok": true, "count": paths.len()}))
        }
        _ => Err(super::err("bad-op", format!("unknown fs op {op}"))),
    }
}
