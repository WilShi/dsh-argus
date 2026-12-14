/** Loopback JSON API for the panel, registered as one prefix route on the host
 * web server. Maps panel query params to the REAL Argus MCP tool schemas
 * (sortBy/nameContains, ISO-8601 time arguments, documented limits).
 * Operations are two-step (propose -> confirm) with single-use nonces. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { OpError, type ArgusStatus } from './types.ts'
import type { PanelBridge } from './bridge.ts'
import type { Installer } from './install.ts'
import { validatePid } from './operations.ts'
import { readdir, stat, readFile } from 'node:fs/promises'
import { mimeFor } from '../client/preview.ts'
import { dirname, join } from 'node:path'

export interface ApiDeps {
  platform: string
  mock: boolean
  getStatus: () => Promise<ArgusStatus>
  bridge: PanelBridge
  installer: Installer
  launch: (hidden: boolean) => Promise<void>
  install: (channel: string) => Promise<string>
  ops: { propose: (body: any) => Promise<any>; confirm: (nonce: string) => Promise<any> }
  arke: { call: (cmd: string, params?: Record<string, unknown>) => Promise<any>; provision: () => Promise<string>; status: () => Promise<any>; launch: () => Promise<void> }
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  })
  res.end(body)
}

async function readBody(req: IncomingMessage, limit = 65_536): Promise<any> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req) {
    size += (c as Buffer).length
    if (size > limit) throw new OpError('body-too-large', 'request body too large')
    chunks.push(c as Buffer)
  }
  if (chunks.length === 0) return {}
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new OpError('bad-json', 'invalid JSON body') }
}

function clampInt(raw: string | null, fallback: number, min: number, max: number): number {
  const n = Number(raw)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(n)))
}

/** Argus history tools take ISO-8601 strings (or "now"), not epoch numbers. */
function isoRange(q: URLSearchParams, defaultHours: number): { from: string; to: string } {
  const to = Date.now()
  const hours = clampInt(q.get('hours'), defaultHours, 1, 24 * 30)
  return { from: new Date(to - hours * 3_600_000).toISOString(), to: new Date(to).toISOString() }
}

const PROCESS_SORTS = ['cpu', 'memory', 'disk', 'network', 'gpu']
const HISTORY_SORTS = ['cpu', 'cpuPeak', 'memory', 'disk', 'network', 'gpu']

