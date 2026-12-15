/** Preview kind detection and pure transforms (unit-testable in node). */
export type PreviewKind = 'markdown' | 'html' | 'image' | 'audio' | 'video' | 'csv' | 'json' | 'code' | 'text' | 'binary' | 'zip' | 'pdf' | 'tar' | 'office-doc' | 'office-sheet' | 'office-slides' | 'notebook' | 'font' | 'rtf' | 'eml' | 'unsupported'

const EXT_KIND: Record<string, PreviewKind> = {
  md: 'markdown', markdown: 'markdown', mdx: 'markdown',
  html: 'html', htm: 'html', xhtml: 'html',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', bmp: 'image', ico: 'image', avif: 'image',
  mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', flac: 'audio',
  mp4: 'video', webm: 'video', mov: 'video', m4v: 'video',
  csv: 'csv', tsv: 'csv',
  json: 'json', jsonc: 'json',
  js: 'code', mjs: 'code', cjs: 'code', ts: 'code', tsx: 'code', jsx: 'code', py: 'code', rs: 'code', go: 'code', java: 'code', c: 'code', h: 'code', cpp: 'code', cs: 'code', rb: 'code', php: 'code', sh: 'code', bash: 'code', ps1: 'code', css: 'code', scss: 'code', less: 'code', yml: 'code', yaml: 'code', toml: 'code', ini: 'code', cfg: 'code', xml: 'code', sql: 'code',
  txt: 'text', log: 'text',
  zip: 'zip', tar: 'tar', tgz: 'tar',
  pdf: 'pdf',
  docx: 'office-doc', xlsx: 'office-sheet', xlsm: 'office-sheet', xls: 'office-sheet', pptx: 'office-slides',
  ipynb: 'notebook',
  ttf: 'font', otf: 'font', woff: 'font', woff2: 'font',
  rtf: 'rtf', eml: 'eml',
  gz: 'unsupported', bz2: 'unsupported', xz: 'unsupported',
  doc: 'unsupported', ppt: 'unsupported', '7z': 'unsupported', rar: 'unsupported', heic: 'unsupported', mkv: 'unsupported', avi: 'unsupported', midi: 'unsupported', mid: 'unsupported', sqlite: 'unsupported', db: 'unsupported', wasm: 'unsupported',
  vue: 'code', svelte: 'code', astro: 'code', kt: 'code', kts: 'code', swift: 'code', lua: 'code', r: 'code', pl: 'code', bat: 'code', cmd: 'code', dockerfile: 'code', makefile: 'code', gitignore: 'code', env: 'code', conf: 'code', properties: 'code', gradle: 'code', jsonl: 'json', ndjson: 'json',
}

export function extOf(name: string): string {
  const i = name.lastIndexOf('.')
  return i >= 0 ? name.slice(i + 1).toLowerCase() : ''
}

export function detectKind(name: string): PreviewKind {
  const lower = name.toLowerCase()
  if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz') || lower.endsWith('.tar.bz2') || lower.endsWith('.tar.xz') || lower.endsWith('.tar')) return 'tar'
  return EXT_KIND[extOf(name)] ?? 'text'
}

export function mimeFor(name: string): string {
  const e = extOf(name)
  const map: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon', avif: 'image/avif',
    mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac',
    mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska',
    html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', pdf: 'application/pdf',
  }
  return map[e] ?? 'application/octet-stream'
}

/** Minimal CSV/TSV parse with quoted-field support; capped rows. */
export function parseCsv(text: string, maxRows = 200): string[][] {
  const delim = text.includes('\t') && !text.includes(',') ? '\t' : ','
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length && rows.length < maxRows; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++ } else quoted = false
      } else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === delim) { row.push(field); field = '' }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = '' }
    else if (ch !== '\r') field += ch
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row) }
  return rows
}

export function prettyJson(text: string): string | null {
  try { return JSON.stringify(JSON.parse(text), null, 2) } catch { return null }
}

export const TEXT_CAP = 512 * 1024
export const RAW_CAP = 20 * 1024 * 1024
