/** Windows real-engine E2E: installs the official Argus portable release
 * (SHA256-verified), pre-seeds the AI-access setting, launches Argus into the
 * tray, and verifies the FULL plugin path against the real engine:
 * PanelBridge readings + cordis plugin status/MCP registration/API.
 * Run: node --import tsx test/e2e-windows.ts  (Windows only; CI workflow). */
import { spawn } from 'node:child_process'
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { Context, Service } from '@deepseek-ai/cordis'
import { Installer } from '../src/host/install.ts'
import { PanelBridge } from '../src/host/bridge.ts'
import { argusVersion } from '../src/host/detect.ts'
import * as argus from '../src/host/index.ts'

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

async function dumpDiagnostics(): Promise<void> {
  const cfgDir = join(process.env.APPDATA ?? '', 'dev.argus.taskmanager')
  const logDir = join(process.env.LOCALAPPDATA ?? '', 'dev.argus.taskmanager', 'logs')
  try { console.log('settings.json:', await readFile(join(cfgDir, 'settings.json'), 'utf8')) } catch { console.log('settings.json: absent') }
  try {
    const files = await readdir(logDir)
    for (const f of files.slice(-3)) {
      const text = await readFile(join(logDir, f), 'utf8')
      console.log('=== log ' + f + ' (tail) ===')
      console.log(text.split('\n').slice(-50).join('\n'))
    }
  } catch { console.log('no argus logs found at ' + logDir) }
}

async function fail(msg: string): Promise<never> {
  console.error('E2E FAIL: ' + msg)
  await dumpDiagnostics()
  process.exit(1)
}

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

