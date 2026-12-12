import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { PanelBridge, BridgeRefusal } from '../src/host/bridge.ts'

const MOCK = fileURLToPath(new URL('../src/host/mock-argus-mcp.mjs', import.meta.url))

test('handshake, overview and processes over real stdio', async () => {
  const b = new PanelBridge(process.execPath, [MOCK])
  const ov = await b.callTool('get_overview')
  assert.equal(typeof ov.cpu.usagePercent, 'number')
  assert.ok(Array.isArray(ov.disks))
  const ps = await b.callTool('list_processes', { sortBy: 'cpu', limit: 5 })
  assert.ok(Array.isArray(ps.processes))
  assert.ok(ps.processes.length <= 5)
  const sorted = ps.processes.map((p: any) => p.cpuPercent)
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i - 1] >= sorted[i])
  b.stop()
})

test('refusals surface as BridgeRefusal with mapped state', async () => {
  const b = new PanelBridge(process.execPath, [MOCK], { env: { MOCK_REFUSAL: 'access-off' } })
  await assert.rejects(b.callTool('get_overview'), (e: any) => e instanceof BridgeRefusal && e.state === 'access-off')
  const probe = await b.probe()
  assert.equal(probe.state, 'access-off')
  b.stop()
})

test('bridge restarts after stop and keeps working', async () => {
  const b = new PanelBridge(process.execPath, [MOCK])
  try {
    await b.callTool('get_overview')
    b.stop()
    const ov = await b.callTool('get_overview')
    assert.ok(ov.cpu)
    b.stop()
    const ov2 = await b.callTool('get_overview')
    assert.ok(ov2.cpu)
  } finally {
    b.stop()
  }
})

test('serialized calls preserve order', async () => {
  const b = new PanelBridge(process.execPath, [MOCK])
  const results = await Promise.all([
    b.callTool('list_processes', { sortBy: 'cpu', limit: 3 }),
    b.callTool('list_processes', { sortBy: 'memory', limit: 3 }),
    b.callTool('get_overview'),
  ])
  assert.equal(results[0].sortedBy, 'cpu')
  assert.equal(results[1].sortedBy, 'memory')
  assert.ok(results[2].cpu)
  b.stop()
})
