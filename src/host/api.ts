/** Loopback JSON API for the Pulse panel (prefix /pulse-plugin). */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { PulseBridge } from './pulse-bridge.ts'

export interface ApiDeps {
  bridge: PulseBridge
  getStatus: () => Promise<any>
  ops: { propose: (body: any) => Promise<any>; confirm: (nonce: string) => Promise<any> }
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) })
  res.end(body)
}

function readBody(req: IncomingMessage, limit = 64 * 1024): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > limit) { reject(Object.assign(new Error('request body too large'), { code: 'body-too-large' })); req.destroy(); return }
      chunks.push(c)
    })
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}) }
      catch { reject(Object.assign(new Error('invalid JSON body'), { code: 'bad-json' })) }
    })
    req.on('error', reject)
  })
}

const clampInt = (v: string | null, d: number, lo: number, hi: number) => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.trunc(n))) : d
}

export function createApiHandler(deps: ApiDeps) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const remote = req.socket.remoteAddress ?? ''
    if (!LOOPBACK.has(remote)) { sendJson(res, 403, { error: { code: 'forbidden', message: 'loopback only' } }); return }
    const url = new URL(req.url ?? '/', 'http://localhost')
    const route = url.pathname.replace(/^\/pulse-plugin/, '')
    const q = url.searchParams
    const method = (req.method ?? 'GET').toUpperCase()
    try {
      if (method === 'GET') {
        switch (route) {
          case '/api/status': return sendJson(res, 200, await deps.getStatus())
          case '/api/overview': return sendJson(res, 200, await deps.bridge.call('overview'))
          case '/api/processes': return sendJson(res, 200, await deps.bridge.call('processes', { sort: q.get('sort') ?? 'cpu', limit: clampInt(q.get('limit'), 40, 1, 500), nameContains: q.get('name') ?? '' }))
          case '/api/process': return sendJson(res, 200, await deps.bridge.call('process', { pid: clampInt(q.get('pid'), 0, 0, 4_194_304) }))
          case '/api/history': return sendJson(res, 200, await deps.bridge.call('history', { keys: (q.get('keys') ?? 'cpu').split(','), minutes: clampInt(q.get('minutes'), 60, 1, 1440), points: clampInt(q.get('points'), 90, 2, 200) }))
          case '/api/events': return sendJson(res, 200, await deps.bridge.call('events', { hours: clampInt(q.get('hours'), 24, 1, 24) }))
          case '/api/services': return sendJson(res, 200, await deps.bridge.call('services'))
          case '/api/startup': return sendJson(res, 200, await deps.bridge.call('startup'))
          default: return sendJson(res, 404, { error: { code: 'not-found', message: 'unknown route ' + route } })
        }
      }
      if (method === 'POST') {
        const body = await readBody(req)
        switch (route) {
          case '/api/operations/propose': return sendJson(res, 200, await deps.ops.propose(body))
          case '/api/operations/confirm': return sendJson(res, 200, await deps.ops.confirm(String(body.nonce ?? '')))
          default: return sendJson(res, 404, { error: { code: 'not-found', message: 'unknown route ' + route } })
        }
      }
      sendJson(res, 405, { error: { code: 'method-not-allowed', message: method } })
    } catch (err: any) {
      const code = err?.code ?? 'internal'
      sendJson(res, code === 'not-found' ? 404 : code === 'forbidden' ? 403 : 400, { error: { code, message: err instanceof Error ? err.message : String(err) } })
    }
  }
}