async function main(): Promise<void> {
  if (process.platform !== 'win32') { console.log('E2E skipped: Windows only'); return }

  console.log('step 1: provision engine via default auto channel (bundled x64 / official download)')
  const installer = new Installer({ platform: 'win32', mock: false, env: process.env as any })
  const exe = await installer.run('auto')
  console.log('engine source:', installer.lastSource)
  if (!exe || !existsSync(exe)) await fail('installer returned no exe: ' + exe)
  const version = await argusVersion(exe)
  console.log('installed:', exe, 'version:', version)
  assert.ok(version, 'version probe failed')

  console.log('step 2: pre-seed AI access setting (serde default allows partial JSON)')
  const cfgDir = join(process.env.APPDATA ?? '', 'dev.argus.taskmanager')
  await mkdir(cfgDir, { recursive: true })
  await writeFile(join(cfgDir, 'settings.json'), JSON.stringify({ aiAccess: true }, null, 2))

  console.log('step 3: launch Argus into tray (--hidden)')
  const app = spawn(exe, ['--hidden'], { detached: true, stdio: 'ignore', windowsHide: true })
  app.unref()
  await sleep(12_000)

  console.log('step 4: PanelBridge against the REAL engine')
  const bridge = new PanelBridge(exe, ['--mcp'], { callTimeoutMs: 65_000 })
  let probe: any = null
  for (let i = 0; i < 8; i++) {
    probe = await bridge.probe()
    console.log('probe ' + (i + 1) + ':', JSON.stringify(probe))
    if (probe.state === 'ok') break
    if (probe.state === 'not-running') await sleep(5000)
    else if (probe.state === 'warming-up' || probe.state === 'busy') await sleep(4000)
    else break
  }
  if (!probe || probe.state !== 'ok') await fail('engine not ok: ' + JSON.stringify(probe))

  const ov = await bridge.callTool('get_overview')
  assert.equal(typeof ov.cpu?.usagePercent, 'number', 'overview cpu.usagePercent')
  assert.ok(ov.sampledAt, 'overview sampledAt')
  assert.equal(typeof ov.processes?.count, 'number', 'overview processes.count')
  assert.ok(Array.isArray(ov.networkAdapters), 'overview networkAdapters')
  console.log('real overview: cpu', ov.cpu.usagePercent + '%', 'mem', ov.memory?.usedPercent + '%', 'processes', ov.processes?.count)

  const ps = await bridge.callTool('list_processes', { sortBy: 'cpu', limit: 5 })
  assert.ok(Array.isArray(ps.processes) && ps.processes.length > 0, 'process rows')
  assert.ok(ps.processes[0].pid > 0, 'pid')
  const detail = await bridge.callTool('get_process', { pid: ps.processes[0].pid })
  console.log('real top process:', detail.name, 'pid', detail.pid, 'path', detail.path)

  const hist = await bridge.callTool('list_history_metrics', { from: new Date(Date.now() - 3_600_000).toISOString(), to: 'now' })
  const metrics: any[] = hist?.metrics ?? []
  console.log('history metrics keys:', metrics.map(m => m.key).join(', ') || '(empty — fresh install)')
  if (metrics.length > 0) {
    const key = metrics[0].key
    const ser = await bridge.callTool('get_history_series', { keys: [key], points: 30, from: new Date(Date.now() - 3_600_000).toISOString(), to: 'now' })
    assert.ok(ser.series?.[key], 'series column for ' + key)
    assert.ok(Array.isArray(ser.at), 'series timestamps')
    console.log('real history series ok:', key, 'buckets', ser.at.length)
  }

  // Test-only: Arke treats a missing settings file as first run and holds
  // opens on the welcome page until Get started; seed an empty settings file
  // so the integration open->state path is exercised (real users keep onboarding).
  const arkeCfgDir = join(process.env.APPDATA ?? '', 'Arke')
  const arkeCfg = join(arkeCfgDir, 'settings.json')
  if (!existsSync(arkeCfg)) {
    mkdirSync(arkeCfgDir, { recursive: true })
    writeFileSync(arkeCfg, '{}')
    console.log('seeded empty Arke settings (test-only, skips welcome hold)')
  }
  console.log('step 5: full cordis plugin against the real engine')
  const ctx = new Context()
  ctx.plugin(ToolsStub)
  ctx.plugin(McpStub)
  ctx.plugin(WebStub)
  await ctx.plugin(argus as any, { mock: false, argusPath: exe, autoLaunch: false })
  const tools = (ctx as any).tools as ToolsStub
  const mcp = (ctx as any).mcpManager as McpStub
  const web = (ctx as any).webServer as WebStub
  // Service watchers may settle a tick after the plugin fiber loads.
  for (let i = 0; i < 20 && (mcp.registrations.length === 0 || web.routes.length === 0); i++) await sleep(250)
  const toolNames = tools.defs.map(d => d.name)
  for (const n of ['argus_operate', 'argus_setup', 'argus_status', 'arke_status', 'arke_state', 'arke_search', 'arke_open', 'arke_commands', 'arke_run', 'arke_provision']) {
    assert.ok(toolNames.includes(n), n)
  }
  assert.equal(mcp.registrations.length, 1, 'real MCP registration')
  assert.equal(mcp.registrations[0].entry.command, exe)
  const statusTool = tools.defs.find(d => d.name === 'argus_status')
  const status: any = await statusTool.execute({}, { signal: AbortSignal.timeout(30_000) })
  assert.equal(status.engine.state, 'ok', 'plugin status engine ok')
  assert.equal(status.installed.path, exe)
  assert.equal(status.mcp.registered, true)
  const handler = web.routes[0].handler
  const res: any = {
    status: 0, body: '',
    writeHead(s: number) { this.status = s },
    end(b: string) { this.body = b },
  }
  await handler({ method: 'GET', url: '/argus-plugin/api/overview', socket: { remoteAddress: '127.0.0.1' } }, res)
  assert.equal(res.status, 200)
  const apiOv = JSON.parse(res.body)
  assert.equal(typeof apiOv.cpu?.usagePercent, 'number', 'API overview real data')
  console.log('plugin API served real engine data: cpu', apiOv.cpu.usagePercent + '%')
  await (ctx as any).fiber.dispose()
  bridge.stop()


  console.log('step 5.5: real operations against a harmless sacrificial process')
  const callApi = async (method: string, path: string, body?: unknown): Promise<any> => {
    const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
    const req: any = {
      method, url: '/argus-plugin' + path, socket: { remoteAddress: '127.0.0.1' },
      async *[Symbol.asyncIterator]() { for (const c of chunks) yield c },
    }
    const r: any = { status: 0, body: '', writeHead(s: number) { this.status = s }, end(b: string) { this.body = b } }
    await handler(req, r)
    return { status: r.status, value: JSON.parse(r.body || '{}') }
  }
  const victim = spawn('ping', ['-n', '120', '127.0.0.1'], { stdio: 'ignore', windowsHide: true })
  await sleep(1500)
  const vpid = victim.pid
  assert.ok(vpid, 'victim pid')
  try {
    const prop1 = await callApi('POST', '/api/operations/propose', { op: 'priority', pid: vpid, priority: 'BelowNormal' })
    assert.equal(prop1.status, 200, 'priority propose')
    assert.ok(prop1.value.summary.includes(String(vpid)), 'summary names pid')
    const conf1 = await callApi('POST', '/api/operations/confirm', { nonce: prop1.value.nonce })
    assert.equal(conf1.status, 200, 'priority confirm: ' + JSON.stringify(conf1.value))
    assert.equal(conf1.value.ok, true)
    const priCheck = await new Promise<string>(resolve => {
      const c = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-Process -Id ' + vpid + ').PriorityClass'], { windowsHide: true })
      let o = ''
      c.stdout.on('data', d => { o += String(d) })
      c.on('exit', () => resolve(o.trim()))
    })
    assert.equal(priCheck, 'BelowNormal', 'priority actually changed: ' + priCheck)
    console.log('real priority change verified:', priCheck)
    const prop2 = await callApi('POST', '/api/operations/propose', { op: 'kill', pid: vpid })
    assert.equal(prop2.status, 200, 'kill propose')
    const conf2 = await callApi('POST', '/api/operations/confirm', { nonce: prop2.value.nonce })
    assert.equal(conf2.status, 200, 'kill confirm: ' + JSON.stringify(conf2.value))
    await sleep(1200)
    assert.notEqual(victim.exitCode, null, 'victim process was ended')
    console.log('real process kill verified (exit ' + victim.exitCode + ')')
  } finally {
    try { victim.kill() } catch { /* already gone */ }
  }


  console.log('step 5.7: Arke integration API against the real engine')
  const { ArkeProvisioner, findArke, arkeCall } = await import('../src/host/arke.ts')
  const arkeProv = new ArkeProvisioner({ platform: 'win32', mock: false, env: process.env as any })
  const arkeExe = findArke('win32', process.env as any) ?? await arkeProv.run()
  console.log('arke exe:', arkeExe, 'source:', arkeProv.lastSource)
  await sleep(5000)
  const arkeStatus = await callApi('GET', '/api/arke/status')
  console.log('plugin arke source:', arkeStatus.value.source)
  assert.equal(arkeStatus.value.source, 'bundled', 'Arke placed from vendored binary at activation')
  const cmds = await arkeCall(arkeExe, { cmd: 'commands' })
  assert.ok(Array.isArray(cmds.commands) && cmds.commands.length > 0, 'arke commands list')
  assert.ok(!cmds.commands.some((c: any) => ['delete', 'paste', 'new_folder', 'undo'].includes(c.id)), 'file-changing commands excluded')
  const launched = await callApi('POST', '/api/arke/launch', {})
  assert.equal(launched.value.ok, true, 'arke background launch accepted')
  await sleep(4000)
  const opened = await arkeCall(arkeExe, { cmd: 'open', path: 'C:\\Windows' })
  assert.equal(opened.ok, true, 'arke open accepted')
  let arState: any = null
  let folders: any[] = []
  for (let i = 0; i < 15; i++) {
    await sleep(3000)
    arState = await arkeCall(arkeExe, { cmd: 'state', selection: false })
    folders = (arState.windows ?? []).flatMap((w: any) => (w.tabs ?? []).flatMap((tb: any) => (tb.panes ?? []).map((p: any) => p.location)))
    if (folders.some((l: any) => l.kind === 'folder' && String(l.path).toLowerCase().includes('windows'))) break
  }
  console.log('arke state locations:', JSON.stringify(folders))
  assert.ok(folders.some((l: any) => l.kind === 'folder' && String(l.path).toLowerCase().includes('windows')), 'arke state shows opened folder')
  try {
    const hits = await arkeCall(arkeExe, { cmd: 'search', query: 'windows', limit: 5, scope: 'computer' })
    console.log('arke search hits:', (hits.hits ?? []).length)
  } catch (e: any) {
    console.log('arke search unavailable (index building):', e.code)
  }

  console.log('step 5.8: in-DSH read-only file browse API')
  const fsList = await callApi('GET', '/api/fs/list?path=' + encodeURIComponent('C:\\Windows'))
  assert.ok(Array.isArray(fsList.value.entries) && fsList.value.entries.length > 0, 'fs list real directory')
  assert.ok(fsList.value.entries.some((e: any) => e.is_dir), 'fs list has dirs')
  console.log('fs list entries:', fsList.value.entries.length)
  const fsRaw = await callApi('GET', '/api/fs/raw?path=' + encodeURIComponent('C:\\Windows\\win.ini'))
  assert.ok(typeof fsRaw.value.base64 === 'string' && fsRaw.value.base64.length > 0, 'fs raw base64 payload')
  assert.equal(fsRaw.value.mime, 'application/octet-stream')
  console.log('fs raw bytes:', fsRaw.value.size)

  console.log('step 6: cleanup')
  await new Promise<void>(resolve => {
    const k = spawn('taskkill', ['/IM', 'argus.exe', '/F'], { windowsHide: true, stdio: 'ignore' })
    k.on('exit', () => resolve())
    setTimeout(() => resolve(), 8000)
  })
  console.log('E2E PASS: real Argus engine verified end-to-end on Windows (install, settings, tray launch, MCP bridge, plugin status/API)')
}

main().then(() => process.exit(0)).catch(async err => { await fail(err instanceof Error ? err.stack ?? err.message : String(err)) })
