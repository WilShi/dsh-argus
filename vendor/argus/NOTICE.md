# Vendored Argus engine — redistribution notice

This directory redistributes the **unmodified official Argus portable executable**
(x64) so the plugin works out of the box on Windows x64.

- Upstream: https://github.com/Ray-lea/Argus (Argus © its authors)
- Version: **0.8.0** (release tag v0.8.0)
- File: argus-x64.exe = official asset Argus_0.8.0_x64.exe
- SHA-256: cb58ed8061b9457cd30c8088fac00eba2efef4f2d23942c8344169c26aae993b
  (matches the official SHA256SUMS.txt of release v0.8.0, kept alongside)
- License: **AGPL-3.0** (full text in LICENSE). Corresponding source is available
  from the upstream repository at tag v0.8.0:
  https://github.com/Ray-lea/Argus/tree/v0.8.0
- Windows ARM64 is not vendored (package size); on ARM64 hosts the plugin
  downloads the official ARM64 release at first activation, checksum-verified.
- The build script re-verifies the vendored checksum on every build.
- Users may update to a newer official release at any time via the panel or
  argus_setup (official download path, also checksum-verified).
