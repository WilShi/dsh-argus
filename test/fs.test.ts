import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PulseBridge } from '../src/host/pulse-bridge.ts'
import { NonceStore } from '../src/host/operations.ts'
import { createFsService } from '../src/host/fs-service.ts'
import { officePreview } from '../src/host/office-read.ts'
import { tarList, tarEntry } from '../src/host/tar-read.ts'

const bridge = new PulseBridge()
bridge.start()
after(async () => { bridge.stop() })

test('engine fs: mkdir/copy/rename/list/search/delete through nonce gate', async () => {
  await bridge.ready
  const root = await mkdtemp(join(tmpdir(), 'pulse-fs-'))
  const nonces = new NonceStore()
  const fs = createFsService({ bridge, nonces })
  const run = async (body: any) => {
    const p = await fs.propose(body)
    assert.ok(p.nonce && p.summary)
    return await fs.confirm(p.nonce)
  }
  await run({ op: 'mkdir', path: join(root, 'docs') })
  await writeFile(join(root, 'docs', 'note.md'), '# hello pulse')
  await run({ op: 'copy', from: join(root, 'docs'), to: join(root, 'docs-copy') })
  await run({ op: 'rename', from: join(root, 'docs-copy'), to: join(root, 'docs-renamed') })
  const list = await bridge.call('fs_list', { path: root })
  const names = list.entries.map((e: any) => e.name)
  assert.ok(names.includes('docs') && names.includes('docs-renamed'))
  assert.equal(list.entries[0].isDir, true)
  const dirInfo = await bridge.call('fs_info', { path: join(root, 'docs') })
  assert.equal(dirInfo.isDir, true)
  assert.ok(dirInfo.items >= 1 && dirInfo.totalBytes > 0)
  const fileInfo = await bridge.call('fs_info', { path: join(root, 'docs', 'note.md') })
  assert.equal(fileInfo.isDir, false)
  assert.ok(fileInfo.size > 0)
  const search = await bridge.call('fs_search', { query: 'note', root, limit: 10 })
  assert.ok(search.hits.some((h: any) => h.name === 'note.md'))
  await run({ op: 'delete', paths: [join(root, 'docs-renamed')] })
  const list2 = await bridge.call('fs_list', { path: root })
  assert.ok(!list2.entries.some((e: any) => e.name === 'docs-renamed'))
  // single-use nonce
  const p = await fs.propose({ op: 'mkdir', path: join(root, 'x') })
  await fs.confirm(p.nonce)
  await assert.rejects(() => fs.confirm(p.nonce))
  // refusals
  await assert.rejects(() => fs.propose({ op: 'nope' }))
  await assert.rejects(() => fs.propose({ op: 'delete', paths: [] }))
  await assert.rejects(() => fs.propose({ op: 'mkdir', path: 'bad\u0000path' }))
  await rm(root, { recursive: true, force: true })
})

test('office and tar previews parse real fixtures', async () => {
  const doc = await officePreview('/tmp/pulse-qa/sample.docx')
  assert.equal(doc.kind, 'office-doc')
  assert.ok(String(doc.html).includes('QA Docx'))
  const sheet: any = await officePreview('/tmp/pulse-qa/sample.xlsx')
  assert.equal(sheet.kind, 'office-sheet')
  assert.equal(sheet.sheets.length, 2)
  assert.equal(sheet.sheets[0].rows[1][0], 'apple')
  const slides: any = await officePreview('/tmp/pulse-qa/sample.pptx')
  assert.equal(slides.kind, 'office-slides')
  assert.equal(slides.slides.length, 2)
  assert.ok(slides.slides[0].texts.join(' ').includes('QA Slide One'))
  const tar = tarList('/tmp/pulse-qa/sample.tar.gz')
  assert.equal(tar.entries.length, 2)
  const ent = tarEntry('/tmp/pulse-qa/sample.tar.gz', 'inner/note.md')
  assert.ok(String(ent.text).includes('QA Markdown'))
})

test('engine fs: copy refuses existing destination', async () => {
  await bridge.ready
  const root = await mkdtemp(join(tmpdir(), 'pulse-fs2-'))
  await writeFile(join(root, 'a.txt'), 'a')
  await writeFile(join(root, 'b.txt'), 'b')
  await assert.rejects(() => bridge.call('fs_op', { op: 'copy', from: join(root, 'a.txt'), to: join(root, 'b.txt') }))
  await rm(root, { recursive: true, force: true })
})
