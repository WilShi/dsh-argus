### Repository

https://github.com/WilShi/dsh-argus

### One-line value

Adds an Argus tab to the DSH sidebar with live Windows system readings, process/history/services views from the local Argus engine, plus agent diagnostic tools and confirmation-gated process operations.

### Category

Tools & Capabilities (tools)

### Install command

dsh plugin --profile argus-test add github:WilShi/dsh-argus#c82bdbaa82a4fc8b2ec53a08fd9a13151e34c6b0

(Ran successfully with dsh CLI 0.2.2-rc.5 on macOS: package installed from the pinned commit; bundle activation is correctly rejected on darwin because the bundle declares platforms ["win32"] — activation requires a Windows Host, which is the intended behavior. Windows real-engine E2E is tracked in the repo ROADMAP.)

### npm package

none (not published yet; git install and the self-published market index work today)

### License

MIT

### Self-check

- [x] The repository has the dsh-plugin topic.
- [x] The install command succeeds locally and the DSH version requirement is met (engines.dsh >=0.2.0-0 <0.3.0-0; tested against 0.2.2-rc.5; Windows-only activation by design).
- [x] repository in package.json matches this owner/repo.

### Notes

- Market index (format 1, validated with @deepseek-ai/dsh-plugin-market-index): https://raw.githubusercontent.com/WilShi/dsh-argus/main/market/index.json
- Release with prebuilt tarball: https://github.com/WilShi/dsh-argus/releases/tag/v0.1.0
- 17 unit/stdio/cordis-integration tests pass; CI runs on ubuntu-latest and windows-latest.
- No Argus code or binaries are bundled; Argus is downloaded from official GitHub Releases with SHA256 verification and remains AGPL-3.0.
