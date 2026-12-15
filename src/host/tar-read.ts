/** tar / tar.gz listing and entry extraction (no native deps). */
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

const NUL = String.fromCharCode(0)

function parseTar(buf: Buffer) {
  const out: { name: string; size: number; isDir: boolean; offset: number }[] = []
  let off = 0
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512)
    if (header.every(b => b === 0)) break
    const name = header.subarray(0, 100).toString('utf8').split(NUL)[0]
    if (!name) break
    const sizeField = header.subarray(124, 136).toString('utf8').split(NUL)[0].trim()
    const size = parseInt(sizeField || '0', 8) || 0
    const type = header[156]
    // Skip pax/longname metadata entries emitted by some tar writers.
    if (!name.includes('@PaxHeader') && !name.includes('@LongLink') && type !== 120 && type !== 121) {
      out.push({ name: name.replace(/^\.\//, ''), size, isDir: type === 53 || name.endsWith('/'), offset: off + 512 })
    }
    off += 512 + Math.ceil(size / 512) * 512
  }
  return out
}

function load(path: string): Buffer {
  const raw = readFileSync(path)
  if (raw[0] === 0x1f && raw[1] === 0x8b) return gunzipSync(raw)
  return raw
}

export function tarList(path: string) {
  const entries = parseTar(load(path)).slice(0, 2000).map(e => ({ name: e.name, size: e.size, isDir: e.isDir }))
  return { path, entries, truncated: entries.length >= 2000 }
}

export function tarEntry(path: string, name: string) {
  const buf = load(path)
  const e = parseTar(buf).find(x => x.name === name)
  if (!e || e.isDir) throw Object.assign(new Error('entry not found'), { code: 'not-found' })
  if (e.size > 20 * 1024 * 1024) throw Object.assign(new Error('entry too large'), { code: 'fs-too-large' })
  const data = buf.subarray(e.offset, e.offset + e.size)
  const binary = data.subarray(0, 8000).includes(0)
  return { name, size: e.size, kind: binary ? 'binary' : 'text', text: binary ? undefined : data.toString('utf8'), base64: binary ? data.toString('base64') : undefined }
}
