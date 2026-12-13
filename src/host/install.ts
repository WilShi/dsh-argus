/** Engine provisioning. Default: place the vendored official Argus executable
 * (x64, checksum-verified at build and at placement) so the plugin works out of
 * the box. ARM64 or missing vendor: download the official release, SHA256-
 * verified. The NSIS installer channel remains available for users who prefer
 * a registered install. Nothing is modified in the upstream binary. */
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { mkdir, writeFile, readFile, copyFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { OpError, type InstallProgress } from './types.ts'
import { managedDir, bundledEnginePath, type DetectEnv } from './detect.ts'

export const RELEASES_API = 'https://api.github.com/repos/Ray-lea/Argus/releases/latest'
const UA = { 'User-Agent': 'dsh-argus-plugin', Accept: 'application/vnd.github+json' }

export type InstallChannel = 'auto' | 'bundled' | 'portable' | 'installer'

/** Parse SHA256SUMS.txt lines: <64 hex>  <filename> (optional * binary marker). */
export function parseSums(text: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(line)
    if (m) out.set(m[2].trim().toLowerCase(), m[1].toLowerCase())
  }
  return out
}

export function selectAssets(release: any, arch: 'x64' | 'arm64', channel: 'portable' | 'installer'): { asset: any; sums: any } {
  const assets: any[] = Array.isArray(release?.assets) ? release.assets : []
  const suffix = channel === 'portable' ? '_' + arch + '.exe' : '_' + arch + '-setup.exe'
  const asset = assets.find(a => typeof a?.name === 'string' && a.name.startsWith('Argus_') && a.name.endsWith(suffix))
  const sums = assets.find(a => a?.name === 'SHA256SUMS.txt')
  if (!asset) throw new OpError('no-asset', 'no ' + channel + ' asset for ' + arch + ' in the latest release')
  if (!sums) throw new OpError('no-sums', 'release has no SHA256SUMS.txt')
  return { asset, sums }
}

export async function sha256File(path: string): Promise<string> {
  const buf = await readFile(path)
  return createHash('sha256').update(buf).digest('hex')
}

/** On a fresh Argus install (no settings file yet), enable AI access so the
 * plugin works without a manual toggle. Existing settings are never touched.
 * The panel discloses this preseed; the user can turn it off in Argus. */
export function preseedAiAccess(env: DetectEnv & { APPDATA?: string }): boolean {
  const cfg = join(env.APPDATA ?? '', 'dev.argus.taskmanager', 'settings.json')
  try {
    if (existsSync(cfg)) return false
    mkdirSync(dirname(cfg), { recursive: true })
    writeFileSync(cfg, JSON.stringify({ aiAccess: true }, null, 2))
    return true
  } catch {
    return false
  }
}

export interface InstallerDeps {
  platform: string
  mock: boolean
  env: DetectEnv & { APPDATA?: string }
  fetchImpl?: typeof fetch
  onInstalled?: () => void
}

export class Installer {
  progress: InstallProgress = { phase: 'idle' }
  lastSource: 'bundled' | 'official' | null = null
  private running = false
  constructor(private deps: InstallerDeps) {}

  resolveChannel(channel: InstallChannel): 'bundled' | 'portable' | 'installer' {
    if (channel !== 'auto') return channel
    if (this.deps.platform === 'win32' && process.arch === 'x64' && bundledEnginePath()) return 'bundled'
    return 'portable'
  }

  async run(channel: InstallChannel = 'auto'): Promise<string> {
    if (this.running) throw new OpError('install-busy', 'an install is already running')
    this.running = true
    try {
      return await this.runInner(this.resolveChannel(channel))
    } catch (err) {
      this.progress = { phase: 'error', error: err instanceof Error ? err.message : String(err) }
      throw err
    } finally {
      this.running = false
    }
  }

