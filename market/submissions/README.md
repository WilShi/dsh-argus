# Marketplace submissions

Prepared submission payloads and their status. See the root README for what the plugin does.

| Channel | Payload | Status |
|---|---|---|
| GitHub topic dsh-plugin (auto-indexes) | repo topics | topic set. chainCAI/dsh-plugins-store: active daily sync (00:00 +08), inclusion expected next sync after topic add. whoishuhu/dsh-plugin-index: **inactive since 2026-11-06** — do not expect inclusion |
| imsai-sh/awesome-deepseek-harness-plugins (1024Store, auto-merge fast path) | catalog entry wilshi--dsh-argus.json | PR #1217 submitted |
| awesome-dsh-plugin/awesome-dsh-plugin (human review) | awesome-dsh-plugin.yml | **wait: repo must be >= 1 day old (CI-enforced)**; submit after 2026-12-14 ~01:50 +08 by copying the yml to data/plugins/ (filename per their slug rule) in a one-file PR |
| dshplugin/dsh-plugin-hub (dsh-plugin.org, issue form + human review) | dsh-plugin-hub-issue.md | **accepted** — issue #1099 closed COMPLETED by maintainer (2026-12-13): listing requirements met, auto-indexed next scan on dsh-plugin.org; in-app Hub needs npm package (published) |
| bruc3van/awesome-dsh-plugin-pro (self-showcase) | — | not eligible yet: CI requires star > 10 |
| npm registry | dsh-argus@0.1.0 published; **v0.2.0 (bundled engine) ready, awaiting maintainer publish (2FA OTP)** | once 0.2.0 is live, run scripts/gen-market-index.mjs to repoint the index; scheduled round automates this |
| Self-published index | ../index.json | live at raw.githubusercontent.com (Discover source) |
| Upstream Stage 2 proposal (Ray-lea/Argus) | issue text | issue #482 opened (headless engine + local UI channel); awaiting maintainer response |

## awesome-dsh-plugin submission steps (when eligible)

1. Fork awesome-dsh-plugin/awesome-dsh-plugin.
2. Add exactly one file: data/plugins/<slug>.yml with the content of awesome-dsh-plugin.yml
   (slug = owner__repo per their CI; check scripts for case handling — use wilshi__dsh-argus.yml if lowercased).
3. PR title: "Add WilShi/dsh-argus". CI checks shape + repo age; a maintainer reads the repo before merging.
