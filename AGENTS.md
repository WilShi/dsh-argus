# AGENTS.md — rules for AI agents working in this repository

## Project

dsh-argus: a DeepSeek Harness plugin integrating the Argus Windows task manager
via its official read-only MCP stdio protocol. Dual-face package: host face
(`src/host`, cordis plugin) + client face (`src/client`, DSH module-loader bundle).

## Commands

- `pnpm build` — esbuild host ESM + client loader-contract bundle + mock copy
- `pnpm typecheck` — tsc --noEmit
- `pnpm test` — node:test via tsx (unit, real-stdio bridge vs mock, cordis integration)

## Hard rules

- **Zero runtime dependencies on DSH packages.** Everything goes through ctx
  services; type shims live in `src/host/types.ts` and `src/client/dsh.d.ts`.
- **Never weaken the safety chain**: loopback-only API, allowlisted operations,
  single-use nonces, no RealTime priority, no shell string interpolation of
  user input (spawn with args arrays only).
- **Vendored engine policy:** `vendor/argus/` and `vendor/arke/` redistribute
  the unmodified official x64 portables (Argus, Arke) under AGPL-3.0 (LICENSE +
  NOTICE.md carry version, SHA-256 and corresponding-source URL). Only official
  release assets; verify checksums at build and placement; never modify the
  binaries; update NOTICE on version bumps. ARM64 and updates use the official
  download path (SHA256-verified). Plugin code stays MIT and protocol-level; no
  upstream source copied.
- **Mock data must always be labeled** (MOCK badge, `simulated` flags). The mock
  server implements the documented refusal strings exactly — keep them in sync
  with Argus docs/guide/settings/ai-access.md when upgrading.
- The client bundle must keep the `window.__ModuleLoader__.load({id, factory, meta})`
  contract; platform modules (react, react/jsx-runtime) resolve via the injected
  require. Do not add other runtime externals without checking the platform
  module table.
- Windows-only behavior is gated by `dsh.bundle.platforms` AND runtime checks;
  keep both. macOS/Linux development uses `mock: true` only.
- Do not claim real-engine verification without a Windows run; the README and
  ROADMAP track what is verified where.
