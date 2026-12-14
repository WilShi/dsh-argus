import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { spawn } from 'node:child_process'
import * as pulse from '../src/host/index.ts'

const fakeReq = (method: string, url: string, body?: unknown): any => ({ method, url, socket: { remoteAddress: '127.0.0.1' }, on: (ev: string, cb: any) => { if (ev === 'data' && body !== undefined) cb(Buffer.from(JSON.stringify(body))); if (ev === 'end') cb(); return fakeReq(method, url, body) }, destroy: () => {} })
const fakeRes = () => { const r: any = { status: 0, body: '', writeHead: (s: number) => { r.status = s }, end: (b: string) => { r.body = b } }; return r }

test('cordis apply registers pulse tools and serves real engine API', async () => {
  const ctx = new Context()
  const defs: any[] = []
  const routes: any[] = []
  ;(ctx as any).provide('tools', { register: (d: any) => { defs.push(d); return () => { const i = defs.indexOf(d); if (i >= 0) defs.splice(i, 1) } } })
  ;(ctx as any).provide('webServer', { register: (r: any) => { routes.push(r); return { dispose: () => { const i = routes.indexOf(r); if (i >= 0) routes.splice(i, 1) } } } })
  await ctx.plugin(pulse as any)
  await new Promise(r => setTimeout(r, 80))
  const names = defs.map(d => d.name)
  for (const n of ['pulse_status', 'pulse_overview', 'pulse_processes', 'pulse_process', 'pulse_history', 'pulse_events', 'pulse_services', 'pulse_startup', 'pulse_operate']) assert.ok(names.includes(n), n)
  assert.ok(routes.length >= 1, 'route registered')
  const handler = routes[0].handler
  const call = async (method: string, url: string, body?: unknown) => { const res = fakeRes(); await handler(fakeReq(method, url, body), res); return { status: res.status, value: JSON.parse(res.body || '{}') } }
  const ov = await call('GET', '/pulse-plugin/api/overview')
  assert.equal(ov.status, 200)
  assert.ok(ov.value.cpu.cores > 0)
  const st = await call('GET', '/pulse-plugin/api/status')
  assert.equal(st.value.engine.running, true)
  const victim = spawn(process.platform === 'win32' ? 'ping' : 'sleep', process.platform === 'win32' ? ['-n', '30', '127.0.0.1'] : ['30'], { stdio: 'ignore' })
  await new Promise(r => setTimeout(r, 1200))
  const prop = await call('POST', '/pulse-plugin/api/operations/propose', { op: 'kill', pid: victim.pid })
  assert.ok(prop.value.nonce)
  const conf = await call('POST', '/pulse-plugin/api/operations/confirm', { nonce: prop.value.nonce })
  console.log('MARK conf', JSON.stringify(conf).slice(0, 120))
  assert.equal(conf.value.ok, true)
  await new Promise(res => victim.on('exit', res))
  console.log('MARK victim-exit')
  const reuse = await call('POST', '/pulse-plugin/api/operations/confirm', { nonce: prop.value.nonce })
  assert.equal(reuse.status, 400)
  await (ctx as any).fiber.dispose()
})
