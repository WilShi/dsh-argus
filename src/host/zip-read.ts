/** Zip archive browsing: list entries and read one entry for preview. */
import AdmZip from 'adm-zip'
import { extname } from 'node:path'

export function zipList(path: string) {
  const zip = new AdmZip(path)
  const entries = zip.getEntries().slice(0, 2000).map(e => ({
    name: e.entryName, isDir: e.isDirectory, size: e.header.size,
    ext: extname(e.entryName).toLowerCase().replace('.', ''),
  }))
  return { path, entries, truncated: zip.getEntries().length > 2000 }
}

export function zipEntry(path: string, entry: string) {
  const zip = new AdmZip(path)
  const e = zip.getEntry(entry)
  if (!e || e.isDirectory) throw Object.assign(new Error('entry not found'), { code: 'not-found' })
  if (e.header.size > 20 * 1024 * 1024) throw Object.assign(new Error('entry too large'), { code: 'fs-too-large' })
  const buf = e.getData()
  const binary = buf.subarray(0, 8000).includes(0)
  return { name: entry, size: e.header.size, kind: binary ? 'binary' : 'text', text: binary ? undefined : buf.toString('utf8'), base64: binary ? buf.toString('base64') : undefined }
}
