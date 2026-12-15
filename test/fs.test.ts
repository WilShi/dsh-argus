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

test('office and tar previews parse self-made fixtures', async () => {
  const AdmZip = (await import('adm-zip')).default
  const XLSX = (await import('xlsx')).default
  const { gzipSync } = await import('node:zlib')
  const { writeFileSync } = await import('node:fs')
  const root = await mkdtemp(join(tmpdir(), 'pulse-office-'))
  // minimal docx
  const dz = new AdmZip()
  dz.addFile('[Content_Types].xml', Buffer.from('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'))
  dz.addFile('_rels/.rels', Buffer.from('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'))
  dz.addFile('word/document.xml', Buffer.from('<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>QA Docx</w:t></w:r></w:p></w:body></w:document>'))
  dz.writeZip(join(root, 'sample.docx'))
  // xlsx via SheetJS
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['name', 'qty'], ['apple', 3], ['pear', 5]]), 'Sheet1')
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['x'], [1]]), 'Second')
  XLSX.writeFile(wb, join(root, 'sample.xlsx'))
  // minimal pptx slides
  const pz = new AdmZip()
  const slideXml = (t: string) => Buffer.from('<?xml version="1.0"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>' + t + '</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>')
  pz.addFile('ppt/slides/slide1.xml', slideXml('QA Slide One'))
  pz.addFile('ppt/slides/slide2.xml', slideXml('Second Slide'))
  pz.writeZip(join(root, 'sample.pptx'))
  // tar.gz with two entries
  const mkTar = (files: { name: string; data: Buffer }[]) => {
    const chunks: Buffer[] = []
    for (const f of files) {
      const h = Buffer.alloc(512)
      h.write(f.name, 0, 100, 'utf8')
      h.write('0000644\0', 100, 8)
      h.write('0000000\0', 108, 8)
      h.write('0000000\0', 116, 8)
      h.write(f.data.length.toString(8).padStart(11, '0') + '\0', 124, 12)
      h.write('00000000000\0', 136, 12)
      h[156] = 48
      h.write('ustar\0', 257, 6)
      let sum = 0
      for (let i = 0; i < 512; i++) sum += h[i]
      h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8)
      chunks.push(h, f.data, Buffer.alloc((512 - (f.data.length % 512)) % 512))
    }
    chunks.push(Buffer.alloc(1024))
    return Buffer.concat(chunks)
  }
  writeFileSync(join(root, 'sample.tar.gz'), gzipSync(mkTar([
    { name: 'inner/note.md', data: Buffer.from('# QA Markdown\n\nhello tar') },
    { name: 'inner/table.csv', data: Buffer.from('a,b\n1,2\n') },
  ])))
  const doc = await officePreview(join(root, 'sample.docx'))
  assert.equal(doc.kind, 'office-doc')
  assert.ok(String((doc as any).html).includes('QA Docx'))
  const sheet: any = await officePreview(join(root, 'sample.xlsx'))
  assert.equal(sheet.kind, 'office-sheet')
  assert.equal(sheet.sheets.length, 2)
  assert.equal(sheet.sheets[0].rows[1][0], 'apple')
  const slides: any = await officePreview(join(root, 'sample.pptx'))
  assert.equal(slides.kind, 'office-slides')
  assert.equal(slides.slides.length, 2)
  assert.ok(slides.slides[0].texts.join(' ').includes('QA Slide One'))
  const tar = tarList(join(root, 'sample.tar.gz'))
  assert.equal(tar.entries.length, 2)
  const ent = tarEntry(join(root, 'sample.tar.gz'), 'inner/note.md')
  assert.ok(String(ent.text).includes('QA Markdown'))
  await rm(root, { recursive: true, force: true })
})

test('engine fs: copy refuses existing destination', async () => {
  await bridge.ready
  const root = await mkdtemp(join(tmpdir(), 'pulse-fs2-'))
  await writeFile(join(root, 'a.txt'), 'a')
  await writeFile(join(root, 'b.txt'), 'b')
  await assert.rejects(() => bridge.call('fs_op', { op: 'copy', from: join(root, 'a.txt'), to: join(root, 'b.txt') }))
  await rm(root, { recursive: true, force: true })
})
