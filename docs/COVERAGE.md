# Coverage matrix — what Pulse implements natively

| Capability | macOS | Windows | Linux | Notes |
| --- | --- | --- | --- | --- |
| CPU total/per-core/frequency | ✅ | ✅ | ✅ | PDH / host_statistics / /proc |
| Memory/swap | ✅ | ✅ | ✅ | |
| Per-disk rates & capacity | ✅ | ✅ | ✅ | |
| Per-adapter rates | ✅ | ✅ | ✅ | |
| Temperatures | ✅ SMC | — | ✅ hwmon | Win needs kernel driver; silently omitted |
| GPU utilization | — | ✅ PDH GPU Engine | — | silently omitted where unavailable |
| Processes/tree/detail | ✅ | ✅ | ✅ | |
| History ring 24h + episodes | ✅ | ✅ | ✅ | 1 Hz |
| Services / startup | ✅ launchd | ✅ SCM/registry | ✅ systemd | read-only in 0.7/0.8 |
| kill/priority/suspend/resume | ✅ | ✅ | ✅ | gated |
| EcoQoS efficiency mode | — | ✅ | — | Windows-only API |
| File list/search | ✅ | ✅ | ✅ | name index walk, depth 8 |
| mkdir/rename/copy/move | ✅ | ✅ | ✅ | gated |
| Trash / permanent delete | ✅ | ✅ | ✅ | gated; delete double-warned in summary |
| Preview md/html/img/av/csv/json/code | ✅ | ✅ | ✅ | html sandboxed |
| Zip browsing / PDF render | ✅ | ✅ | ✅ | offline pdf.js worker |

Everything is implemented in-repo (Rust + TS). No third-party engine binaries.
