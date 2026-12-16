/** Gated file operations over the pulse engine: propose -> single-use nonce -> confirm. */
import type { PulseBridge } from './pulse-bridge.ts'

export type FsOp = 'mkdir' | 'rename' | 'copy' | 'move' | 'trash' | 'delete' | 'open' | 'reveal' | 'terminal'
const FS_OPS: FsOp[] = ['mkdir', 'rename', 'copy', 'move', 'trash', 'delete', 'open', 'reveal', 'terminal']

export function validatePath(p: unknown): string {
  if (typeof p !== 'string' || p.length === 0 || p.length > 4096) throw Object.assign(new Error('invalid path'), { code: 'bad-path' })
  if (/[\u0000-\u001f]/.test(p)) throw Object.assign(new Error('path contains control characters'), { code: 'bad-path' })
  return p
}

export interface FsDeps { bridge: PulseBridge; nonces: { propose: (p: any) => any; confirm: (n: string) => any } }

export function createFsService(deps: FsDeps) {
  const propose = async (body: any) => {
    const op: FsOp = body?.op
    if (!FS_OPS.includes(op)) throw Object.assign(new Error('op must be ' + FS_OPS.join(', ')), { code: 'bad-op' })
    const params: Record<string, unknown> = { op }
    let summary = ''
    if (op === 'mkdir') { params.path = validatePath(body.path); summary = 'Create folder ' + params.path }
    else if (op === 'open') { params.path = validatePath(body.path); summary = 'Open with system default app: ' + params.path }
    else if (op === 'reveal') { params.path = validatePath(body.path); summary = 'Reveal in system file manager: ' + params.path }
    else if (op === 'terminal') { params.path = validatePath(body.path); summary = 'Open terminal at: ' + params.path }
    else if (op === 'rename' || op === 'move' || op === 'copy') {
      params.from = validatePath(body.from); params.to = validatePath(body.to)
      summary = (op === 'copy' ? 'Copy ' : op === 'move' ? 'Move ' : 'Rename ') + params.from + ' → ' + params.to
    } else {
      const paths = Array.isArray(body.paths) ? body.paths.map(validatePath) : []
      if (paths.length === 0 || paths.length > 200) throw Object.assign(new Error('paths must be 1..200 items'), { code: 'bad-path' })
      params.paths = paths
      summary = (op === 'trash' ? 'Move to trash: ' : 'PERMANENTLY delete: ') + paths.length + ' item(s): ' + paths.slice(0, 3).join(', ') + (paths.length > 3 ? ' …' : '')
    }
    return { ...deps.nonces.propose({ op, summary, fs: params }), detail: { op, params } }
  }
  const confirm = async (nonce: string) => {
    const entry = deps.nonces.confirm(nonce)
    return await deps.bridge.call('fs_op', entry.fs ?? entry.detail?.params ?? {}, 60_000)
  }
  return { propose, confirm }
}
