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
- **Never bundle Argus binaries or copy Argus source.** Downloads come from
  official GitHub Releases with SHA256 verification. Argus is AGPL-3.0; this
  plugin is MIT and stays a protocol-level integration.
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
