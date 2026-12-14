/** Allowlisted operations over the pulse engine, behind propose->confirm nonces. */
import type { PulseBridge } from './pulse-bridge.ts'
import { validatePid, validatePriority, type OpKind, type PriorityClass } from './operations.ts'

export interface OpsDeps { bridge: PulseBridge; nonces: { propose: (p: any) => any; confirm: (n: string) => any } }

export function createOpsService(deps: OpsDeps) {
  const propose = async (body: any) => {
    const op: OpKind = body?.op
    if (!['kill', 'priority', 'eco', 'suspend', 'resume'].includes(op)) throw Object.assign(new Error('op must be kill, priority, eco, suspend, resume'), { code: 'bad-op' })
    const pid = validatePid(body.pid)
    let priority: PriorityClass | undefined
    if (op === 'priority') priority = validatePriority(body.priority)
    let label = 'pid ' + pid
    try { const d = await deps.bridge.call('process', { pid }); label = d?.name ?? label } catch { /* engine offline */ }
    const summary = op === 'kill' ? 'End process ' + label + ' (PID ' + pid + ')'
      : op === 'priority' ? 'Set priority of ' + label + ' (PID ' + pid + ') to ' + priority
      : op === 'eco' ? 'Efficiency mode ' + (body.on === false ? 'off' : 'on') + ' for ' + label + ' (PID ' + pid + ')'
      : (op === 'suspend' ? 'Suspend ' : 'Resume ') + label + ' (PID ' + pid + ')'
    return { ...deps.nonces.propose({ op, pid, priority, summary }), detail: { op, pid, priority, label, on: body.on !== false } }
  }
  const confirm = async (nonce: string) => {
    const entry = deps.nonces.confirm(nonce)
    const params: Record<string, unknown> = { op: entry.op, pid: entry.pid }
    if (entry.op === 'priority') params.priority = entry.priority
    if (entry.op === 'eco') params.on = entry.detail?.on !== false
    return await deps.bridge.call('op', params, 30_000)
  }
  return { propose, confirm }
}
