# Vendored Arke engine — redistribution notice

This directory redistributes the **unmodified official Arke portable executable**
(x64) so the plugin works out of the box on Windows x64 without any download.

- Upstream: https://github.com/Koimsurai/Arke (Arke © its authors)
- Version: **0.12.3** (release tag v0.12.3)
- File: arke-x64.exe = official asset arke-0.12.3.exe
- SHA-256: see SHA256SUMS.txt (official per-asset checksum of release v0.12.3);
  re-verified at every build and at placement.
- License: **AGPL-3.0** (full text in LICENSE). Corresponding source:
  https://github.com/Koimsurai/Arke/tree/v0.12.3
- Windows ARM64 is not vendored (package size); ARM64 hosts download the official
  ARM64 release at first activation, checksum-verified.
- Users may update to a newer official release via arke_provision (official
  download path, also checksum-verified).
