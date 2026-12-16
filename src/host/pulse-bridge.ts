/** stdio JSON-RPC client for the pulse-engine sidecar (cross-platform).
 * Crash-isolated: engine exit rejects pending calls and triggers restart. */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface PulseBridgeOpts {
  /** Explicit engine binary path (config override). */
  enginePath?: string
  onExit?: (code: number | null) => void
}

export function resolveEnginePath(explicit?: string): string | null {
  if (explicit && explicit.trim() && existsSync(explicit.trim())) return explicit.trim()
  const os = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux'
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  const exe = os === 'windows' ? 'pulse-engine.exe' : 'pulse-engine'
  const candidates = [
    join(fileURLToPath(new URL('.', import.meta.url)), '..', 'vendor-bin', `pulse-engine-${os}-${arch}`, exe),
    join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', 'vendor-bin', `pulse-engine-${os}-${arch}`, exe),
    join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', 'engine', 'target', 'release', exe),
  ]
  for (const c of candidates) if (existsSync(c)) return c
  return null
}

export class PulseBridge {
  private child: ChildProcess | null = null
  private nextId = 1
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
  private buf = ''
  private generation = 0
  private restarts = 0
  private stopped = false
  ready: Promise<void>
  private readyResolve!: () => void
  private readyReject!: (e: Error) => void
  private readySettled = false
  enginePath: string | null = null

  constructor(private opts: PulseBridgeOpts = {}) {
    this.ready = new Promise((res, rej) => { this.readyResolve = res; this.readyReject = rej })
  }

  private settleReady(e?: Error): void {
    if (this.readySettled) return
    this.readySettled = true
    if (e) this.readyReject(e); else this.readyResolve()
  }

  start(): boolean {
    const path = resolveEnginePath(this.opts.enginePath)
    this.enginePath = path
    if (!path) return false
    const child = spawn(path, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    this.child = child
    const gen = ++this.generation
    child.stdout!.on('data', (d: Buffer) => {
      if (gen !== this.generation) return
      this.buf += d.toString('utf8')
      let idx: number
      while ((idx = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, idx).trim()
        this.buf = this.buf.slice(idx + 1)
        if (!line) continue
        let msg: any
        try { msg = JSON.parse(line) } catch { continue }
        if (msg.event === 'ready') { this.restarts = 0; this.settleReady(); continue }
        const p = this.pending.get(msg.id)
        if (!p) continue
        this.pending.delete(msg.id)
        if (msg.error) p.reject(new Error(`${msg.error.code}: ${msg.error.message}`))
        else p.resolve(msg.result)
      }
    })
    child.on('exit', code => {
      if (gen !== this.generation) return
      this.settleReady(new Error('engine-exited: pulse-engine stopped (code ' + code + ')'))
      for (const [, p] of this.pending) p.reject(new Error('engine-exited: pulse-engine stopped'))
      this.pending.clear()
      this.child = null
      this.opts.onExit?.(code)
      if (!this.stopped && this.restarts < 5) {
        const delay = 1000 * Math.pow(2, this.restarts)
        setTimeout(() => { if (!this.stopped) { this.restarts++; this.start() } }, delay)
      }
    })
    child.on('error', (e) => {
      if (gen !== this.generation) return
      this.settleReady(new Error('engine-spawn-failed: ' + e.message))
      for (const [, p] of this.pending) p.reject(new Error('engine-spawn-failed'))
      this.pending.clear()
      this.child = null
    })
    return true
  }

  stop(): void {
    this.stopped = true
    this.generation++
    const c = this.child
    this.child = null
    if (c) { try { c.kill() } catch { /* gone */ } }
    for (const [, p] of this.pending) p.reject(new Error('bridge-stopped'))
    this.pending.clear()
  }

  call(method: string, params: Record<string, unknown> = {}, timeoutMs = 20_000): Promise<any> {
    if (!this.child) return Promise.reject(new Error('engine-not-running: pulse-engine unavailable'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`timeout: ${method}`)) }, timeoutMs)
      this.pending.set(id, {
        resolve: v => { clearTimeout(timer); resolve(v) },
        reject: e => { clearTimeout(timer); reject(e) },
      })
      this.child!.stdin!.write(JSON.stringify({ id, method, params }) + '\n')
    })
  }
}
