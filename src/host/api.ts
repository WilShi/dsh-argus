/** Loopback JSON API for the Pulse panel (prefix /pulse-plugin). */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { PulseBridge } from './pulse-bridge.ts'
import { fsList, fsPreview, fsRaw } from './fs-read.ts'
import { zipList, zipEntry } from './zip-read.ts'
import { officePreview } from './office-read.ts'
import { tarList, tarEntry } from './tar-read.ts'

export interface ApiDeps {
  bridge: PulseBridge
  getStatus: () => Promise<any>
  ops: { propose: (body: any) => Promise<any>; confirm: (nonce: string) => Promise<any> }
  fs: { propose: (body: any) => Promise<any>; confirm: (nonce: string) => Promise<any> }
  sys: { propose: (body: any) => Promise<any>; confirm: (nonce: string) => Promise<any> }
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
          case '/api/fs/home': {
            const os = await import('node:os')
            const path = await import('node:path')
            const h = os.homedir()
            return sendJson(res, 200, { home: h, root: process.platform === 'win32' ? h.slice(0, 3) : '/', desktop: path.join(h, 'Desktop'), documents: path.join(h, 'Documents'), downloads: path.join(h, 'Downloads') })
          }
          case '/api/fs/list': return sendJson(res, 200, await deps.bridge.call('fs_list', { path: q.get('path') ?? '' }))
          case '/api/fs/search': return sendJson(res, 200, await deps.bridge.call('fs_search', { query: q.get('query') ?? '', root: q.get('root') ?? undefined, limit: clampInt(q.get('limit'), 100, 1, 500) }))
          case '/api/fs/info': return sendJson(res, 200, await deps.bridge.call('fs_info', { path: q.get('path') ?? '' }))
          case '/api/fs/preview': return sendJson(res, 200, await fsPreview(q.get('path') ?? ''))
          case '/api/fs/raw': return sendJson(res, 200, await fsRaw(q.get('path') ?? ''))
          case '/api/fs/stream': {
            const path = q.get('path') ?? ''
            const { createReadStream, statSync } = await import('node:fs')
            const { mimeFor } = await import('./fs-read.ts')
            let st
            try { st = statSync(path) } catch { return sendJson(res, 404, { error: { code: 'not-found', message: 'no such file' } }) }
            if (!st.isFile()) return sendJson(res, 400, { error: { code: 'bad-path', message: 'not a file' } })
            const range = req.headers.range
            const mime = mimeFor(path)
            if (range) {
              const m = /bytes=(\d*)-(\d*)/.exec(range)
              const start = m && m[1] ? parseInt(m[1], 10) : 0
              const end = m && m[2] ? parseInt(m[2], 10) : st.size - 1
              if (start >= st.size || end >= st.size || start > end) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); res.end(); return }
              res.writeHead(206, { 'Content-Type': mime, 'Content-Range': 'bytes ' + start + '-' + end + '/' + st.size, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Cache-Control': 'no-store' })
              createReadStream(path, { start, end }).pipe(res)
            } else {
              res.writeHead(200, { 'Content-Type': mime, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' })
              createReadStream(path).pipe(res)
            }
            return
          }
          case '/api/fs/zip': return sendJson(res, 200, zipList(q.get('path') ?? ''))
          case '/api/fs/zipentry': return sendJson(res, 200, zipEntry(q.get('path') ?? '', q.get('entry') ?? ''))
          case '/api/sys/memory': return sendJson(res, 200, await deps.bridge.call('memory_detail'))
          case '/api/sys/gpus': return sendJson(res, 200, await deps.bridge.call('gpus'))
          case '/api/sys/battery': return sendJson(res, 200, await deps.bridge.call('battery'))
          case '/api/sys/drives': return sendJson(res, 200, await deps.bridge.call('drives'))
          case '/api/sys/disk': return sendJson(res, 200, await deps.bridge.call('disk_detail', { path: q.get('path') ?? '/' }))
          case '/api/process/extra': return sendJson(res, 200, await deps.bridge.call('process_extra', { pid: clampInt(q.get('pid'), 0, 0, 4_194_304) }))
          case '/api/fs/diff': return sendJson(res, 200, await deps.bridge.call('dir_diff', { a: q.get('a') ?? '', b: q.get('b') ?? '' }))
          case '/api/fs/grep': return sendJson(res, 200, await deps.bridge.call('fs_grep', { root: q.get('root') ?? '', query: q.get('query') ?? '', limit: clampInt(q.get('limit'), 100, 1, 300) }))
          case '/api/fs/hash': return sendJson(res, 200, await deps.bridge.call('fs_hash', { path: q.get('path') ?? '', algo: q.get('algo') ?? 'sha256' }))
          case '/api/fs/search2': return sendJson(res, 200, await deps.bridge.call('fs_search2', { root: q.get('root') ?? '', query: q.get('query') ?? '', kind: q.get('kind') ?? undefined, minSize: q.get('minSize') ? Number(q.get('minSize')) : undefined, maxSize: q.get('maxSize') ? Number(q.get('maxSize')) : undefined, sinceDays: q.get('sinceDays') ? Number(q.get('sinceDays')) : undefined, regex: q.get('regex') === '1', limit: clampInt(q.get('limit'), 200, 1, 500) }))
          case '/api/fs/office': return sendJson(res, 200, await officePreview(q.get('path') ?? ''))
          case '/api/fs/tar': return sendJson(res, 200, tarList(q.get('path') ?? ''))
          case '/api/fs/tarentry': return sendJson(res, 200, tarEntry(q.get('path') ?? '', q.get('entry') ?? ''))
          default: return sendJson(res, 404, { error: { code: 'not-found', message: 'unknown route ' + route } })
        }
      }
      if (method === 'POST') {
        const body = await readBody(req)
        switch (route) {
          case '/api/operations/propose': return sendJson(res, 200, await deps.ops.propose(body))
          case '/api/operations/confirm': return sendJson(res, 200, await deps.ops.confirm(String(body.nonce ?? '')))
          case '/api/fs/propose': return sendJson(res, 200, await deps.fs.propose(body))
          case '/api/fs/confirm': return sendJson(res, 200, await deps.fs.confirm(String(body.nonce ?? '')))
          case '/api/sys/propose': return sendJson(res, 200, await deps.sys.propose(body))
          case '/api/sys/confirm': return sendJson(res, 200, await deps.sys.confirm(String(body.nonce ?? '')))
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
