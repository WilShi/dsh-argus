/** Argus discovery: candidate paths, version probe, managed portable dir. */
import { existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface DetectEnv { LOCALAPPDATA?: string; ProgramFiles?: string; 'ProgramFiles(x86)'?: string }

export function managedDir(env: DetectEnv): string {
  return join(env.LOCALAPPDATA ?? '', 'dsh-argus', 'argus')
}

/** Candidate argus.exe locations in priority order (Windows). */
export function candidatePaths(env: DetectEnv, configPath: string | undefined): string[] {
  const out: string[] = []
  if (configPath && configPath.trim()) out.push(configPath.trim())
  out.push(join(managedDir(env), 'argus.exe'))
  if (env.ProgramFiles) out.push(join(env.ProgramFiles, 'Argus', 'argus.exe'))
  if (env.LOCALAPPDATA) out.push(join(env.LOCALAPPDATA, 'Programs', 'Argus', 'argus.exe'))
  return out
}

/** Vendored official engine shipped inside the package (x64). Resolves from
 * the compiled bundle (lib/) or from source checkouts (src/host/). */
export function bundledEnginePath(): string | null {
  for (const rel of ['../vendor/argus/argus-x64.exe', '../../vendor/argus/argus-x64.exe']) {
    try {
      const p = fileURLToPath(new URL(rel, import.meta.url))
      if (existsSync(p)) return p
    } catch { /* next anchor */ }
  }
  return null
}

export function findArgus(platform: string, env: DetectEnv, configPath?: string): string | null {
  if (platform !== 'win32') return null
  for (const p of candidatePaths(env, configPath)) {
    try { if (existsSync(p)) return p } catch { /* unreadable candidate */ }
  }
  return null
}

/** Version via the installer-only CLI command; exits immediately, no GUI. */
export function argusVersion(exe: string, timeoutMs = 8000): Promise<string | null> {
  return new Promise(resolve => {
    try {
      execFile(exe, ['--argus-build-info'], { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
        if (err) return resolve(null)
        try {
          const info = JSON.parse(String(stdout))
          resolve(typeof info.version === 'string' ? info.version : null)
        } catch { resolve(null) }
      })
    } catch { resolve(null) }
  })
}
