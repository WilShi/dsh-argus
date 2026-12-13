import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import * as argus from '../src/host/index.ts'

class ToolsStub extends Service {
  defs: any[] = []
  constructor(ctx: Context) { super(ctx, 'tools') }
  register(def: any) {
    this.defs.push(def)
    return () => { const i = this.defs.indexOf(def); if (i >= 0) this.defs.splice(i, 1) }
  }
}
class McpStub extends Service {
  registrations: any[] = []
  constructor(ctx: Context) { super(ctx, 'mcpManager') }
  register(name: string, entry: any) {
    const rec = { name, entry }
    this.registrations.push(rec)
    return () => { const i = this.registrations.indexOf(rec); if (i >= 0) this.registrations.splice(i, 1) }
  }
}
class WebStub extends Service {
  routes: any[] = []
  constructor(ctx: Context) { super(ctx, 'webServer') }
  register(route: any) {
    this.routes.push(route)
    return () => { const i = this.routes.indexOf(route); if (i >= 0) this.routes.splice(i, 1) }
  }
}

function fakeReq(method: string, url: string, body?: unknown, remote = '127.0.0.1'): any {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
  return {
    method, url, socket: { remoteAddress: remote },
    async *[Symbol.asyncIterator]() { for (const c of chunks) yield c },
  }
}
function fakeRes(): any {
  return {
    status: 0, headers: {} as any, body: '',
    writeHead(s: number, h: any) { this.status = s; this.headers = h },
    end(b: string) { this.body = b },
  }
}

async function boot(config: any) {
  const ctx = new Context()
  ctx.plugin(ToolsStub)
  ctx.plugin(McpStub)
  ctx.plugin(WebStub)
  // cordis 4: ctx.plugin returns a Fiber; awaiting it settles once loading finished.
  await ctx.plugin(argus as any, config)
  return ctx
}

async function shutdown(ctx: Context): Promise<void> {
  await (ctx as any).fiber.dispose()
}

test('mock mode: tools, route, status, data and gated operations end-to-end', async () => {
  const ctx = await boot({ mock: true })
  const tools = (ctx as any).tools as ToolsStub
  const web = (ctx as any).webServer as WebStub
  const mcp = (ctx as any).mcpManager as McpStub
  const names = tools.defs.map(d => d.name)
  for (const n of ['argus_operate', 'argus_setup', 'argus_status']) assert.ok(names.includes(n), n)
  assert.equal(names.filter(n => n.startsWith('mcp__argus__')).length, 10, 'proxy tools in mock mode')
  assert.equal(web.routes.length, 1)
  assert.equal(web.routes[0].path, '/argus-plugin')
  assert.equal(mcp.registrations.length, 0) // mock mode never registers the real server

  const handler = web.routes[0].handler
  const call = async (method: string, url: string, body?: unknown, remote?: string) => {
    const res = fakeRes()
    await handler(fakeReq(method, url, body, remote), res)
    return { status: res.status, value: JSON.parse(res.body || '{}') }
  }

  const status = await call('GET', '/argus-plugin/api/status')
  assert.equal(status.status, 200)
  assert.equal(status.value.mock, true)
  assert.equal(status.value.engine.state, 'ok')
  assert.equal(status.value.operationsAvailable, true)
  assert.ok(status.value.installed.path.endsWith('argus.exe'))

  const ov = await call('GET', '/argus-plugin/api/overview')
  assert.equal(ov.status, 200)
  assert.equal(typeof ov.value.cpu.usagePercent, 'number')

  const procs = await call('GET', '/argus-plugin/api/processes?sort=memory&limit=3')
  assert.equal(procs.value.processes.length, 3)

  const proposed = await call('POST', '/argus-plugin/api/operations/propose', { op: 'kill', pid: 2412 })
  assert.equal(proposed.status, 200)
  assert.ok(proposed.value.nonce)
  assert.ok(proposed.value.summary.includes('chrome.exe'))

  const confirmed = await call('POST', '/argus-plugin/api/operations/confirm', { nonce: proposed.value.nonce })
  assert.equal(confirmed.status, 200)
  assert.equal(confirmed.value.ok, true)
  assert.equal(confirmed.value.simulated, true)

  const reused = await call('POST', '/argus-plugin/api/operations/confirm', { nonce: proposed.value.nonce })
  assert.equal(reused.status, 400)

  const badOp = await call('POST', '/argus-plugin/api/operations/propose', { op: 'format-disk' })
  assert.equal(badOp.status, 400)

  const foreign = await call('GET', '/argus-plugin/api/status', undefined, '10.0.0.5')
  assert.equal(foreign.status, 403)

  // agent tool executes through the same service
  const statusTool = tools.defs.find(d => d.name === 'argus_status')
  const toolStatus = await statusTool.execute({}, { signal: AbortSignal.timeout(10000) })
  assert.equal((toolStatus as any).engine.state, 'ok')

  await shutdown(ctx)
})


