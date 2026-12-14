/** Arke integration over its documented Integration API v1 (docs/integration.md):
 * arke.exe --api - reads one JSON request from stdin, replies one JSON line on
 * stdout. Local-only, no toggle; the interface never exposes file-changing
 * commands (run replies not_allowed for them). Auto-provisioned from official
 * releases with per-asset SHA-256 verification; not vendored (package size). */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { OpError, type InstallProgress } from './types.ts'
import type { DetectEnv } from './detect.ts'

export const ARKE_RELEASES_API = 'https://api.github.com/repos/Koimsurai/Arke/releases/latest'

export interface ArkeDetectEnv extends DetectEnv { USERPROFILE?: string }

export function arkeManagedDir(env: ArkeDetectEnv): string {
  return join(env.LOCALAPPDATA ?? '', 'dsh-argus', 'arke')
}

export function arkeCandidatePaths(env: ArkeDetectEnv, configPath?: string): string[] {
  const out: string[] = []
  if (configPath && configPath.trim()) out.push(configPath.trim())
  out.push(join(arkeManagedDir(env), 'arke.exe'))
  if (env.ProgramFiles) out.push(join(env.ProgramFiles, 'Arke', 'arke.exe'))
  if (env.USERPROFILE) out.push(join(env.USERPROFILE, 'scoop', 'apps', 'arke', 'current', 'arke.exe'))
  return out
}

export function findArke(platform: string, env: ArkeDetectEnv, configPath?: string): string | null {
  if (platform !== 'win32') return null
  for (const p of arkeCandidatePaths(env, configPath)) {
    try { if (existsSync(p)) return p } catch { /* unreadable */ }
  }
  return null
}


/** Vendored official Arke executable (x64), same policy as Argus: unmodified
 * official release asset, AGPL-3.0, checksum-gated at build and placement. */
export function bundledArkePath(): string | null {
  for (const rel of ['../vendor/arke/arke-x64.exe', '../../vendor/arke/arke-x64.exe']) {
    try {
      const p = fileURLToPath(new URL(rel, import.meta.url))
      if (existsSync(p)) return p
    } catch { /* next anchor */ }
  }
  return null
}

export class ArkeError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'ArkeError' }
}

/** One Integration API call through the command line channel. Transient
 * spawn failures (e.g. first-run antivirus scan of a fresh executable) are
 * retried with backoff before surfacing. */
export async function arkeCall(exe: string, request: Record<string, unknown>, timeoutMs = 20_000): Promise<any> {
  let lastErr: Error | null = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await arkeCallOnce(exe, request, timeoutMs)
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err))
      const code = (err as any)?.code
      if (code !== 'spawn-failed' || attempt === 2) throw lastErr
      await new Promise(r => setTimeout(r, 2500 * (attempt + 1)))
    }
  }
  throw lastErr
}

function arkeCallOnce(exe: string, request: Record<string, unknown>, timeoutMs: number): Promise<any> {
  return new Promise((resolve, reject) => {
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(exe, ['--api', '-'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (err) {
      reject(new ArkeError('spawn-failed', err instanceof Error ? err.message : String(err)))
      return
    }
    let out = ''
    let errOut = ''
    const timer = setTimeout(() => { try { child.kill() } catch { /* gone */ } reject(new ArkeError('unavailable', 'Arke did not answer in time')) }, timeoutMs)
    child.stdout!.on('data', d => { out += String(d) })
    child.stderr!.on('data', d => { errOut += String(d) })
    child.on('error', e => { clearTimeout(timer); reject(new ArkeError('spawn-failed', e.message)) })
    child.on('exit', code => {
      clearTimeout(timer)
      const line = out.trim().split(/\r?\n/).pop() ?? ''
      let reply: any = null
      try { reply = JSON.parse(line) } catch { /* not JSON */ }
      if (reply && reply.error) {
        reject(new ArkeError(String(reply.error.code ?? 'unknown'), String(reply.error.message ?? 'Arke error')))
        return
      }
      if (code !== 0 || !reply) {
        reject(new ArkeError('unavailable', errOut.trim().slice(0, 300) || 'Arke reply missing (exit ' + code + ')'))
        return
      }
      resolve(reply)
    })
    child.stdin!.end(JSON.stringify({ v: 1, ...request }))
  })
}

/** Simulated Integration API replies for mock mode (clearly labeled by caller). */
export function mockArkeCall(request: Record<string, unknown>): any {
  const cmd = String(request.cmd ?? '')
  switch (cmd) {
    case 'state': return { v: 1, windows: [{ hwnd: '0x1A2B3C', active: true, tabs: [{ active: true, panes: [{ active: true, location: { kind: 'folder', path: 'D:\\Work' }, selection: ['D:\\Work\\report.docx'] }] }] }] }
    case 'commands': return { v: 1, commands: [{ id: 'new_tab', name: 'New tab' }, { id: 'refresh', name: 'Refresh' }, { id: 'copy_paths', name: 'Copy paths' }] }
    case 'search': return { v: 1, hits: [
      { path: 'C:\\docs\\report.pdf', is_dir: false, size: 12345 },
      { path: 'C:\\docs\\reports', is_dir: true, size: null },
    ] }
    case 'open': case 'run': return { v: 1, ok: true }
    default: return { v: 1, error: { code: 'unknown_command', message: 'no command has the id "' + cmd + '"' } }
  }
}

/** Launch Arke resident in background (tray, no window) so the Integration
 * API (search/state) has a running instance to talk to. Idempotent: Arke's
 * single-instance pipe forwards to the resident process. */
export function launchArke(exe: string): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const child = spawn(exe, ['--background'], { detached: true, stdio: 'ignore', windowsHide: true })
      child.on('error', reject)
      child.unref()
      resolve()
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)))
    }
  })
}

