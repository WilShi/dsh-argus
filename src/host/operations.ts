/** Allowlisted operations. Command construction is pure and testable; execution
 * goes through spawn without a shell. Panel operations require a single-use
 * nonce; agent operations pass DSH's own approval policy first. */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { OpError } from './types.ts'

export const PRIORITY_CLASSES = ['Idle', 'BelowNormal', 'Normal', 'AboveNormal', 'High'] as const
export type PriorityClass = typeof PRIORITY_CLASSES[number]
export type OpKind = 'kill' | 'priority' | 'reveal' | 'open-window'

export function validatePid(pid: unknown): number {
  const n = typeof pid === 'number' ? pid : Number(pid)
  if (!Number.isInteger(n) || n <= 0 || n > 99_999_999) throw new OpError('bad-pid', 'pid must be a positive integer')
  return n
}

export function validatePriority(p: unknown): PriorityClass {
  if (typeof p === 'string' && (PRIORITY_CLASSES as readonly string[]).includes(p)) return p as PriorityClass
  throw new OpError('bad-priority', 'priority must be one of ' + PRIORITY_CLASSES.join(', '))
}

export function validateRevealPath(path: unknown): string {
  if (typeof path !== 'string' || path.length === 0 || path.length > 4096) throw new OpError('bad-path', 'invalid path')
  if (/["\u0000-\u001f]/.test(path)) throw new OpError('bad-path', 'path contains forbidden characters')
  return path
}

export interface BuiltCommand { file: string; args: string[] }

export function buildOperationCommand(op: OpKind, params: { pid?: number; priority?: PriorityClass; path?: string; argusPath?: string }): BuiltCommand {
  switch (op) {
    case 'kill': {
      const pid = validatePid(params.pid)
      return { file: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command', 'Stop-Process -Id ' + pid + ' -Force -ErrorAction Stop'] }
    }
    case 'priority': {
      const pid = validatePid(params.pid)
      const cls = validatePriority(params.priority)
      return { file: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command', "(Get-Process -Id " + pid + ").PriorityClass = '" + cls + "'"] }
    }
    case 'reveal': {
      const path = validateRevealPath(params.path)
      return { file: 'explorer.exe', args: ['/select,' + path] }
    }
    case 'open-window': {
      if (!params.argusPath) throw new OpError('not-installed', 'Argus is not installed')
      return { file: params.argusPath, args: [] }
    }
    default: throw new OpError('bad-op', 'unknown operation')
  }
}

export interface ProposedOp { op: OpKind; pid?: number; priority?: PriorityClass; path?: string; summary: string; expiresAt: number }

/** Single-use, short-lived confirmation tokens for panel operations. */
export class NonceStore {
  private map = new Map<string, ProposedOp>()
  constructor(private ttlMs = 60_000) {}
  propose(payload: Omit<ProposedOp, 'expiresAt'>): { nonce: string; summary: string; expiresAt: number } {
    this.sweep()
    const nonce = randomUUID()
    const expiresAt = Date.now() + this.ttlMs
    this.map.set(nonce, { ...payload, expiresAt })
    return { nonce, summary: payload.summary, expiresAt }
  }
  confirm(nonce: string): ProposedOp {
    this.sweep()
    const entry = this.map.get(nonce)
    if (!entry) throw new OpError('bad-nonce', 'confirmation expired or already used')
    this.map.delete(nonce)
    return entry
  }
  private sweep(): void {
    const now = Date.now()
    for (const [k, v] of this.map) if (v.expiresAt <= now) this.map.delete(k)
  }
}

export interface ExecDeps { platform: string; mock: boolean; spawnImpl?: typeof spawn }

export async function executeOperation(deps: ExecDeps, built: BuiltCommand, op: OpKind): Promise<{ ok: boolean; output: string; simulated?: boolean }> {
  if (deps.mock) {
    await new Promise(r => setTimeout(r, 120))
    return { ok: true, output: 'simulated ' + op + ' (mock mode)', simulated: true }
  }
  if (deps.platform !== 'win32') throw new OpError('unsupported-platform', 'operations require Windows')
  const sp = deps.spawnImpl ?? spawn
  return await new Promise((resolve, reject) => {
    const child = sp(built.file, built.args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', errOut = ''
    const timer = setTimeout(() => { try { child.kill() } catch { /* gone */ } reject(new OpError('timeout', 'operation timed out')) }, 30_000)
    child.stdout?.on('data', d => { out += String(d) })
    child.stderr?.on('data', d => { errOut += String(d) })
    child.on('error', e => { clearTimeout(timer); reject(new OpError('spawn-failed', e.message)) })
    child.on('exit', code => {
      clearTimeout(timer)
      // explorer.exe frequently exits non-zero even when the window opened.
      if (code === 0 || op === 'reveal') resolve({ ok: true, output: out.trim() || 'opened' })
      else reject(new OpError('op-failed', (errOut || out || 'exit code ' + code).trim().slice(0, 500)))
    })
  })
}