test('built-in proxy tools give the agent official argus tools when no manager exists (0.2.0/0.2.1 path)', async () => {
  const ctx = new Context()
  ctx.plugin(ToolsStub)
  ctx.plugin(WebStub)
  await ctx.plugin(argus as any, { mock: true })
  const tools = (ctx as any).tools as ToolsStub
  const mcpTools = tools.defs.filter(d => d.name.startsWith('mcp__argus__'))
  assert.equal(mcpTools.length, 10, 'ten official tool names via proxy')
  const overview = mcpTools.find(d => d.name === 'mcp__argus__get_overview')
  const value: any = await overview.execute({}, { signal: AbortSignal.timeout(15000) })
  assert.equal(typeof value.cpu?.usagePercent, 'number', 'proxy execute returns engine data')
  const status: any = await tools.defs.find(d => d.name === 'argus_status').execute({}, { signal: AbortSignal.timeout(15000) })
  assert.equal(status.mcp.via, 'proxy')
  assert.equal(status.mcp.registered, true)
  await shutdown(ctx)
  assert.equal(tools.defs.filter(d => d.name.startsWith('mcp__argus__')).length, 0, 'proxy tools unregistered on disposal')
})



test('fs list/preview API serves real directory data (read-only)', async () => {
  const ctx = await boot({ mock: true })
  const web = (ctx as any).webServer as WebStub
  const handler = web.routes[0].handler
  const dir = mkdtempSync(join(tmpdir(), 'argus-fs-'))
  writeFileSync(join(dir, 'a.txt'), 'hello argus')
  mkdirSync(join(dir, 'sub'))
  const call = async (url: string) => {
    const res = fakeRes()
    await handler(fakeReq('GET', url), res)
    return { status: res.status, value: JSON.parse(res.body || '{}') }
  }
  const list = await call('/argus-plugin/api/fs/list?path=' + encodeURIComponent(dir))
  assert.equal(list.status, 200)
  assert.equal(list.value.entries.length, 2)
  assert.equal(list.value.entries[0].is_dir, true, 'dirs first')
  const prev = await call('/argus-plugin/api/fs/preview?path=' + encodeURIComponent(join(dir, 'a.txt')))
  assert.equal(prev.value.text, 'hello argus')
  const missing = await call('/argus-plugin/api/fs/list?path=' + encodeURIComponent(join(dir, 'nope')))
  assert.equal(missing.status, 404)
  await shutdown(ctx)
})

test('Arke tools and API work in mock mode', async () => {
  const ctx = await boot({ mock: true })
  const tools = (ctx as any).tools as ToolsStub
  const names = tools.defs.map(d => d.name)
  for (const n of ['arke_status', 'arke_state', 'arke_search', 'arke_open', 'arke_commands', 'arke_run', 'arke_provision']) {
    assert.ok(names.includes(n), n)
  }
  const web = (ctx as any).webServer as WebStub
  const handler = web.routes[0].handler
  const call = async (method: string, url: string, body?: unknown) => {
    const res = fakeRes()
    await handler(fakeReq(method, url, body), res)
    return { status: res.status, value: JSON.parse(res.body || '{}') }
  }
  const search = await call('GET', '/argus-plugin/api/arke/search?q=report')
  assert.equal(search.status, 200)
  assert.ok(Array.isArray(search.value.hits) && search.value.hits.length > 0)
  const open = await call('POST', '/argus-plugin/api/arke/open', { path: 'D:\\Work' })
  assert.equal(open.status, 200)
  assert.equal(open.value.ok, true)
  const bad = await call('GET', '/argus-plugin/api/arke/search?q=')
  assert.equal(bad.status, 400)
  const status = await call('GET', '/argus-plugin/api/arke/status')
  assert.ok(status.value.installed)
  const st = await call('GET', '/argus-plugin/api/status')
  assert.equal(typeof st.value.hostVersion, 'string')
  assert.ok(st.value.hostVersion.length > 0, 'hostVersion injected')
  await shutdown(ctx)
})

test('non-Windows without mock: unsupported engine, no MCP registration, tools still present', async () => {
  const ctx = await boot({})
  const web = (ctx as any).webServer as WebStub
  const mcp = (ctx as any).mcpManager as McpStub
  const handler = web.routes[0].handler
  const res = fakeRes()
  await handler(fakeReq('GET', '/argus-plugin/api/status'), res)
  const status = JSON.parse(res.body)
  if (process.platform !== 'win32') {
    assert.equal(status.engine.state, 'unsupported')
    assert.equal(mcp.registrations.length, 0)
    assert.equal(status.mcp.reason, 'windows-only')
  }
  await shutdown(ctx)
})
