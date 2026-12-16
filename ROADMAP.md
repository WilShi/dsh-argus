# ROADMAP — dsh-syspulse (Pulse)

## 0.7.0 — native monitor (done, verified)
- Rust engine cross-platform (mac/win/linux), stdio JSON-RPC, crash-isolated bridge
- v4 bento overview, processes (tree/batch/detail), history (ranges/metrics/episodes), services/startup
- Gated ops: kill/priority/EcoQoS/suspend/resume; RealTime refused; loopback+nonce+approval
- Verified: mac real-machine GUI audit; CI mac+win real-engine E2E; ubuntu unit/integration

## 0.8.0 — native files (done, verified on mac; CI pending this commit)
- Engine fs core: list/search/mkdir/rename/copy/move/trash/delete (trash crate per-OS)
- v4 explorer: places/favorites/recent, list/Miller columns/gallery, draggable split
- Rich preview: md (rendered, relative images resolved), html (sandboxed), image/audio/video,
  csv/json/code, zip entry browsing, pdf (pdf.js, offline worker)
- Gated mutations through the same propose→nonce→confirm chain
- Verified: mac GUI (list/preview/columns/gallery/create+trash gate); unit fs tests

## 0.10.0 — DSH 0.3.0 client meta contract (done, verified)
- Client bundle registers `meta: () => ({})` (0.3 `ClientModuleMetaFactory`) instead of `meta: {}`;
  fixes the 0.3.0 console error `record.meta is not a function`; 0.2.2 ignores `meta`.
- Verified on DSH 0.3.0-rc.2 (isolated DSH_HOME; listPlugins active; console clean; both panels)
  and 0.2.2-rc.5.

## 0.9.0 — polish & docs (done)
- Coverage matrix doc (docs/COVERAGE.md); soak/long-run history check
- Optional: Windows SMART health via IOCTL; per-adapter sparklines; search index caching
- Publish dsh-syspulse to npm + marketplace index repoint + deprecate dsh-argus

## Silent omissions (by design, no UI notices)
- Windows per-core temps/voltages/fans: kernel-driver gated, not shipped
- macOS GPU utilization: not exposed by public APIs at process level
- Per-process network rates: OS-dependent, omitted where unavailable
