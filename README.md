# Argus + Arke for DSH (dsh-argus)

Bring **[Argus](https://github.com/Ray-lea/Argus)** (Rust Windows task manager) and **[Arke](https://github.com/Koimsurai/Arke)** (Rust Windows file explorer) into **[DeepSeek Harness](https://www.deepseek.com/en/harness)**: live system and file panels inside DSH, agent diagnostics over the official Argus MCP protocol and Arke Integration API v1, whole-computer search, and confirmation-gated operations.

> Status: **Stage 1 (companion integration)**. The panel and agent talk to the *real* Argus engine through its documented, read-only MCP bridge; write operations run through an allowlisted, confirmation-gated executor. Stage 2 (forked headless engine + full in-DSH replica UI) is planned in [ROADMAP.md](ROADMAP.md).

## What you get

- **Argus tab in the DSH right sidebar** (Windows): engine status, one-click install/launch, live overview (CPU / memory / disk / network / GPU, temperatures, power, suspected leaks), CPU trend sparkline, process table with sort/filter/details, 24 h high-usage events and history process ranking, services and startup items.
- **Agent tools**: `argus_status`, `argus_setup` (install / launch / guide), `argus_operate` (gated), plus the **10 official Argus MCP tools** registered as `mcp__argus__*` (overview, processes, process details, history metrics/series/events/processes/moment, services, startup).
- **Operations with a safety chain**: panel actions are two-step (propose → confirm dialog → single-use nonce); agent actions pass DSH's own approval policy first. Allowlist: end process, set priority class (no RealTime), reveal in Explorer, open the Argus window.
- **Out-of-the-box engine**: the official Argus v0.8.0 portable (x64) ships inside the plugin (AGPL redistribution with LICENSE + NOTICE); first activation places it, launches to tray (`--hidden`) and — on a fresh install only — preseeds the AI-access toggle with explicit disclosure in the panel. ARM64 hosts auto-download the official release (SHA256-verified). Existing Argus installs are detected and never modified; every documented bridge refusal maps to actionable guidance.

## Screenshots (mock-mode development capture)

Captured in the real DSH web GUI (0.2.2-rc.5) with the mock engine; the real-engine data path is verified separately on Windows CI (see ROADMAP).

| Overview | Confirmation dialog |
|---|---|
| ![Argus overview panel](assets/screenshots/redesign-argus.png) | ![Confirmation dialog](assets/screenshots/argus-confirm-dialog.png) |

![Argus processes tab](assets/screenshots/argus-processes.png)

![Arke explorer panel with preview pane](assets/screenshots/redesign-arke.png)

## Arke integration (v0.3.0+)

- Left-nav **Arke** row + global panel + right-sidebar tab: whole-computer search over the Arke index (ext:/size:/dm: syntax), current window/tab/pane state, open-in-Arke actions.
- Agent tools: arke_status, arke_state, arke_search, arke_open, arke_commands, arke_run, arke_provision.
- **In-DSH file browse (read-only)**: directory listing, navigation and rich preview inside the panel (host fs over the authenticated loopback API); Arke search hits open in the panel browser; "Open in Arke" stays an optional jump to the native window for heavy operations.
- **Rich preview**: Markdown rendered (marked + DOMPurify sanitization), HTML rendered in a script-sandboxed iframe, images/audio/video inline, CSV as table, JSON pretty-printed, code with line numbers + wrap toggle + copy; rendered/source toggle and Esc to close.
- Arke x64 ships inside the plugin (AGPL redistribution with LICENSE + NOTICE, checksum-gated at build and placement): first activation places it with **no download**. ARM64 auto-downloads the official release (per-asset SHA-256 verified). Its Integration API is local-only, needs no toggle, and exposes no file-changing commands by design.

## DSH version compatibility

Declared range: `engines.dsh: ">=0.2.0-0 <0.3.0-0"` — every 0.2.x release including alpha/rc prereleases; 0.1.x and older, and 0.3.x (including the published 0.3.0-alpha/rc), are excluded. The range is enforced at install time and profile startup.

| DSH version | Status |
|---|---|
| 0.2.0-rc.1 | runtime verified: web boot, client bundle serving, panel API, agent tools via built-in proxy (this line ships no mcp-manager) |
| 0.2.1-rc.5 | runtime verified (same proxy path); install verified |
| 0.2.2-rc.5 | fully verified: install, host runtime, real GUI panel flow, Windows real-engine E2E, official manager registration |
| 0.2.3-alpha.4 | install/manifest level verified (engines accepted, platform gate correct); manager path |
| other 0.2.x | in declared range; same stable plugin surface (tools/webServer/inject/effect + client module-loader contract) |
| 0.3.0-alpha.1 / 0.3.0-rc.1 | excluded by the range; the installer offers an explicit `allow-version ... --accept-risk` override (untested territory) |

Agent tooling adapts to the host: on 0.2.2+ the official `dsh-mcp-manager` registration is used; on 0.2.0/0.2.1 (no manager) the plugin registers built-in proxy tools with the same names and schemas, forwarded over its own MCP bridge. Note: 0.2.0/0.2.1 plugin-managers do not enforce bundle platform gates, so the bundle loads on any OS there; outside Windows the engine simply reports unsupported.

Activation is Windows-only (`dsh.bundle.platforms: ["win32"]`) regardless of version. When 0.3.0 ships, compatibility will be re-verified and the range bumped.

## Requirements

- Windows 10 22H2 (19045)+ or Windows 11, x64 or ARM64 (the bundle declares `platforms: ["win32"]`; other platforms show it as unsupported).
- DSH desktop/web ≥ 0.2 (tested against 0.2.2-rc.5).
- Argus engine: v0.8.0 bundled for x64; ARM64 auto-downloads the official release; or point `argusPath` at an existing copy.
- Argus must be **running** (tray is fine) with **AI access enabled** for data queries.

## Install

```sh
# npm (once published)
dsh plugin add dsh-argus

# or git (pin the commit)
dsh plugin add github:WilShi/dsh-argus#<commit>
```

Or browse it in DSH: enable **Custom plugin indexes**, then add this index source in **Plugins → Discover**:

```
https://raw.githubusercontent.com/WilShi/dsh-argus/main/market/index.json
```

## Configuration (profile patch / plugin row)

| Key | Default | Meaning |
|---|---|---|
| `argusPath` | `''` | Explicit path to `argus.exe` (portable). Empty = auto-detect (managed portable dir, Program Files, per-user Programs). |
| `autoLaunch` | `true` | Launch Argus into the tray when the plugin activates. |
| `mock` | `false` | Developer mode: simulated engine + mock MCP server. Never enable in production. |

## How it works

```
DSH GUI ── Argus tab (client face, React)
              │ same-origin loopback JSON API (/argus-plugin, auth required)
DSH Host ── dsh-argus host face
              ├─ PanelBridge: persistent stdio MCP client → argus.exe --mcp → named pipe → running Argus
              ├─ ctx.mcpManager.register('argus') → agent tools mcp__argus__*
              ├─ Installer: official GitHub Release + SHA256SUMS verification
              └─ Operations: allowlisted PowerShell/explorer commands, nonce-gated
```

The MCP bridge is spawned by the Host **outside** the bash sandbox: Argus's pipe only answers the same Windows user, non-sandboxed, medium-integrity-or-above processes (DSH's Windows bash sandbox uses a low-integrity token and would be refused — this is why the plugin registers MCP instead of shelling out).

