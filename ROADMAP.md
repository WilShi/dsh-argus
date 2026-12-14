# Roadmap

## Stage 1 — companion integration (this repository, v0.1.x)

Real Argus engine + official read-only MCP + in-DSH panel + gated OS-level operations.

- [x] Dual-face bundle (host + client), `platforms: ["win32"]` gate
- [x] Detection / SHA256-verified official install (portable + NSIS silent) / tray launch
- [x] Out-of-the-box vendored engine (v0.2.0): auto-provision + fresh-install AI-access preseed with disclosure; E2E run 49072136629 (engine source: bundled)
- [x] Native-design restyle + Arke background auto-launch + explorer chrome (v0.5.0); GUI restyle verified
- [x] In-DSH read-only file browse + preview in Arke panel (v0.4.0); GUI-verified (22 entries, real preview); E2E fs list step
- [x] Arke integration (v0.3.0): Integration API v1 tools + search/state/open panel + left-nav entry; auto-provision SHA-256 verified; E2E run 49127711728 (open->state real navigation; search unavailable-until-index handled; first-run welcome hold documented + panel hint)
- [x] `ctx.mcpManager.register('argus')` → 10 official tools for the agent
- [x] PanelBridge: persistent stdio MCP client, refusal-semantics mapping, serialized calls
- [x] Loopback panel API + Argus sidebar tab (overview / processes / history / services)
- [x] Two-step nonce operations (kill / priority / reveal / open-window), DSH approval for agent calls
- [x] Mock engine for any-OS development; unit + stdio + cordis integration tests
- [x] **Windows real-engine E2E** — CI run 49008235411 success on windows-latest against official Argus v0.8.0 (install, AI-access seed, tray launch, pipe handshake, real readings/history, plugin MCP registration + API)
- [ ] npm publication (maintainer npm login required)
- [ ] Marketplace listings (topic auto-indexes, 1024Store PR, awesome-dsh-plugin PR, DSH Plugin Hub issue)

## Stage 1.5 — quality

- [ ] Service/startup management via elevated-aware executor (UAC prompt flow), still allowlisted
- [ ] Connections/ports view via OS-level `Get-NetTCPConnection` (clearly labeled as OS data, not Argus MCP)
- [ ] History chart parity: metric picker from `list_history_metrics`, multi-track, moment inspection via `get_history_moment`
- [ ] Argus version-compat matrix in CI (0.8.x protocol 1)
- [ ] Panel i18n beyond zh/en (Argus ships 11 locales)

## Stage 2 — full in-DSH experience (fork + replica port)

Goal: the complete Argus feature set, including write operations and the full UI, inside DSH — without a "simple clone".

Architecture (validated against Argus source on 2026-12-13):

1. **Fork Argus** (AGPL-3.0, publish the fork): add a headless engine mode — `argus-core` sampling + history + `argus-app::commands` + optional privileged service, no GPUI window. The crates are already platform-decoupled (upstream roadmap: they pass `aarch64-apple-darwin` compile checks).
2. **Extend the local API**: reuse the `user_pipe` security model (same user, non-sandboxed, medium+ integrity, mutual verification) for a human-facing UI channel with full data (connections, file locks, SMART) and write commands; keep the AI/MCP channel read-only with its privacy exclusions.
3. **Port the official React replica** (`website/src/components/replica/`, ~33k lines, maintained to track the dev UI) into the DSH client bundle: swap the simulated store for the real engine channel (WebSocket push at sample rate), wire operation handlers to real commands with confirmations. The replica already renders curves in Web Workers with between-sample animation.
4. **DSH approval gates** for agent-invoked write tools (`dsh-user-approval` / permission presets).
5. **Upstream first**: propose the headless engine + local UI API to Ray-lea/Argus (their AGENTS.md welcomes agent collaboration; nightly CI + lab-VM infra exists). If accepted upstream, fork maintenance disappears.

Hard costs to plan for:

- AGPL-3.0 publication of the fork and the ported UI.
- Update signing: Argus pins its Ed25519 (+ML-DSA-65) updater pubkey; a fork cannot receive official updates — self-managed signing/update channel or disabled updater required.
- Rust + Windows build pipeline (vendored GPUI, NSIS, SignPath-style signing) and protocol sync with upstream.
- OS-level extras (real tray, taskbar monitor, global hotkeys, task-manager replacement) stay with the native app; the DSH panel cannot and should not replicate them.

## Verification plan (Mac-first development)

| Layer | Where | Status |
|---|---|---|
| Protocol semantics, refusal mapping, nonce/allowlist, install checksums | macOS unit tests | done |
| Real stdio MCP transport against a protocol-faithful mock | macOS bridge tests | done |
| cordis integration (tools/route/registration lifecycle) | macOS integration tests | done |
| Client bundle contract (`__ModuleLoader__.load`) | build + format tests | done |
| Real Argus pipe security, readings, history | GitHub Actions windows-latest, official Argus v0.8.0 portable | **done** (run 49008235411) |
| PowerShell operations (priority / kill) | windows-latest CI, sacrificial ping process via the plugin API | **done** (E2E step 5.5) |
| UAC / admin scenarios (privileged service, service control) | Windows VM with admin scenarios per Argus AGENTS.md guidance | pending |
| Panel in the real DSH GUI | Real DSH web GUI 0.2.2-rc.5 (macOS test instance, mock engine): tab, guide, locales, overview/processes/history/services, propose→confirm→execute flow — all verified via browser automation; screenshots in assets/screenshots/ | **done** (mock data); Windows-desktop visual pass pending |
