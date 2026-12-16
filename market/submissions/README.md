# Marketplace submissions

Prepared submission payloads and their status. See the root README for what the plugin does.

| Channel | Payload | Status |
|---|---|---|
| GitHub topic dsh-plugin (auto-indexes) | repo topics | topic set (verified). chainCAI/dsh-plugins-store: sync active (generatedAt 2026-12-14T05:59Z) but our latest push landed after that window; inclusion expected next sync (16:00Z daily), re-check next round. whoishuhu/dsh-plugin-index: **inactive since 2026-11-06** — do not expect inclusion |
| imsai-sh/awesome-deepseek-harness-plugins (1024Store, auto-merge fast path) | catalog entry wilshi--dsh-syspulse.json | PR #1217 repointed 2026-12-15 to wilshi--dsh-syspulse.json; awaiting maintainer workflow approval |
| awesome-dsh-plugin/awesome-dsh-plugin (human review) | awesome-dsh-plugin.yml | **PR #22864** repointed 2026-12-15 to data/plugins/WilShi__dsh-syspulse.yml (native pivot); check + Submission gate SUCCESS after repoint; awaiting maintainer merge |
| dshplugin/dsh-plugin-hub (dsh-plugin.org, issue form + human review) | dsh-plugin-hub-issue.md | **accepted** — issue #1099 closed COMPLETED by maintainer (2026-12-13): listing requirements met, auto-indexed next scan on dsh-plugin.org; in-app Hub needs npm package (published) |
| bruc3van/awesome-dsh-plugin-pro (self-showcase) | — | not eligible yet: CI requires star > 10 |
| npm registry | **dsh-syspulse@0.10.1 published 2026-12-16** (0.10.0 deprecated: stale tarball) (web-auth approved; registry propagation confirmed 2026-12-16); legacy dsh-argus@0.4.0 deprecated 2026-12-16 pointing to dsh-syspulse | index source: npm 0.10.1 (validated) |
| Self-published index | ../index.json | live at raw.githubusercontent.com (Discover source) |
| Upstream Stage 2 proposal (Ray-lea/Argus) | issue text | issue #482 opened (headless engine + local UI channel); awaiting maintainer response |

## awesome-dsh-plugin submission steps (when eligible)

1. Fork awesome-dsh-plugin/awesome-dsh-plugin.
2. Add exactly one file: data/plugins/<slug>.yml with the content of awesome-dsh-plugin.yml
   (slug = owner__repo per their CI; check scripts for case handling — use wilshi__dsh-syspulse.yml if lowercased).
3. PR title: "Add WilShi/dsh-syspulse". CI checks shape + repo age; a maintainer reads the repo before merging.
