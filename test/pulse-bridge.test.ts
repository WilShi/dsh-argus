import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { PulseBridge, resolveEnginePath } from '../src/host/pulse-bridge.ts'

test('engine binary resolves for this OS', () => {
  assert.ok(resolveEnginePath(), 'pulse-engine staged in vendor-bin or engine/target')
})

test('real engine: hello/overview/processes/history over stdio', async () => {
  const b = new PulseBridge()
  console.log('MARK start', b.start(), b.enginePath)
  await b.ready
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
  assert.ok(procs.processes.length > 0 && procs.processes.length <= 5)
  const hist = await b.call('history', { keys: ['cpu', 'memory'], minutes: 1, points: 4 })
  assert.equal(hist.series.cpu.mean.length, 4)
  b.stop()
})

test('real engine: kill a sacrificial process', async () => {
  const victim = spawn(process.platform === 'win32' ? 'ping' : 'sleep', process.platform === 'win32' ? ['-n', '30', '127.0.0.1'] : ['30'], { stdio: 'ignore' })
  const b = new PulseBridge()
  b.start()
  await b.ready
  try {
    const r = await b.call('op', { op: 'kill', pid: victim.pid })
    assert.equal(r.ok, true)
    await new Promise(res => victim.on('exit', res))
  } finally { b.stop(); try { victim.kill() } catch { /* gone */ } }
})

test('engine refuses RealTime priority and unknown ops', async () => {
  const b = new PulseBridge()
  b.start()
  await b.ready
  try {
    await assert.rejects(() => b.call('op', { op: 'priority', pid: process.pid, priority: 'RealTime' }))
    await assert.rejects(() => b.call('op', { op: 'nope', pid: process.pid }))
  } finally { b.stop() }
})