export function createApiHandler(deps: ApiDeps): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    try {
      const remote = req.socket?.remoteAddress ?? ''
      if (!LOOPBACK.has(remote)) {
        sendJson(res, 403, { error: { code: 'forbidden', message: 'loopback only' } })
        return
      }
      const url = new URL(req.url ?? '/', 'http://localhost')
      const route = url.pathname.replace(/^\/argus-plugin/, '')
      const q = url.searchParams
      const method = req.method ?? 'GET'

      if (method === 'GET') {
        switch (route) {
          case '/api/status':
            return sendJson(res, 200, await deps.getStatus())
          case '/api/install/progress':
            return sendJson(res, 200, deps.installer.progress)
          case '/api/overview':
            return sendJson(res, 200, await deps.bridge.callTool('get_overview'))
          case '/api/processes': {
            const sortBy = q.get('sort') ?? 'cpu'
            if (!PROCESS_SORTS.includes(sortBy)) throw new OpError('bad-sort', 'sort must be one of ' + PROCESS_SORTS.join(', '))
            return sendJson(res, 200, await deps.bridge.callTool('list_processes', {
              sortBy,
              limit: clampInt(q.get('limit'), 40, 1, 100),
              ...(q.get('name') ? { nameContains: q.get('name') } : {}),
              byName: q.get('byName') === '1',
            }))
          }
          case '/api/process':
            return sendJson(res, 200, await deps.bridge.callTool('get_process', { pid: validatePid(q.get('pid')) }))
          case '/api/history/metrics':
            return sendJson(res, 200, await deps.bridge.callTool('list_history_metrics', isoRange(q, 24)))
          case '/api/history/events':
            return sendJson(res, 200, await deps.bridge.callTool('find_history_events', { ...isoRange(q, 24), limit: clampInt(q.get('limit'), 20, 1, 50) }))
          case '/api/history/series': {
            const keys = (q.get('keys') ?? '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 8)
            if (keys.length === 0) throw new OpError('bad-keys', 'keys query parameter is required')
            const minutes = clampInt(q.get('minutes'), 60, 1, 24 * 30 * 60)
            const to = Date.now()
            return sendJson(res, 200, await deps.bridge.callTool('get_history_series', {
              keys,
              from: new Date(to - minutes * 60_000).toISOString(),
              to: new Date(to).toISOString(),
              points: clampInt(q.get('points'), 120, 1, 200),
            }))
          }
          case '/api/history/processes': {
            const sortBy = q.get('sort') ?? 'cpu'
            if (!HISTORY_SORTS.includes(sortBy)) throw new OpError('bad-sort', 'sort must be one of ' + HISTORY_SORTS.join(', '))
            return sendJson(res, 200, await deps.bridge.callTool('get_history_processes', {
              ...isoRange(q, 24), sortBy, limit: clampInt(q.get('limit'), 20, 1, 100),
            }))
          }
          case '/api/history/moment':
            return sendJson(res, 200, await deps.bridge.callTool('get_history_moment', {
              at: q.get('at') ?? new Date().toISOString(),
              limit: clampInt(q.get('limit'), 15, 1, 100),
            }))
          case '/api/services': {
            const state = q.get('state')
            if (state && !['running', 'stopped', 'all'].includes(state)) throw new OpError('bad-state', 'state must be running, stopped, or all')
            return sendJson(res, 200, await deps.bridge.callTool('list_services', {
              ...(state ? { state } : {}),
              ...(q.get('name') ? { nameContains: q.get('name') } : {}),
              limit: clampInt(q.get('limit'), 100, 1, 300),
            }))
          }
          case '/api/startup':
            return sendJson(res, 200, await deps.bridge.callTool('list_startup_items'))
          case '/api/fs/list': {
            const p = q.get('path') ?? ''
            if (!p.trim()) throw new OpError('bad-request', 'path must be non-empty')
            let dirents
            try { dirents = await readdir(p, { withFileTypes: true }) }
            catch (e: any) { throw new OpError(e?.code === 'ENOENT' ? 'not-found' : 'access-denied', 'cannot list ' + p + ': ' + (e?.code ?? 'error')) }
            const entries: any[] = []
            for (const e of dirents.slice(0, 2000)) {
              let size: number | null = null
              let mtime: number | null = null
              try { const st = await stat(join(p, e.name)); size = st.size; mtime = st.mtimeMs } catch { /* unreadable child */ }
              entries.push({ name: e.name, is_dir: e.isDirectory(), size, mtime })
            }
            entries.sort((a, b) => (a.is_dir === b.is_dir) ? a.name.localeCompare(b.name) : (a.is_dir ? -1 : 1))
            return sendJson(res, 200, { path: p, parent: dirname(p), entries, truncated: dirents.length > 2000 })
          }
          case '/api/fs/preview': {
            const p = q.get('path') ?? ''
            if (!p.trim()) throw new OpError('bad-request', 'path must be non-empty')
            let st
            try { st = await stat(p) } catch (e: any) { throw new OpError(e?.code === 'ENOENT' ? 'not-found' : 'access-denied', 'cannot stat ' + p) }
            if (st.isDirectory()) throw new OpError('bad-request', 'path is a directory')
            if (st.size > 512 * 1024) return sendJson(res, 200, { tooLarge: true, size: st.size })
            const buf = await readFile(p)
            if (buf.includes(0)) return sendJson(res, 200, { binary: true, size: st.size })
            return sendJson(res, 200, { text: buf.toString('utf8'), size: st.size })
          }
          case '/api/fs/raw': {
            const p = q.get('path') ?? ''
            if (!p.trim()) throw new OpError('bad-request', 'path must be non-empty')
            let st
            try { st = await stat(p) } catch (e: any) { throw new OpError(e?.code === 'ENOENT' ? 'not-found' : 'access-denied', 'cannot stat ' + p) }
            if (st.isDirectory()) throw new OpError('bad-request', 'path is a directory')
            if (st.size > 20 * 1024 * 1024) return sendJson(res, 200, { tooLarge: true, size: st.size })
            const buf = await readFile(p)
            return sendJson(res, 200, { mime: mimeFor(p), base64: buf.toString('base64'), size: st.size })
          }
          case '/api/arke/status':
            return sendJson(res, 200, await deps.arke.status())
          case '/api/arke/state':
            return sendJson(res, 200, await deps.arke.call('state', q.get('selection') === '0' ? { selection: false } : {}))
          case '/api/arke/commands':
            return sendJson(res, 200, await deps.arke.call('commands'))
          case '/api/arke/search': {
            const query = q.get('q') ?? ''
            if (!query.trim()) throw new OpError('bad-request', 'q must be non-empty')
            return sendJson(res, 200, await deps.arke.call('search', { query, limit: clampInt(q.get('limit'), 50, 1, 1000), scope: 'computer' }))
          }
          default:
            return sendJson(res, 404, { error: { code: 'not-found', message: 'unknown route ' + route } })
        }
      }

      if (method === 'POST') {
        const body = await readBody(req)
        switch (route) {
          case '/api/launch':
            await deps.launch(body.hidden !== false)
            return sendJson(res, 200, { ok: true })
          case '/api/install': {
            const channel = ['auto', 'bundled', 'portable', 'installer'].includes(body.channel) ? body.channel : 'auto'
            const path = await deps.install(channel)
            return sendJson(res, 200, { ok: true, path })
          }
          case '/api/operations/propose':
            return sendJson(res, 200, await deps.ops.propose(body))
          case '/api/operations/confirm':
            return sendJson(res, 200, await deps.ops.confirm(String(body.nonce ?? '')))
          case '/api/arke/open': {
            const path = String(body.path ?? '')
            if (!path.trim()) throw new OpError('bad-request', 'path must be non-empty')
            return sendJson(res, 200, await deps.arke.call('open', { path, ...(body.new_tab ? { new_tab: true } : {}), ...(Array.isArray(body.select) ? { select: body.select } : {}) }))
          }
          case '/api/arke/run': {
            const id = String(body.id ?? '')
            if (!id.trim()) throw new OpError('bad-request', 'id must be non-empty')
            return sendJson(res, 200, await deps.arke.call('run', { id }))
          }
          case '/api/arke/provision':
            return sendJson(res, 200, { ok: true, path: await deps.arke.provision() })
          case '/api/arke/launch':
            await deps.arke.launch()
            return sendJson(res, 200, { ok: true })
          default:
            return sendJson(res, 404, { error: { code: 'not-found', message: 'unknown route ' + route } })
        }
      }

      sendJson(res, 405, { error: { code: 'method-not-allowed', message: method } })
    } catch (err) {
      const isOp = err instanceof OpError || (err as any)?.name === 'ArkeError'
      const state = (err as any)?.state
      const code = isOp ? (err as any).code : state ? 'engine-' + state : 'internal'
      sendJson(res, isOp ? (code === 'not-found' ? 404 : 400) : 502, { error: { code, message: err instanceof Error ? err.message : String(err) } })
    }
  }
}
