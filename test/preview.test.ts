import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectKind, parseCsv, prettyJson, mimeFor } from '../src/client/preview.ts'
import { zh, en } from '../src/client/locales.ts'

test('preview kinds, csv, json', () => {
  assert.equal(detectKind('a.md'), 'markdown')
  assert.equal(detectKind('a.HTML'), 'html')
  assert.equal(detectKind('a.png'), 'image')
  assert.equal(detectKind('a.csv'), 'csv')
  assert.equal(detectKind('a.rs'), 'code')
  assert.equal(mimeFor('a.svg'), 'image/svg+xml')
  assert.deepEqual(parseCsv('a,b\n1,"x,y"\n'), [['a', 'b'], ['1', 'x,y']])
  assert.equal(prettyJson('{bad'), null)
})

test('locale key parity zh/en', () => {
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
})