  private async runInner(channel: 'bundled' | 'portable' | 'installer'): Promise<string> {
    if (this.deps.mock) {
      const phases: InstallProgress['phase'][] = ['fetching-release', 'downloading', 'verifying', 'placing', 'done']
      for (const phase of phases) {
        this.progress = { phase, detail: 'mock install' }
        await new Promise(r => setTimeout(r, 80))
      }
      this.lastSource = 'bundled'
      this.deps.onInstalled?.()
      return join(managedDir(this.deps.env), 'argus.exe')
    }
    if (this.deps.platform !== 'win32') throw new OpError('unsupported-platform', 'install requires Windows')

    if (channel === 'bundled') {
      const src = bundledEnginePath()
      if (!src) throw new OpError('no-vendor', 'vendored engine missing; use the official download channel')
      this.progress = { phase: 'verifying', detail: 'vendored argus-x64.exe' }
      const sumsPath = join(dirname(src), 'SHA256SUMS.txt')
      const sums = parseSums(await readFile(sumsPath, 'utf8'))
      const expected = [...sums.entries()].find(([name]) => /_x64\.exe$/.test(name))?.[1]
      if (!expected) throw new OpError('no-sum-entry', 'vendor SHA256SUMS has no x64 portable entry')
      const actual = await sha256File(src)
      if (actual !== expected) throw new OpError('checksum-mismatch', 'vendored engine checksum mismatch')
      this.progress = { phase: 'placing' }
      const dest = managedDir(this.deps.env)
      await mkdir(dest, { recursive: true })
      const destExe = join(dest, 'argus.exe')
      await copyFile(src, destExe)
      this.lastSource = 'bundled'
      this.progress = { phase: 'done', detail: destExe }
      this.deps.onInstalled?.()
      return destExe
    }

    const f = this.deps.fetchImpl ?? fetch
    this.progress = { phase: 'fetching-release' }
    const relRes = await f(RELEASES_API, { headers: UA })
    if (!relRes.ok) throw new OpError('release-fetch-failed', 'GitHub API ' + relRes.status)
    const rel = await relRes.json()
    const arch: 'x64' | 'arm64' = process.arch === 'arm64' ? 'arm64' : 'x64'
    const { asset, sums } = selectAssets(rel, arch, channel)
    this.progress = { phase: 'downloading', detail: asset.name }
    const dir = join(tmpdir(), 'dsh-argus-install')
    await mkdir(dir, { recursive: true })
    const sumsRes = await f(sums.browser_download_url, { headers: { 'User-Agent': UA['User-Agent'] } })
    if (!sumsRes.ok) throw new OpError('sums-fetch-failed', 'SHA256SUMS download ' + sumsRes.status)
    const sumsText = await sumsRes.text()
    const assetRes = await f(asset.browser_download_url, { headers: { 'User-Agent': UA['User-Agent'] } })
    if (!assetRes.ok) throw new OpError('asset-fetch-failed', 'asset download ' + assetRes.status)
    const assetPath = join(dir, asset.name)
    await writeFile(assetPath, Buffer.from(await assetRes.arrayBuffer()))
    this.progress = { phase: 'verifying', detail: asset.name }
    const expected = parseSums(sumsText).get(asset.name.toLowerCase())
    if (!expected) throw new OpError('no-sum-entry', 'SHA256SUMS.txt has no entry for ' + asset.name)
    const actual = await sha256File(assetPath)
    if (actual !== expected) throw new OpError('checksum-mismatch', 'SHA256 mismatch for ' + asset.name)
    if (channel === 'portable') {
      this.progress = { phase: 'placing' }
      const dest = managedDir(this.deps.env)
      await mkdir(dest, { recursive: true })
      const destExe = join(dest, 'argus.exe')
      await copyFile(assetPath, destExe)
      this.lastSource = 'official'
      this.progress = { phase: 'done', detail: destExe }
      this.deps.onInstalled?.()
      return destExe
    }
    this.progress = { phase: 'running-installer', detail: asset.name }
    await new Promise<void>((resolve, reject) => {
      const child = spawn(assetPath, ['/S'], { windowsHide: true, stdio: 'ignore' })
      const timer = setTimeout(() => { try { child.kill() } catch { /* gone */ } reject(new OpError('installer-timeout', 'installer timed out')) }, 300_000)
      child.on('error', e => { clearTimeout(timer); reject(new OpError('installer-failed', e.message)) })
      child.on('exit', code => {
        clearTimeout(timer)
        if (code === 0) resolve()
        else reject(new OpError('installer-failed', 'installer exit ' + code))
      })
    })
    this.lastSource = 'official'
    this.progress = { phase: 'done' }
    this.deps.onInstalled?.()
    return ''
  }
}
