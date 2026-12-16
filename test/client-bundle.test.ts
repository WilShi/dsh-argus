import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

test('host and client bundles exist and follow the module-loader contract', () => {
  assert.ok(existsSync('lib/index.js'), 'run pnpm build first')
  const client = readFileSync('lib/client.js', 'utf8')
  assert.ok(client.includes('window.__ModuleLoader__.load'))
  assert.ok(client.includes('"dsh-syspulse"'))
  // DSH 0.3 calls record.meta() as a ClientModuleMetaFactory; a plain object
  // throws "record.meta is not a function". DSH 0.2.2 ignores the field.
  assert.ok(client.includes('meta:()=>({})'), 'meta must be a 0.3 ClientModuleMetaFactory')
  assert.ok(!client.includes('meta:{}'), 'meta must not be a plain object')
  assert.ok(client.includes('require("react")'))
  assert.ok(client.includes('sidebar.right.pane.tab'))
  assert.ok(client.includes('p-panel'))
  const host = readFileSync('lib/index.js', 'utf8')
  assert.ok(host.includes('pulse_status'))
  assert.ok(!host.includes('from "@deepseek-ai'), 'host must not bundle DSH packages')
})
