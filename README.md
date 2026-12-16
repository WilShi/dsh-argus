# dsh-syspulse

**Pulse for DeepSeek Harness** — a fully self-implemented, cross-platform system
monitor and (from 0.8) file manager, living inside DSH. No third-party engine
binaries, no downloads, no external services: a small Rust sidecar
(`pulse-engine`, ~0.6 MB stripped) speaks line-delimited JSON-RPC over stdio to
the TypeScript host face; the client face renders the panel in DSH's own design
language.

![Pulse overview](assets/screenshots/pulse-v4-overview.png)

## What you get (0.7.0)

- **Overview bento**: CPU gauge + per-core bars, memory composition, per-disk and
  per-adapter rates with device selectors, top-5 processes, live sparks.
- **Processes**: sort by CPU/memory/disk, name filter (`/`), flat or **tree**
  view, multi-select **batch kill / batch priority**, per-row detail (exe,
  command line, parent/children), heat-tinted cells.
- **History**: 15m / 1h / 6h / 24h ranges, up to 6 metrics (cpu, memory,
  diskRead, diskWrite, netRx, netTx) recorded at 1 Hz in a 24 h ring buffer,
  high-usage episode detection.
- **Services & startup**: OS services with state/start type; startup items
  (registry Run keys / LaunchAgents / autostart).
- **Gated operations**: kill, priority, EcoQoS efficiency mode (Windows),
  suspend/resume — always propose → single-use nonce → your confirmation.
  RealTime priority is refused. Loopback-only API.
- **Agent tools**: `pulse_status/overview/processes/process/history/events/
  services/startup/operate` for the DSH agent.
- Cross-platform differences are **silent**: metrics an OS does not expose are
  simply omitted (e.g. Windows per-core temperatures need a kernel driver we do
  not ship; macOS exposes SMC sensors and we show them).

## Install

```
dsh plugin add dsh-syspulse
```

Restart DSH once after install/upgrade (the host caches the client bundle at
boot). Works on macOS (arm64/x64), Windows (x64/arm64) and Linux (x64/arm64);
the matching engine binary ships inside the package.

## Verified

| Where | What |
| --- | --- |
| macOS arm64 (real machine) | unit + integration + real-engine GUI audit (overview/processes/history) |
| CI macos-latest | real-engine E2E green |
| CI windows-latest | real-engine E2E green (kill/priority/refusals) |
| CI ubuntu-latest | unit + integration green |

## DSH compatibility

`engines.dsh: >=0.2.0-0 <0.4.0-0` — tested on DSH 0.2.2-rc.5 and 0.3.0-rc.2.

DSH 0.3 calls the client bundle's `meta` registration field as a
`ClientModuleMetaFactory` (`() => ClientModuleMeta`); 0.2.2 ignores it. Since
0.10.0 the bundle registers `meta: () => ({})` (the panel styles are still
installed by the client factory), so both lines load without console errors.

## Architecture

`engine/` Rust crate (sysinfo + per-OS APIs: PDH/NtQuery/OpenProcess/EcoQoS on
Windows, libproc/SMC on macOS, /proc on Linux) → stdio JSON-RPC →
`src/host` cordis plugin (tools + loopback web API + nonce gate) →
`src/client` DSH module-loader bundle (React, DSH design tokens).

MIT. Clean-room: no upstream source copied.

### 0.10.0
- Content search (grep), batch rename with whole-batch undo, checksums (md5/sha1/sha256)
- Column width drag, KiB/KB + absolute-date prefs, open-terminal-here (gated)
- Device-level curves (disk/net/battery), events timeline, 30-day history
- Tabs, dual pane + sync + folder compare, drag-drop with spring-loaded folders, archives as folders, shelf
- Process groups, efficiency/suspend/resume, IO/memory priority (Windows), service/startup control
- Low footprint: adaptive sampling (1s active / 5s idle), on-demand process refresh, idle ~8MB RSS / <1% CPU; engine crash auto-respawn
