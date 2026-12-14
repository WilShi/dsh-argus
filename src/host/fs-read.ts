
/** Node-side file reads for preview (list/search/mutations live in the engine). */
import { readdir, stat, readFile } from 'node:fs/promises'
import { join, extname } from 'node:path'

const TEXT_CAP = 512 * 1024
const RAW_CAP = 20 * 1024 * 1024

export function mimeFor(name: string): string {
  const e = extname(name).toLowerCase()
  const map: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.pdf': 'application/pdf', '.zip': 'application/zip' }
  return map[e] ?? 'application/octet-stream'
}

export async function fsList(path: string) {
  const names = await readdir(path)
  const out: any[] = []
  for (const n of names.slice(0, 2000)) {
    const p = join(path, n)
    try {
      const s = await stat(p)
      out.push({ name: n, path: p, isDir: s.isDirectory(), size: s.size, mtimeSecs: Math.floor(s.mtimeMs / 1000), ext: extname(n).toLowerCase().replace('.', '') })
    } catch { /* skip unreadable */ }
  }
  out.sort((a, b) => (b.isDir ? 1 : 0) - (a.isDir ? 1 : 0) || a.name.localeCompare(b.name))
  return { path, entries: out, truncated: names.length > 2000 }
}

export async function fsPreview(path: string) {
  const s = await stat(path)
  if (s.isDirectory()) throw Object.assign(new Error('is a directory'), { code: 'bad-path' })
  if (s.size > TEXT_CAP) return { path, size: s.size, tooLarge: true, kind: 'binary' }
  const buf = await readFile(path)
  const head = buf.subarray(0, 8000)
  const binary = head.includes(0)
  if (binary) return { path, size: s.size, kind: 'binary', mime: mimeFor(path) }
  return { path, size: s.size, kind: 'text', text: buf.toString('utf8') }
}

export async function fsRaw(path: string) {
  const s = await stat(path)
  if (s.size > RAW_CAP) throw Object.assign(new Error('file too large for inline preview'), { code: 'fs-too-large' })
  const buf = await readFile(path)
  return { path, size: s.size, mime: mimeFor(path), base64: buf.toString('base64') }
}
