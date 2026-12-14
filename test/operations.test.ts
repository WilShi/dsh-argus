import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NonceStore, validatePid, validatePriority } from '../src/host/operations.ts'

test('nonce is single-use and expires', async () => {
  const n = new NonceStore(50)
  const p = n.propose({ op: 'kill', pid: 1, summary: 'x' })
  assert.ok(p.nonce)
  n.confirm(p.nonce)
  assert.throws(() => n.confirm(p.nonce))
  const q = n.propose({ op: 'kill', pid: 2, summary: 'y' })
  await new Promise(r => setTimeout(r, 80))
  assert.throws(() => n.confirm(q.nonce))
})

test('validators refuse injection and bad values', () => {
  assert.throws(() => validatePid('1; rm -rf /'))
  assert.throws(() => validatePid(-1))
  assert.throws(() => validatePriority('RealTime'))
  assert.equal(validatePriority('BelowNormal'), 'BelowNormal')
})
