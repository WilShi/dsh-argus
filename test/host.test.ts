import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildOperationCommand, validatePid, validatePriority, validateRevealPath, NonceStore } from '../src/host/operations.ts'
import { mapRefusal } from '../src/host/refusals.ts'
import { parseSums, selectAssets, preseedAiAccess, Installer } from '../src/host/install.ts'
import { candidatePaths, bundledEnginePath } from '../src/host/detect.ts'
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('kill command is allowlisted and numeric-only', () => {
  const cmd = buildOperationCommand('kill', { pid: 1234 })
  assert.equal(cmd.file, 'powershell.exe')
  assert.ok(cmd.args.includes('Stop-Process -Id 1234 -Force -ErrorAction Stop'))
})

test('pid validation rejects injection and non-integers', () => {
  for (const bad of ['123; Remove-Item x', -1, 0, 1.5, NaN, 'abc', 1e12]) {
    assert.throws(() => validatePid(bad))
  }
  assert.equal(validatePid('2412'), 2412)
})

test('priority classes are restricted (no RealTime)', () => {
  assert.throws(() => validatePriority('RealTime'))
  assert.equal(validatePriority('High'), 'High')
  const cmd = buildOperationCommand('priority', { pid: 99, priority: 'BelowNormal' })
  assert.ok(cmd.args.some(a => a.includes("(Get-Process -Id 99).PriorityClass = 'BelowNormal'")))
})

test('reveal path rejects quotes and control chars', () => {
  assert.throws(() => validateRevealPath('C:\\x" & calc.exe'))
  assert.throws(() => validateRevealPath('C:\\x\u0000y'))
  const cmd = buildOperationCommand('reveal', { path: 'C:\\Windows\\explorer.exe' })
  assert.equal(cmd.file, 'explorer.exe')
  assert.deepEqual(cmd.args, ['/select,C:\\Windows\\explorer.exe'])
})

test('open-window requires an installed path', () => {
  assert.throws(() => buildOperationCommand('open-window', {}))
  const cmd = buildOperationCommand('open-window', { argusPath: 'C:\\Argus\\argus.exe' })
  assert.deepEqual(cmd.args, [])
})

test('nonce store is single-use and expires', async () => {
  const store = new NonceStore(30)
  const p = store.propose({ op: 'kill', pid: 5, summary: 'End x' })
  assert.ok(p.nonce)
  await new Promise(r => setTimeout(r, 40))
  assert.throws(() => store.confirm(p.nonce))
  const q = store.propose({ op: 'kill', pid: 6, summary: 'End y' })
  const entry = store.confirm(q.nonce)
  assert.equal(entry.pid, 6)
  assert.throws(() => store.confirm(q.nonce))
})

test('refusal strings map to stable states', () => {
  assert.equal(mapRefusal('Argus is not running.'), 'not-running')
  assert.equal(mapRefusal('AI access is turned off in Argus.'), 'access-off')
  assert.equal(mapRefusal('Argus is busy answering another request.'), 'busy')
  assert.equal(mapRefusal('Argus did not answer: it answers only programs of the same Windows user that are not sandboxed.'), 'identity')
  assert.equal(mapRefusal('Argus answered in a form this program cannot read.'), 'version-mismatch')
  assert.equal(mapRefusal('Argus has not taken its first sample yet.'), 'warming-up')
  assert.equal(mapRefusal('something else'), 'unknown')
})

test('SHA256SUMS parsing handles CRLF and binary marker', () => {
  const sums = parseSums('abc'.padEnd(64, '0') + '  Argus_0.8.0_x64.exe\r\n' + 'def'.padEnd(64, '1') + ' *Argus_0.8.0_arm64.exe\r\n')
  assert.equal(sums.get('argus_0.8.0_x64.exe'), 'abc'.padEnd(64, '0'))
  assert.equal(sums.get('argus_0.8.0_arm64.exe'), 'def'.padEnd(64, '1'))
})

test('asset selection picks the right channel and arch', () => {
  const release = { assets: [
    { name: 'Argus_0.8.0_x64.exe', browser_download_url: 'u1' },
    { name: 'Argus_0.8.0_x64-setup.exe', browser_download_url: 'u2' },
    { name: 'Argus_0.8.0_arm64-setup.exe', browser_download_url: 'u3' },
    { name: 'SHA256SUMS.txt', browser_download_url: 'u4' },
  ] }
  assert.equal(selectAssets(release, 'x64', 'portable').asset.browser_download_url, 'u1')
  assert.equal(selectAssets(release, 'arm64', 'installer').asset.browser_download_url, 'u3')
  assert.throws(() => selectAssets(release, 'arm64', 'portable'))
  assert.throws(() => selectAssets({ assets: [] }, 'x64', 'portable'))
})

