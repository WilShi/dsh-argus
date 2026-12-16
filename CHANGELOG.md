# Changelog

## 0.10.0 — 2026-12-16

- DSH 0.3.0-rc.2 compatibility: the client bundle now registers `meta: () => ({})`
  (a `ClientModuleMetaFactory`) instead of `meta: {}`, fixing the 0.3 console error
  `module styles: metadata of "dsh-syspulse" failed; ... TypeError: record.meta is not a function`.
  DSH 0.2.2-rc.5 ignores the `meta` field, so the same bundle stays compatible.
- Verified on DSH 0.3.0-rc.2 (isolated DSH_HOME: listPlugins active, console clean,
  Pulse monitor and Pulse files panels) and on 0.2.2-rc.5.

## 0.9.0 — 2026-12-15

- DSH 0.3.x support: `engines.dsh` widened to `>=0.2.0-0 <0.4.0-0`; verified real
  0.3.0-rc.2 boot + GUI both panels.
