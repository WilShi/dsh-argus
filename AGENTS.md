# AGENTS.md — rules for AI agents working in this repository

## Project

dsh-syspulse: a fully self-implemented, cross-platform (macOS / Windows / Linux)
system-monitor + file-manager plugin for DeepSeek Harness. No third-party
engine binaries, no Argus/Arke code or branding. Rust sidecar engine
(`engine/`, crate pulse-engine) speaks line-delimited JSON-RPC over stdio;
TypeScript host face (`src/host`) bridges it; client face (`src/client`)
renders the v4 design (DSH-neutral tokens, no purple/gradient AI-slop).

## Commands

- `pnpm build` — esbuild host ESM + client loader-contract bundle
- `pnpm build:engine` — cargo build --release (current platform)
- `pnpm typecheck` — tsc --noEmit
- `pnpm test` — node:test via tsx (unit, real-stdio bridge vs REAL engine, cordis integration)

## Hard rules

- **Zero runtime dependencies on DSH packages.** Everything through ctx services.
- **Never weaken the safety chain**: loopback-only API, allowlisted operations,
  single-use nonces, no RealTime priority, no shell string interpolation of user
  input (spawn with args arrays only). File mutations (0.8+) require the same
  propose→confirm nonce chain plus DSH approval.
- **Cross-platform differences are silent**: omit unavailable metrics per OS;
  never render "not supported on this OS" notices or mock/simulated badges in
  production UI. No useless prompts.
- **Clean-room**: no upstream source copied; only public OS APIs and crates.
  Plugin and engine are MIT.
- Client bundle keeps the `window.__ModuleLoader__.load({id, factory, meta})`
  contract; `meta` must be a 0.3 `ClientModuleMetaFactory` (`() => ({})`; 0.2.2
  ignores it); platform modules resolve via injected require.
- Design: DSH neutral-bluish tokens; brand blue flat and small-area only;
  semantic green/amber/red; no purple, no gradient meshes; bento + mono
  numerals + relative time; keyboard-first; skeletons + optimistic refresh.
- Do not claim real-engine verification without a run on that OS; README and
  ROADMAP track what is verified where (mac + win CI E2E).