test('bundled engine resolves from the checkout', () => {
  assert.ok(bundledEnginePath(), 'vendor/argus/argus-x64.exe present')
})



test('preview kind detection, csv parse, json pretty', async () => {
  const { detectKind, parseCsv, prettyJson, mimeFor } = await import('../src/client/preview.ts')
  assert.equal(detectKind('README.md'), 'markdown')
  assert.equal(detectKind('page.HTML'), 'html')
  assert.equal(detectKind('pic.png'), 'image')
  assert.equal(detectKind('data.csv'), 'csv')
  assert.equal(detectKind('conf.json'), 'json')
  assert.equal(detectKind('main.rs'), 'code')
  assert.equal(detectKind('notes.txt'), 'text')
  assert.equal(detectKind('archive.zip'), 'text')
  assert.equal(mimeFor('a.svg'), 'image/svg+xml')
  const rows = parseCsv('a,b\n1,"x,y"\n2,"he said ""hi"""\n')
  assert.deepEqual(rows, [['a', 'b'], ['1', 'x,y'], ['2', 'he said "hi"']])
  assert.deepEqual(parseCsv('a\tb\n1\t2\n'), [['a', 'b'], ['1', '2']])
  assert.equal(prettyJson('{"a":1}'), '{\n  "a": 1\n}')
  assert.equal(prettyJson('{bad'), null)
})

test('zh/en locale dictionaries have identical key sets', async () => {
  const mod: any = await import('../src/client/locales.ts')
  const zh = Object.keys(mod.zh ?? mod.default?.zh ?? {}).sort()
  const en = Object.keys(mod.en ?? mod.default?.en ?? {}).sort()
  assert.ok(zh.length > 50, 'zh dictionary loaded')
  assert.deepEqual(zh, en, 'locale key parity')
})

test('bundled Arke resolves and matches its official checksum', async () => {
  const { bundledArkePath, ArkeProvisioner } = await import('../src/host/arke.ts')
  const p = bundledArkePath()
  assert.ok(p, 'vendor/arke/arke-x64.exe present')
  const sums = (await readFile(join(dirname(p!), 'SHA256SUMS.txt'), 'utf8')).trim().split(/\s+/)[0].toLowerCase()
  const actual = createHash('sha256').update(await readFile(p!)).digest('hex')
  assert.equal(actual, sums)
  const inst = new ArkeProvisioner({ platform: 'darwin', mock: false, env: {} })
  assert.equal(inst.resolveChannel(), 'official', 'non-win32 never bundled')
})

test('preseed enables AI access only on fresh installs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'argus-preseed-'))
  const env = { APPDATA: dir }
  const cfg = join(dir, 'dev.argus.taskmanager', 'settings.json')
  assert.equal(preseedAiAccess(env), true)
  assert.ok(existsSync(cfg))
  assert.equal(preseedAiAccess(env), false, 'second call is a no-op')
  writeFileSync(cfg, '{"aiAccess":false}')
  assert.equal(preseedAiAccess(env), false, 'existing settings untouched')
  assert.equal(readFileSync(cfg, 'utf8'), '{"aiAccess":false}')
})

test('installer auto channel prefers bundled on win32-x64', () => {
  const inst = new Installer({ platform: 'win32', mock: false, env: {} })
  assert.equal(inst.resolveChannel('auto'), process.arch === 'x64' ? 'bundled' : 'portable')
  assert.equal(inst.resolveChannel('bundled'), 'bundled')
  assert.equal(inst.resolveChannel('installer'), 'installer')
  const mac = new Installer({ platform: 'darwin', mock: false, env: {} })
  assert.equal(mac.resolveChannel('auto'), 'portable')
})

test('candidate paths prefer explicit config then managed portable', () => {
  const env = { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local', ProgramFiles: 'C:\\Program Files' }
  const paths = candidatePaths(env, 'D:\\tools\\argus.exe')
  assert.equal(paths[0], 'D:\\tools\\argus.exe')
  assert.ok(paths[1].includes('dsh-argus'))
  assert.ok(paths.some(p => p.includes('Program Files')))
})