export interface ArkeProvisionDeps {
  platform: string
  mock: boolean
  env: ArkeDetectEnv
  fetchImpl?: typeof fetch
  onProvisioned?: () => void
}

export class ArkeProvisioner {
  progress: InstallProgress = { phase: 'idle' }
  lastSource: 'bundled' | 'official' | null = null
  private running = false
  constructor(private deps: ArkeProvisionDeps) {}

  /** Bundled x64 wins; ARM64 or missing vendor falls back to official download. */
  resolveChannel(): 'bundled' | 'official' {
    if (this.deps.platform === 'win32' && process.arch === 'x64' && bundledArkePath()) return 'bundled'
    return 'official'
  }

  async run(): Promise<string> {
    if (this.running) throw new OpError('install-busy', 'an Arke provision is already running')
    this.running = true
    try {
      if (this.deps.mock) {
        this.progress = { phase: 'done', detail: 'mock arke' }
        this.lastSource = 'bundled'
        this.deps.onProvisioned?.()
        return join(arkeManagedDir(this.deps.env), 'arke.exe')
      }
      if (this.deps.platform !== 'win32') throw new OpError('unsupported-platform', 'Arke provision requires Windows')
      if (this.resolveChannel() === 'bundled') {
        const src = bundledArkePath()!
        this.progress = { phase: 'verifying', detail: 'vendored arke-x64.exe' }
        const sums = await readFile(join(dirname(src), 'SHA256SUMS.txt'), 'utf8')
        const expected = sums.trim().split(/\s+/)[0].toLowerCase()
        const buf = await readFile(src)
        const actual = createHash('sha256').update(buf).digest('hex')
        if (actual !== expected) throw new OpError('checksum-mismatch', 'vendored Arke checksum mismatch')
        this.progress = { phase: 'placing' }
        const dest = arkeManagedDir(this.deps.env)
        await mkdir(dest, { recursive: true })
        const destExe = join(dest, 'arke.exe')
        await writeFile(destExe, buf)
        this.lastSource = 'bundled'
        this.progress = { phase: 'done', detail: destExe }
        this.deps.onProvisioned?.()
        return destExe
      }
      const f = this.deps.fetchImpl ?? fetch
      this.progress = { phase: 'fetching-release' }
      const relRes = await f(ARKE_RELEASES_API, { headers: { 'User-Agent': 'dsh-argus-plugin', Accept: 'application/vnd.github+json' } })
      if (!relRes.ok) throw new OpError('release-fetch-failed', 'GitHub API ' + relRes.status)
      const rel = await relRes.json()
      const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
      const ver = String(rel.tag_name ?? '').replace(/^v/, '')
      const wanted = arch === 'arm64' ? 'arke-' + ver + '-arm64.exe' : 'arke-' + ver + '.exe'
      const assets: any[] = rel.assets ?? []
      const asset = assets.find(a => a?.name === wanted)
        ?? assets.find(a => typeof a?.name === 'string' && a.name.startsWith('arke-') && a.name.endsWith('.exe') && !a.name.includes('setup') && (arch === 'arm64') === a.name.includes('arm64'))
      const sumAsset = asset && assets.find(a => a.name === asset.name + '.sha256')
      if (!asset || !sumAsset) throw new OpError('no-asset', 'no portable ' + arch + ' asset with sha256 in latest Arke release')
      this.progress = { phase: 'downloading', detail: asset.name }
      const dir = join(tmpdir(), 'dsh-arke-install')
      await mkdir(dir, { recursive: true })
      const sumRes = await f(sumAsset.browser_download_url, { headers: { 'User-Agent': 'dsh-argus-plugin' } })
      if (!sumRes.ok) throw new OpError('sums-fetch-failed', 'sha256 download ' + sumRes.status)
      const expected = (await sumRes.text()).trim().split(/\s+/)[0].toLowerCase()
      const assetRes = await f(asset.browser_download_url, { headers: { 'User-Agent': 'dsh-argus-plugin' } })
      if (!assetRes.ok) throw new OpError('asset-fetch-failed', 'asset download ' + assetRes.status)
      const buf = Buffer.from(await assetRes.arrayBuffer())
      const actual = createHash('sha256').update(buf).digest('hex')
      this.progress = { phase: 'verifying', detail: asset.name }
      if (actual !== expected) throw new OpError('checksum-mismatch', 'SHA256 mismatch for ' + asset.name)
      this.progress = { phase: 'placing' }
      const dest = arkeManagedDir(this.deps.env)
      await mkdir(dest, { recursive: true })
      const destExe = join(dest, 'arke.exe')
      await writeFile(destExe, buf)
      this.progress = { phase: 'done', detail: destExe }
      this.lastSource = 'official'
      this.deps.onProvisioned?.()
      return destExe
    } catch (err) {
      this.progress = { phase: 'error', error: err instanceof Error ? err.message : String(err) }
      throw err
    } finally {
      this.running = false
    }
  }
}
