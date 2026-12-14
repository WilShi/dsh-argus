/** Allowlisted operations. Command construction is pure and testable; execution
 * goes through spawn without a shell. Panel operations require a single-use
 * nonce; agent operations pass DSH's own approval policy first. */
import { randomUUID } from 'node:crypto'
import { OpError } from './types.ts'

export const PRIORITY_CLASSES = ['Idle', 'BelowNormal', 'Normal', 'AboveNormal', 'High'] as const
export type PriorityClass = typeof PRIORITY_CLASSES[number]
export type OpKind = 'kill' | 'priority' | 'eco' | 'suspend' | 'resume'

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
