/** Gated service/startup control over the pulse engine. */
import type { PulseBridge } from './pulse-bridge.ts'

export interface SysDeps { bridge: PulseBridge; nonces: { propose: (p: any) => any; confirm: (n: string) => any } }

export function createSysService(deps: SysDeps) {
  const propose = async (body: any) => {
    const kind = body?.kind === 'startup' ? 'startup' : 'service'
    const op = String(body?.op ?? '')
    const allowed = kind === 'service' ? ['start', 'stop', 'set_start_type', 'delete'] : ['enable', 'disable', 'delete']
    if (!allowed.includes(op)) throw Object.assign(new Error('op not allowed'), { code: 'bad-op' })
    const name = String(body?.name ?? '')
    if (!name || name.length > 260 || /[\u0000-\u001f"]/.test(name)) throw Object.assign(new Error('bad name'), { code: 'bad-name' })
    const params: Record<string, unknown> = kind === 'service' ? { op, name, startType: body.startType } : { op, name, location: String(body?.location ?? '') }
    const summary = (kind === 'service' ? 'Service ' : 'Startup ') + op + ': ' + name
    return { ...deps.nonces.propose({ op: kind + ':' + op, summary, sys: params }), detail: { kind, op, name } }
  }
  const confirm = async (nonce: string) => {
    const entry = deps.nonces.confirm(nonce)
    const method = String(entry.op).startsWith('startup:') ? 'startup_op' : 'service_op'
    return await deps.bridge.call(method, entry.sys ?? {}, 30_000)
  }
  return { propose, confirm }
}
