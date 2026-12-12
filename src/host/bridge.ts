/** Persistent stdio MCP client to argus.exe --mcp (or the mock server).
 * Speaks the bridge's line-delimited JSON-RPC exactly as documented in
 * Argus crates/argus-app/src/automation/mcp.rs: initialize handshake,
 * notifications/initialized, then serialized tools/call. */
import { spawn, type ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mapRefusal } from './refusals.ts'
import type { EngineState } from './types.ts'

export class BridgeRefusal extends Error {
  constructor(public state: EngineState, message: string) { super(message); this.name = 'BridgeRefusal' }
}

interface Pending { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }

const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

export class PanelBridge {
  private child: ChildProcess | null = null
  private pending = new Map<number, Pending>()
  private nextId = 1
  private chain: Promise<unknown> = Promise.resolve()
  private handshake: Promise<void> | null = null
  private stderrTail = ''
  private callTimeoutMs: number
  private env?: NodeJS.ProcessEnv

  constructor(private command: string, private args: string[], opts?: { callTimeoutMs?: number; env?: NodeJS.ProcessEnv }) {
    this.callTimeoutMs = opts?.callTimeoutMs ?? 65_000
    this.env = opts?.env
  }

  setCommand(command: string, args: string[]): void {
    if (command === this.command && JSON.stringify(args) === JSON.stringify(this.args)) return
    this.command = command; this.args = args
    this.stop()
  }

  get alive(): boolean { return this.child !== null && this.child.exitCode === null && !this.child.killed }

  private ensureStarted(): void {
    if (this.alive) return
    this.handshake = null
    const child = spawn(this.command, this.args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: this.env ? { ...process.env, ...this.env } : undefined })
    this.child = child
    const rl = createInterface({ input: child.stdout! })
    rl.on('line', line => { if (this.child === child) this.onLine(line) })
    child.stderr!.on('data', d => { this.stderrTail = (this.stderrTail + String(d)).slice(-2000) })
    const failAll = (err: Error): void => {
      // Generation guard: a stale child's exit must not touch a newer bridge.
      if (this.child !== child) return
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(err) }
      this.pending.clear()
      this.child = null
      this.handshake = null
    }
    child.on('exit', () => failAll(new Error('argus bridge exited (' + this.stderrTail.slice(-300) + ')')))
    child.on('error', err => failAll(err))
  }

  private onLine(line: string): void {
    const text = line.trim()
    if (!text) return
    let msg: any
    try { msg = JSON.parse(text) } catch { return }
    const replyOne = (m: any): void => {
      if (m && typeof m.id === 'number' && this.pending.has(m.id)) {
        const p = this.pending.get(m.id)!
        this.pending.delete(m.id)
        clearTimeout(p.timer)
        if (m.error) p.reject(new Error(m.error.message ?? 'bridge error'))
        else p.resolve(m.result)
      }
    }
    if (Array.isArray(msg)) msg.forEach(replyOne)
    else replyOne(msg)
  }

  private request(method: string, params: unknown): Promise<any> {
    this.ensureStarted()
    const id = this.nextId++
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('argus bridge timeout: ' + method))
      }, this.callTimeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.child!.stdin!.write(payload, err => { if (err) { clearTimeout(timer); this.pending.delete(id); reject(err) } })
    })
  }

  private notify(method: string, params?: unknown): void {
    this.ensureStarted()
    this.child!.stdin!.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
  }

  private async ensureHandshake(): Promise<void> {
    if (!this.handshake) {
      this.handshake = (async () => {
        const result = await this.request('initialize', {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'dsh-argus-panel', version: '0.1.0' },
        })
        const negotiated = result?.protocolVersion
        if (typeof negotiated === 'string' && !SUPPORTED_VERSIONS.includes(negotiated)) {
          throw new Error('argus bridge negotiated unknown protocol ' + negotiated)
        }
        this.notify('notifications/initialized')
      })().catch(err => { this.handshake = null; throw err })
    }
    return this.handshake
  }

  /** Serialized tool call; refusals become BridgeRefusal with a mapped state. */
  callTool(name: string, args: Record<string, unknown> = {}): Promise<any> {
    const run = async (): Promise<any> => {
      await this.ensureHandshake()
      const result = await this.request('tools/call', { name, arguments: args })
      const text = Array.isArray(result?.content)
        ? result.content.filter((c: any) => c?.type === 'text').map((c: any) => c.text).join('\n')
        : ''
      if (result?.isError) throw new BridgeRefusal(mapRefusal(text), text)
      try { return JSON.parse(text) } catch { return text }
    }
    const next = this.chain.then(run, run)
    this.chain = next.catch(() => undefined)
    return next
  }

  /** Probe engine state through get_overview. */
  async probe(): Promise<{ state: EngineState; detail?: string }> {
    try {
      await this.callTool('get_overview')
      return { state: 'ok' }
    } catch (err) {
      if (err instanceof BridgeRefusal) return { state: err.state, detail: err.message }
      return { state: 'unknown', detail: err instanceof Error ? err.message : String(err) }
    }
  }

  stop(): void {
    const child = this.child
    this.child = null
    this.handshake = null
    if (child && !child.killed) { try { child.kill() } catch { /* already gone */ } }
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('bridge stopped')) }
    this.pending.clear()
  }
}
