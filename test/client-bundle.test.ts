import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

test('host and client bundles exist and follow the module-loader contract', () => {
  assert.ok(existsSync('lib/index.js'), 'run pnpm build first')
  assert.ok(existsSync('lib/mock-argus-mcp.mjs'))
  const client = readFileSync('lib/client.js', 'utf8')
  assert.ok(client.includes('window.__ModuleLoader__.load'))
  assert.ok(client.includes('"dsh-argus"'))
  assert.ok(client.includes('require("react")'))
  assert.ok(client.includes('sidebar.right.pane.tab'))
  assert.ok(client.includes('argus-panel'))
  const host = readFileSync('lib/index.js', 'utf8')
  assert.ok(host.includes('argus_status'))
  assert.ok(!host.includes('from "@deepseek-ai'), 'host must not bundle DSH packages')
})
