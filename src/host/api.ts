/** Loopback JSON API for the panel, registered as one prefix route on the host
 * web server. Operations are two-step (propose -> confirm) with single-use
 * nonces; every request must come from loopback. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { OpError, type ArgusStatus } from './types.ts'
import type { PanelBridge } from './bridge.ts'
import type { Installer } from './install.ts'
import { validatePid } from './operations.ts'

export interface ApiDeps {
  platform: string
  mock: boolean
  getStatus: () => Promise<ArgusStatus>
  bridge: PanelBridge
  installer: Installer
  launch: (hidden: boolean) => Promise<void>
  install: (channel: 'portable' | 'installer') => Promise<string>
  ops: { propose: (body: any) => Promise<any>; confirm: (nonce: string) => Promise<any> }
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

function range(q: URLSearchParams, defaultHours: number): { from: number; to: number } {
  const to = Date.now()
  const hours = clampInt(q.get('hours'), defaultHours, 1, 24 * 30)
  return { from: to - hours * 3_600_000, to }
}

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
          case '/api/processes':
            return sendJson(res, 200, await deps.bridge.callTool('list_processes', {
              sort: q.get('sort') ?? 'cpu',
              limit: clampInt(q.get('limit'), 40, 1, 200),
              ...(q.get('name') ? { name: q.get('name') } : {}),
              byName: q.get('byName') === '1',
            }))
          case '/api/process':
            return sendJson(res, 200, await deps.bridge.callTool('get_process', { pid: validatePid(q.get('pid')) }))
          case '/api/history/metrics':
            return sendJson(res, 200, await deps.bridge.callTool('list_history_metrics', range(q, 24)))
          case '/api/history/events':
            return sendJson(res, 200, await deps.bridge.callTool('find_history_events', { ...range(q, 24), limit: clampInt(q.get('limit'), 20, 1, 100) }))
          case '/api/history/series': {
            const keys = (q.get('keys') ?? '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 8)
            if (keys.length === 0) throw new OpError('bad-keys', 'keys query parameter is required')
            const minutes = clampInt(q.get('minutes'), 60, 1, 24 * 30 * 60)
            const to = Date.now()
            return sendJson(res, 200, await deps.bridge.callTool('get_history_series', {
              keys, from: to - minutes * 60_000, to, points: clampInt(q.get('points'), 120, 2, 200),
            }))
          }
          case '/api/history/processes':
            return sendJson(res, 200, await deps.bridge.callTool('get_history_processes', {
              ...range(q, 24), sort: q.get('sort') ?? 'cpu', limit: clampInt(q.get('limit'), 20, 1, 100),
            }))
          case '/api/services':
            return sendJson(res, 200, await deps.bridge.callTool('list_services', {
              ...(q.get('state') ? { state: q.get('state') } : {}),
              ...(q.get('name') ? { name: q.get('name') } : {}),
              limit: clampInt(q.get('limit'), 100, 1, 500),
            }))
          case '/api/startup':
            return sendJson(res, 200, await deps.bridge.callTool('list_startup_items'))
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
            const channel = body.channel === 'installer' ? 'installer' : 'portable'
            const path = await deps.install(channel)
            return sendJson(res, 200, { ok: true, path })
          }
          case '/api/operations/propose':
            return sendJson(res, 200, await deps.ops.propose(body))
          case '/api/operations/confirm':
            return sendJson(res, 200, await deps.ops.confirm(String(body.nonce ?? '')))
          default:
            return sendJson(res, 404, { error: { code: 'not-found', message: 'unknown route ' + route } })
        }
      }

      sendJson(res, 405, { error: { code: 'method-not-allowed', message: method } })
    } catch (err) {
      const isOp = err instanceof OpError
      const state = (err as any)?.state
      const code = isOp ? (err as OpError).code : state ? 'engine-' + state : 'internal'
      sendJson(res, isOp ? 400 : 502, { error: { code, message: err instanceof Error ? err.message : String(err) } })
    }
  }
}