## Security & privacy

- Panel API: loopback-only, registered with the web server's authenticated route policy; operations require a single-use 60 s nonce issued after a propose step that shows the exact target (process name + PID).
- Agent operations go through DSH's approval/permission system; the allowlist never includes registry, service deletion, or arbitrary commands.
- Argus excludes command lines, accounts, network connections/addresses, serials/SMART details and file-lock details from AI access by design; this plugin does not bypass any of that.
- **Data queried by the agent is sent to the model service.** Argus anonymizes user folders, but process/path names still reveal installed software. The panel shows this notice.
- On a **fresh** Argus install the plugin preseeds `aiAccess: true` (local same-user read-only pipe) so it works without a manual toggle; the panel discloses this and Argus settings can turn it off. Existing settings files are never touched.
- Nothing is bundled: Argus binaries are downloaded at the user's request from official GitHub Releases, checksum-verified, and remain under Argus's AGPL-3.0 license.

## Development (any OS)

```sh
pnpm install
pnpm build        # host ESM bundle + client module-loader bundle + mock server
pnpm typecheck
pnpm test         # unit + real-stdio bridge tests against the mock + cordis integration
```

Mock mode (`mock: true`) runs the full panel/API/tool surface against a deterministic simulated engine (`src/host/mock-argus-mcp.mjs`) that implements the documented protocol and all six refusal semantics — so development and CI work on macOS/Linux. Real-engine behavior (pipe security, actual readings, PowerShell operations) requires Windows; see ROADMAP.md for the verification plan.

## Limitations (Stage 1, honest list)

- Write operations are OS-level (PowerShell `Stop-Process`, `PriorityClass`, Explorer reveal), not Argus's internal command layer; service/startup **management** is read-only in the panel (use the native Argus window for those).
- No connections/ports, file-lock or SMART detail views (Argus MCP privacy exclusions).
- History charts are simplified sparklines; the native app remains the best experience for deep history playback (`Open Argus window` is one click away).
- Real-engine E2E **passes on GitHub Actions windows-latest** against official Argus v0.8.0: install → tray launch → MCP bridge → plugin API → real priority/kill operations on a sacrificial process. UAC/admin scenarios and a Windows-desktop visual pass remain pending (see ROADMAP).

## Listing

This plugin has been submitted to [DSH Plugin Hub](https://dsh-plugin.org) for listing (dsh-plugin.org). Repository topic: `dsh-plugin`. See [market/submissions/README.md](market/submissions/README.md) for all distribution channels and their status.

## License

MIT for this plugin's own code. `vendor/argus/` redistributes the unmodified official Argus x64 portable under **AGPL-3.0** (full text + NOTICE with version, SHA-256 and corresponding-source URL); no Argus source is copied into plugin code. Not affiliated with the Argus project or DeepSeek.
