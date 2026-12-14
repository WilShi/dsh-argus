import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { PulseBridge, resolveEnginePath } from '../src/host/pulse-bridge.ts'

const shared = new PulseBridge()
shared.start()
after(() => shared.stop())
const readyWithTimeout = (b: PulseBridge, ms = 15000) => Promise.race([
  b.ready,
  new Promise((_, rej) => setTimeout(() => rej(new Error('ready timeout')), ms)),
])

test('engine binary resolves for this OS', () => {
  assert.ok(resolveEnginePath(), 'pulse-engine staged in vendor-bin or engine/target')
})

test('real engine: hello/overview/processes/history over stdio', async () => {
  const b = shared
  await readyWithTimeout(b)
  console.log('MARK ready')
  const hello = await b.call('hello')
  console.log('MARK hello', hello?.name)
  assert.equal(hello.name, 'pulse-engine')
  const ov = await b.call('overview')
  console.log('MARK overview', ov?.cpu?.cores)
  assert.ok(ov.cpu.cores > 0)
  assert.ok(ov.memory.totalMiB > 0)
  assert.ok(Array.isArray(ov.disks) && Array.isArray(ov.networkAdapters))
  const procs = await b.call('processes', { limit: 5 })
  console.log('MARK processes', procs?.processes?.length)
  assert.ok(procs.processes.length > 0 && procs.processes.length <= 5)
  const hist = await b.call('history', { keys: ['cpu', 'memory'], minutes: 1, points: 4 })
  console.log('MARK history')
  assert.equal(hist.series.cpu.mean.length, 4)
})

test('real engine: kill a sacrificial process', async () => {
  const victim = spawn(process.platform === 'win32' ? 'ping' : 'sleep', process.platform === 'win32' ? ['-n', '30', '127.0.0.1'] : ['30'], { stdio: 'ignore' })
  await new Promise(r => setTimeout(r, 1200))
  const b = shared
  await readyWithTimeout(b)
  try {
    const r = await b.call('op', { op: 'kill', pid: victim.pid })
    console.log('MARK kill', JSON.stringify(r))
    assert.equal(r.ok, true)
    await new Promise(res => victim.on('exit', res))
    console.log('MARK victim-exit')
  } finally { try { victim.kill() } catch { /* gone */ } }
})

test('engine refuses RealTime priority and unknown ops', async () => {
  const b = shared
  await readyWithTimeout(b)
  try {
    await assert.rejects(() => b.call('op', { op: 'priority', pid: process.pid, priority: 'RealTime' }))
    await assert.rejects(() => b.call('op', { op: 'nope', pid: process.pid }))
  } finally { /* shared bridge stopped in after() */ }
})
