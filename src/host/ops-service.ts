/** Shared propose/confirm service behind both the panel API and the agent tool. */
import { OpError } from './types.ts'
import type { PanelBridge } from './bridge.ts'
import {
  buildOperationCommand, executeOperation, validatePid, validatePriority, validateRevealPath,
  type NonceStore, type OpKind, type PriorityClass,
} from './operations.ts'

export interface OpsDeps {
  platform: string
  mock: boolean
  bridge: PanelBridge
  nonces: NonceStore
  argusPath: () => string | null
}

function processLabel(info: any, pid: number): string {
  const name = info?.name ?? info?.process?.name ?? info?.processName ?? info?.image ?? info?.path
  return typeof name === 'string' && name.length > 0 ? name : 'PID ' + pid
}

export function createOpsService(deps: OpsDeps) {
  const propose = async (body: any): Promise<{ nonce: string; summary: string; expiresAt: number; detail: { op: OpKind; pid?: number; priority?: PriorityClass; path?: string; label?: string } }> => {
    const op: OpKind = body?.op
    if (!['kill', 'priority', 'reveal', 'open-window'].includes(op)) {
      throw new OpError('bad-op', 'op must be kill, priority, reveal, or open-window')
    }
    if (!(deps.mock || deps.platform === 'win32')) throw new OpError('unsupported-platform', 'operations require Windows')
    let pid: number | undefined
    let priority: PriorityClass | undefined
    let path: string | undefined
    let label: string | undefined
    let summary: string
    if (op === 'kill' || op === 'priority') {
      pid = validatePid(body.pid)
      if (op === 'priority') priority = validatePriority(body.priority)
      let info: any = null
      try { info = await deps.bridge.callTool('get_process', { pid }) } catch { /* engine offline: pid-only summary */ }
      label = processLabel(info, pid)
      summary = op === 'kill'
        ? 'End process ' + label + ' (PID ' + pid + ')'
        : 'Set priority of ' + label + ' (PID ' + pid + ') to ' + priority
    } else if (op === 'reveal') {
      if (body.pid !== undefined && body.pid !== null) {
        pid = validatePid(body.pid)
        let info: any = null
        try { info = await deps.bridge.callTool('get_process', { pid }) } catch { /* fall through */ }
        const p = typeof info?.path === 'string' ? info.path : undefined
        if (!p) throw new OpError('no-path', 'process path unavailable; pass path explicitly')
        path = validateRevealPath(p)
      } else {
        path = validateRevealPath(body.path)
      }
      summary = 'Show in Explorer: ' + path
    } else {
      summary = 'Open the Argus window'
    }
    return { ...deps.nonces.propose({ op, pid, priority, path, summary }), detail: { op, pid, priority, path, label } }
  }

  const confirm = async (nonce: string): Promise<{ ok: boolean; output: string; simulated?: boolean }> => {
    const entry = deps.nonces.confirm(nonce)
    const built = buildOperationCommand(entry.op, {
      pid: entry.pid, priority: entry.priority, path: entry.path,
      argusPath: deps.argusPath() ?? undefined,
    })
    return await executeOperation({ platform: deps.platform, mock: deps.mock }, built, entry.op)
  }

  return { propose, confirm }
}
