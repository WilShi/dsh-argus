/** Pulse Files — v4 explorer: places sidebar, list/columns/gallery views,
 * rich preview (md/html/image/av/csv/json/code/zip/pdf), gated mutations,
 * keyboard-first, draggable split. Real engine on every OS. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import { get, post, errorMessage } from './api.ts'
import { detectKind, parseCsv, prettyJson, mimeFor } from './preview.ts'

type T = (key: string) => string
type Entry = { name: string; path: string; isDir: boolean; size: number; mtimeSecs: number; ext: string }

let SIZE_UNIT: 'KiB' | 'KB' = 'KiB'
let DATE_ABS = false
const fmtSize = (n: number): string => {
  const b = SIZE_UNIT === 'KB' ? 1000 : 1024
  const u = SIZE_UNIT === 'KB' ? ['B', 'KB', 'MB', 'GB'] : ['B', 'KiB', 'MiB', 'GiB']
  if (n > b * b * b) return (n / (b * b * b)).toFixed(1) + ' ' + u[3]
  if (n > b * b) return (n / (b * b)).toFixed(1) + ' ' + u[2]
  if (n > b) return (n / b).toFixed(0) + ' ' + u[1]
  return n + ' B'
}
const relTime = (secs: number): string => {
  if (!secs) return '—'
  if (DATE_ABS) return new Date(secs * 1000).toLocaleString()
  const d = Date.now() / 1000 - secs
  if (d < 60) return '刚刚'
  if (d < 3600) return Math.floor(d / 60) + ' 分钟前'
  if (d < 86400) return Math.floor(d / 3600) + ' 小时前'
  if (d < 86400 * 30) return Math.floor(d / 86400) + ' 天前'
  return new Date(secs * 1000).toLocaleDateString()
}
const joinPath = (base: string, name: string): string => base.endsWith('/') || base.endsWith('\\') ? base + name : base + (base.includes('\\') ? '\\' : '/') + name
const streamUrl = (p: string): string => '/pulse-plugin/api/fs/stream?path=' + encodeURIComponent(p)
const kindClass = (e: Entry): string => e.isDir ? 'dir' : ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif'].includes(e.ext) ? 'image' : ['mp4', 'm4v', 'webm', 'mov', 'mp3', 'wav', 'ogg', 'm4a', 'flac'].includes(e.ext) ? 'media' : ['zip', 'tar', 'tgz', 'gz', '7z', 'rar'].includes(e.ext) ? 'archive' : ['rs', 'ts', 'tsx', 'js', 'jsx', 'py', 'go', 'json', 'csv', 'html', 'css', 'md', 'yml', 'yaml', 'toml', 'sh'].includes(e.ext) ? 'code' : ['txt', 'log', 'rtf', 'eml'].includes(e.ext) ? 'text' : 'file'
const gridKind = (e: Entry): 'dir' | 'image' | 'text' | 'code' | 'file' => e.isDir ? 'dir' : kindClass(e) === 'image' ? 'image' : kindClass(e) === 'code' ? 'code' : kindClass(e) === 'text' ? 'text' : 'file'
const parentOf = (p: string): string => {
  const norm = p.replace(/[\\/]+$/, '')
  const i = Math.max(norm.lastIndexOf('/'), norm.lastIndexOf('\\'))
  if (i <= 0) return norm.includes('\\') ? norm.slice(0, 3) : '/'
  return norm.slice(0, i)
}

function loadLS(k: string, d: any): any { try { const v = localStorage.getItem('pulse.' + k); return v ? JSON.parse(v) : d } catch { return d } }
function saveLS(k: string, v: any): void { try { localStorage.setItem('pulse.' + k, JSON.stringify(v)) } catch { /* private mode */ } }

export function FilesIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2 4.2c0-.7.5-1.2 1.2-1.2h3l1.3 1.5h5.3c.7 0 1.2.5 1.2 1.2v6.1c0 .7-.5 1.2-1.2 1.2H3.2c-.7 0-1.2-.5-1.2-1.2V4.2Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  )
}

export function FilesPanel({ t }: { t: T }) {
  const [places, setPlaces] = useState<any>(null)
  const [cwd, setCwd] = useState<string>(loadLS('cwd', '/'))
  const [entries, setEntries] = useState<Entry[]>([])
  const [hits, setHits] = useState<Entry[] | null>(null)
  const [query, setQuery] = useState('')
  const [view, setView] = useState<'list' | 'grid' | 'columns' | 'gallery'>(loadLS('view', 'list'))
  const [compact, setCompact] = useState<boolean>(loadLS('compact', false))
  const [cols, setCols] = useState<{ path: string; entries: Entry[]; sel: string | null }[]>([])
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [cursor, setCursor] = useState(0)
  const [preview, setPreview] = useState<any>(null)
  const [previewName, setPreviewName] = useState('')
  const [rendered, setRendered] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<{ nonces: string[]; summary: string; op?: string; meta?: any } | null>(null)
  const [busy, setBusy] = useState(false)
  const [addr, setAddr] = useState(cwd)
  const [favorites, setFavorites] = useState<string[]>([...new Set<string>(loadLS('fav', []))])
  const [showHidden, setShowHidden] = useState<boolean>(loadLS('hidden', false))
  const [sortKey, setSortKey] = useState<'name' | 'size' | 'mtime' | 'kind'>('name')
  const [sortDir, setSortDir] = useState<1 | -1>(1)
  const [groupBy, setGroupBy] = useState<'none' | 'kind'>('none')
  const [foldersFirst, setFoldersFirst] = useState(true)
  const [hist, setHist] = useState<string[]>([])
  const [histIdx, setHistIdx] = useState(-1)
  const [clip, setClip] = useState<{ op: 'copy' | 'cut'; paths: string[] } | null>(null)
  const [undoStack, setUndoStack] = useState<{ label: string; reverse: any }[]>([])
  const [sideCollapsed, setSideCollapsed] = useState<boolean>(loadLS('sideCollapsed', false))
  const [sideWidth, setSideWidth] = useState<number>(loadLS('sideWidth', 168))
  const [iconSize, setIconSize] = useState<number>(loadLS('iconSize', 112))
  const [jumpOpen, setJumpOpen] = useState(false)
  const [drives, setDrives] = useState<any[]>([])
  const [recentFiles, setRecentFiles] = useState<string[]>(loadLS('recentFiles', []))
  const [home, setHome] = useState(false)
  const [fltKind, setFltKind] = useState('')
  const [fltMin, setFltMin] = useState('')
  const [fltDays, setFltDays] = useState('')
  const [fltRegex, setFltRegex] = useState(false)
  const [showFilters, setShowFilters] = useState(false)
  const [contentMode, setContentMode] = useState(false)
  const [grepHits, setGrepHits] = useState<any[]>([])
  const [batchOpen, setBatchOpen] = useState(false)
  const [batchMode, setBatchMode] = useState<'prefix' | 'suffix' | 'replace' | 'seq'>('prefix')
  const [batchA, setBatchA] = useState('')
  const [batchB, setBatchB] = useState('')
  const [hashRes, setHashRes] = useState<any>(null)
  const [colW, setColW] = useState<Record<string, number>>(loadLS('colW', {}))
  const [units, setUnits] = useState<'KiB' | 'KB'>(loadLS('units', 'KiB'))
  const [dateAbs, setDateAbs] = useState<boolean>(loadLS('dateAbs', false))
  const [prefsOpen, setPrefsOpen] = useState(false)
  const dragCol = useRef<{ key: string; x: number; w: number } | null>(null)
  useEffect(() => { SIZE_UNIT = units; DATE_ABS = dateAbs }, [units, dateAbs])
  const startColDrag = (key: string, e: any) => {
    e.preventDefault(); e.stopPropagation()
    dragCol.current = { key, x: e.clientX, w: colW[key] ?? (key === 'name' ? 320 : 110) }
    const move = (ev: MouseEvent) => {
      if (!dragCol.current) return
      const w = Math.max(60, Math.min(640, dragCol.current.w + ev.clientX - dragCol.current.x))
      setColW(c => ({ ...c, [dragCol.current!.key]: w }))
    }
    const up = () => { dragCol.current = null; window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); setColW(c => { saveLS('colW', c); return c }) }
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up)
  }
  const colStyle = (key: string) => colW[key] ? { width: colW[key], minWidth: colW[key], maxWidth: colW[key] } : undefined
  const dragHandle = (key: string) => <span className="p-coldrag" onMouseDown={e => startColDrag(key, e)} />
  const [tabs, setTabs] = useState<{ id: number; path: string; pinned: boolean }[]>(loadLS('tabs', [{ id: 1, path: '', pinned: false }]))
  const [activeTab, setActiveTab] = useState<number>(loadLS('activeTab', 1))
  const [dual, setDual] = useState<boolean>(loadLS('dual', false))
  const [syncBrowse, setSyncBrowse] = useState<boolean>(loadLS('syncBrowse', false))
  const [cwd2, setCwd2] = useState('')
  const [entries2, setEntries2] = useState<Entry[]>([])
  const [diffRes, setDiffRes] = useState<any>(null)
  const [dragOver, setDragOver] = useState<string | null>(null)
  const [archive, setArchive] = useState<{ path: string; inner: string; kind: 'zip' | 'tar' } | null>(null)
  const [archiveEntries, setArchiveEntries] = useState<any[]>([])
  const [shelf, setShelf] = useState<string[]>(loadLS('shelf', []))
  const [shelfOpen, setShelfOpen] = useState(false)
  const springRef = useRef<any>(null)
  const visible = (es: Entry[]) => (showHidden ? es : es.filter(e => !e.name.startsWith('.')))
  const [recent, setRecent] = useState<string[]>(loadLS('recent', []))
  const [split, setSplit] = useState<number>(loadLS('split', 520))
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameVal, setRenameVal] = useState('')
  const [newFolder, setNewFolder] = useState(false)
  const [newName, setNewName] = useState('')
  const [moveTarget, setMoveTarget] = useState<'copy' | 'move' | null>(null)
  const [moveVal, setMoveVal] = useState('')
  const [lightbox, setLightbox] = useState<string | null>(null)
  const [sheetIdx, setSheetIdx] = useState(0)
  const [slideIdx, setSlideIdx] = useState(0)
  const [menu, setMenu] = useState<{ x: number; y: number; entry: Entry } | null>(null)
  const [recentQ, setRecentQ] = useState<string[]>(loadLS('rq', []))
  const searchRef = useRef<HTMLInputElement>(null)
  const addrRef = useRef<HTMLInputElement>(null)
  const dragRef = useRef<{ x: number; w: number } | null>(null)

  const load = useCallback(async (path: string, pushHist = true) => {
    try {
      const v = await get('/fs/list', { path })
      setEntries(v?.entries ?? [])
      setCwd(path); setAddr(path); setHits(null); setSel(new Set()); setCursor(0); setHome(false)
      if (pushHist) { setHist(h => [...h.slice(0, histIdx + 1), path]); setHistIdx(i => i + 1) }
      setArchive(null)
      setTabs(t => { const n = t.map(x => x.id === activeTab ? { ...x, path } : x); saveLS('tabs', n); return n })
      if (dual && syncBrowse) void load2(path)
      const mem = loadLS('folderMem', {}) as Record<string, any>
      const m = mem[path]
      if (m) { setSortKey(m.sortKey ?? 'name'); setSortDir(m.sortDir ?? 1); setGroupBy(m.groupBy ?? 'none'); setView(m.view ?? 'list') }
      setRecent(r => { const n = [path, ...r.filter(x => x !== path)].slice(0, 8); saveLS('recent', n); return n })
      saveLS('cwd', path)
      const mem2 = loadLS('folderMem', {}) as Record<string, any>
      mem2[path] = { sortKey, sortDir, groupBy, view }
      saveLS('folderMem', mem2)
      setErr(null)
    } catch (e) {
      const msg = errorMessage(e)
      if (/fs-io|not-found|No such file|ENOENT/i.test(msg)) setErr(t('fsNotFound'))
      else if (/access|permission|EACCES|EPERM/i.test(msg)) setErr(t('fsAccessDenied'))
      else setErr(msg)
    }
  }, [t])
  useEffect(() => {
    void get('/fs/home').then(p => {
      setPlaces(p)
      const saved = loadLS('cwd', null)
      void load(saved ?? p.home)
    }).catch(() => void load(cwd))
    void get('/sys/drives').then(v => setDrives(v?.drives ?? [])).catch(() => undefined)
  }, [])
  const openTab = (path: string) => {
    const id = Date.now()
    setTabs(t => { const n = [...t, { id, path, pinned: false }]; saveLS('tabs', n); return n })
    setActiveTab(id); saveLS('activeTab', id)
    void load(path)
  }
  const closeTab = (id: number) => {
    setTabs(t => { const n = t.filter(x => x.id !== id); saveLS('tabs', n.length ? n : [{ id: 1, path: cwd, pinned: false }]); return n })
    if (activeTab === id) { const rest = tabs.filter(x => x.id !== id); const nxt = rest[rest.length - 1]; if (nxt) { setActiveTab(nxt.id); saveLS('activeTab', nxt.id); void load(nxt.path || cwd) } }
  }
  const load2 = async (path: string) => {
    try { const v = await get('/fs/list', { path }); setEntries2(v?.entries ?? []); setCwd2(path) } catch { setEntries2([]) }
  }
  const openArchive = async (path: string, kind: 'zip' | 'tar', inner = '') => {
    setArchive({ path, inner, kind })
    try {
      const v = kind === 'zip' ? await get('/fs/zip', { path }) : await get('/fs/tar', { path })
      const all = v?.entries ?? []
      const prefix = inner ? inner + '/' : ''
      const seen = new Set<string>()
      const out: any[] = []
      for (const e of all) {
        const n = String(e.name)
        if (!n.startsWith(prefix)) continue
        const rest = n.slice(prefix.length)
        if (!rest) continue
        const head = rest.split('/')[0]
        if (seen.has(head)) continue
        seen.add(head)
        out.push({ name: head, path: path + '!/' + prefix + head, isDir: rest.includes('/') || e.isDir, size: e.size ?? 0, mtimeSecs: 0, ext: head.includes('.') ? head.split('.').pop() : '' })
      }
      setArchiveEntries(out)
    } catch { setArchiveEntries([]) }
  }
  const goBack = () => { if (histIdx > 0) { const i = histIdx - 1; setHistIdx(i); void load(hist[i], false) } }
  const goFwd = () => { if (histIdx < hist.length - 1) { const i = histIdx + 1; setHistIdx(i); void load(hist[i], false) } }
  const openArchiveEntry = async (e: any) => {
    if (!archive) return
    setPreviewName(e.name)
    try {
      const inner = (archive.inner ? archive.inner + '/' : '') + e.name
      const v = archive.kind === 'zip' ? await get('/fs/zipentry', { path: archive.path, entry: inner }) : await get('/fs/tarentry', { path: archive.path, name: inner })
      const kind = detectKind(e.name)
      if (v?.text != null) setPreview({ kind: kind === 'markdown' ? 'markdown' : kind === 'code' ? 'code' : 'text', text: v.text })
      else if (v?.base64) setPreview({ kind: 'image', url: 'data:' + mimeFor(e.name) + ';base64,' + v.base64 })
      else setPreview({ kind: 'unsupported' })
    } catch { setPreview({ kind: 'unsupported' }) }
  }
  const pasteClip = async () => {
    if (!clip || clip.paths.length === 0) return
    const bodies = clip.paths.map(p => ({ op: clip.op === 'copy' ? 'copy' : 'move', from: p, to: joinPath(cwd, p.split(/[\\/]/).pop() ?? '') }))
    await proposeFsMany(bodies, (clip.op === 'copy' ? t('fsCopyTo') : t('fsMoveTo')) + ' × ' + bodies.length)
    if (clip.op === 'cut') setClip(null)
  }
  const pushUndo = (label: string, reverse: any) => setUndoStack(u => [...u.slice(-19), { label, reverse }])
  const doUndo = async () => {
    const last = undoStack[undoStack.length - 1]
    if (!last) return
    setUndoStack(u => u.slice(0, -1))
    if (Array.isArray(last.reverse)) await proposeFsMany(last.reverse, t('fsUndo') + ' × ' + last.reverse.length)
    else await proposeFs(last.reverse)
  }
  useEffect(() => {
    if (view !== 'columns') return
    void get('/fs/list', { path: cwd }).then(v => setCols([{ path: cwd, entries: v?.entries ?? [], sel: null }])).catch(() => setCols([]))
  }, [view, cwd])

  const openEntry = useCallback(async (e: Entry) => {
    if (e.isDir) { void load(e.path); return }
    setPreviewName(e.name)
    setRecentFiles(r => { const n = [e.path, ...r.filter(x => x !== e.path)].slice(0, 12); saveLS('recentFiles', n); return n })
    const kind = detectKind(e.name)
    if (kind === 'zip') {
      try { setPreview({ kind: 'zip', entries: (await get('/fs/zip', { path: e.path })).entries, zipPath: e.path }) } catch (er) { setErr(errorMessage(er)) }
      return
    }
    if (kind === 'pdf') {
      try {
        const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs')
        const workerText: any = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs')
        pdfjs.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([workerText.default ?? workerText], { type: 'text/javascript' }))
        const doc = await pdfjs.getDocument({ url: streamUrl(e.path), isEvalSupported: false }).promise
        const page = await doc.getPage(1)
        const viewport = page.getViewport({ scale: 1.4 })
        const canvas = document.createElement('canvas')
        canvas.width = viewport.width; canvas.height = viewport.height
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise
        setPreview({ kind: 'pdf', url: canvas.toDataURL('image/png'), pages: doc.numPages })
      } catch (er) { setPreview({ kind: 'unsupported', name: e.name, size: e.size, path: e.path, reason: 'pdf' }) }
      return
    }
    if (kind === 'tar') {
      try { setPreview({ kind: 'tar', entries: (await get('/fs/tar', { path: e.path })).entries, tarPath: e.path }) } catch (er) { setErr(friendly(er)) }
      return
    }
    if (kind === 'office-doc' || kind === 'office-sheet' || kind === 'office-slides') {
      try { setPreview(await get('/fs/office', { path: e.path })) } catch (er) { setPreview({ kind: 'unsupported', name: e.name, size: e.size, reason: 'office' }) }
      return
    }
    if (kind === 'unsupported') { setPreview({ kind: 'unsupported', name: e.name, size: e.size, path: e.path }); return }
    if (kind === 'font') { setPreview({ kind: 'font', url: streamUrl(e.path), name: e.name }); return }
    if (kind === 'notebook') {
      try {
        const pv = await get('/fs/preview', { path: e.path })
        const nb = JSON.parse(pv.text ?? '{}')
        setPreview({ kind: 'notebook', cells: (nb.cells ?? []).slice(0, 200) })
      } catch (er) { setErr(friendly(er)) }
      return
    }
    if (['image', 'audio', 'video'].includes(kind)) {
      setPreview({ kind, url: streamUrl(e.path), size: e.size, path: e.path })
      return
    }
    try {
      const pv = await get('/fs/preview', { path: e.path })
      if (pv.tooLarge || pv.kind === 'binary') { setPreview({ kind: 'binary', size: pv.size, mime: pv.mime }); return }
      setPreview({ kind, text: pv.text, size: pv.size })
    } catch (er) { setErr(errorMessage(er)) }
  }, [load])

  const doSearch = useCallback(async () => {
    if (query.trim().length < 2) { setHits(null); return }
    try {
      if (contentMode) {
        const g = await get('/fs/grep', { query: query.trim(), root: cwd, limit: 100 })
        setGrepHits(g?.hits ?? []); setHits(null); setErr(null)
        return
      }
      setGrepHits([])
      const v = await get('/fs/search2', { query: query.trim(), root: cwd, limit: 200, kind: fltKind || undefined, minSize: fltMin ? Number(fltMin) * 1048576 : undefined, sinceDays: fltDays ? Number(fltDays) : undefined, regex: fltRegex ? 1 : undefined })
      setHits(v?.hits ?? []); setErr(null)
      setRecentQ(r => { const n = [query.trim(), ...r.filter(x => x !== query.trim())].slice(0, 6); saveLS('rq', n); return n })
    } catch (e) { setErr(errorMessage(e)) }
  }, [query, cwd, fltKind, fltMin, fltDays, fltRegex, contentMode])

  const friendly = (e: unknown): string => {
    const msg = errorMessage(e)
    if (/fs-io|not-found|No such file|ENOENT/i.test(msg)) return t('fsNotFound')
    if (/access|permission|EACCES|EPERM/i.test(msg)) return t('fsAccessDenied')
    if (/fs-exists|exists/i.test(msg)) return t('fsExists')
    if (/fs-too-large|too large/i.test(msg)) return t('fsTooLarge')
    if (/fs-unsupported|unsupported/i.test(msg)) return t('fsUnsupported')
    return msg
  }
  const proposeFs = async (body: any) => {
    setBusy(true); setErr(null)
    try { const p = await post('/fs/propose', body); setConfirm({ nonces: [p.nonce], summary: p.summary, op: body.op, meta: body }) }
    catch (e) { setErr(friendly(e)) }
    finally { setBusy(false) }
  }
  const proposeFsMany = async (bodies: any[], summary: string) => {
    setBusy(true); setErr(null)
    try {
      const nonces: string[] = []
      for (const b of bodies) { const p = await post('/fs/propose', b); nonces.push(p.nonce) }
      setConfirm({ nonces, summary, op: bodies[0]?.op, meta: bodies })
    } catch (e) { setErr(friendly(e)) }
    finally { setBusy(false) }
  }
  const doConfirm = async () => {
    if (!confirm) return
    setBusy(true)
    try {
      for (const n of confirm.nonces) await post('/fs/confirm', { nonce: n })
      const metas = (Array.isArray(confirm.meta) ? confirm.meta : [confirm.meta]).filter(Boolean)
      const revs = metas.map((m: any) => {
        if (m.op === 'rename' || m.op === 'move') return { op: m.op, from: m.to, to: m.from }
        if (m.op === 'copy') return { op: 'delete', paths: [m.to] }
        if (m.op === 'mkdir') return { op: 'delete', paths: [m.path] }
        return null
      }).filter(Boolean)
      if (revs.length === 1) pushUndo(confirm.op ?? 'op', revs[0])
      else if (revs.length > 1) pushUndo(confirm.op ?? 'op', revs)
      setNotice(confirm.op === 'open' ? t('fsOpenedSystem') : confirm.op === 'reveal' ? t('fsRevealed') : t('fsDone')); setConfirm(null); setSel(new Set()); setMoveTarget(null); setNewFolder(false); setRenaming(null); await load(cwd)
    }
    catch (e) { setErr(friendly(e)); setConfirm(null) }
    finally { setBusy(false) }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const inInput = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
      if (e.key === '/' && !inInput) { e.preventDefault(); searchRef.current?.focus(); return }
      if (e.key === 'Escape') { setMenu(null); setLightbox(null); setPreview(null); setConfirm(null); setHits(null); setDiffRes(null); setShelfOpen(false); setJumpOpen(false); return }
      if (inInput) return
      const list = visible(hits ?? entries)
      if (e.key === 'ArrowDown') { e.preventDefault(); setCursor(c => Math.min(list.length - 1, c + 1)) }
      if (e.key === 'ArrowUp') { e.preventDefault(); setCursor(c => Math.max(0, c - 1)) }
      if (e.key === 'Enter' && list[cursor]) {
        const en = list[cursor]
        if (en.isDir) void load(en.path)
        else void proposeFs({ op: 'open', path: en.path })
      }
      if (e.key === ' ' && list[cursor]) {
        e.preventDefault()
        const entry = list[cursor]
        if (entry.isDir) {
          setPreviewName(entry.name)
          void get('/fs/info', { path: entry.path }).then(v => setPreview({ kind: 'info', ...v })).catch(er => setErr(friendly(er)))
        } else void openEntry(entry)
      }
      if (e.key === 'Backspace') { e.preventDefault(); void load(parentOf(cwd)) }
      if (e.key === 'F2' && list[cursor]) { setRenaming(list[cursor].path); setRenameVal(list[cursor].name) }
      if ((e.metaKey || e.ctrlKey) && e.key === 'n') { e.preventDefault(); setNewFolder(true) }
      if ((e.metaKey || e.ctrlKey) && e.key === 'f') { e.preventDefault(); searchRef.current?.focus() }
      if ((e.metaKey || e.ctrlKey) && e.key === 'b') { e.preventDefault(); setSideCollapsed(c => { saveLS('sideCollapsed', !c); return !c }) }
      if ((e.metaKey || e.ctrlKey) && e.key === 'z') { e.preventDefault(); void doUndo() }
      if ((e.metaKey || e.ctrlKey) && e.key === 'c' && sel.size) { setClip({ op: 'copy', paths: [...sel] }); setNotice(t('fsCopiedClip')) }
      if ((e.metaKey || e.ctrlKey) && e.key === 'x' && sel.size) { setClip({ op: 'cut', paths: [...sel] }); setNotice(t('fsCutClip')) }
      if ((e.metaKey || e.ctrlKey) && e.key === 'v') { e.preventDefault(); void pasteClip() }
      if (e.key === 'Delete' && sel.size) { void proposeFs({ op: 'trash', paths: [...sel] }) }
      if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); goBack() }
      if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); goFwd() }
      if ((e.metaKey || e.ctrlKey) && ['1', '2', '3', '4'].includes(e.key)) { e.preventDefault(); const v = (['list', 'grid', 'columns', 'gallery'] as const)[Number(e.key) - 1]; setView(v); saveLS('view', v) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [entries, hits, cursor, cwd, openEntry, load])
  useEffect(() => { if (!notice) return; const id = setTimeout(() => setNotice(null), 3000); return () => clearTimeout(id) }, [notice])
  useEffect(() => {
    if (preview?.kind !== 'markdown' || !rendered) return
    const root = document.querySelector('.p-md')
    if (!root) return
    let live = true
    root.querySelectorAll('img').forEach(img => {
      const src = img.getAttribute('src') ?? ''
      if (!src.includes('/api/fs/raw?path=')) return
      const path = decodeURIComponent(new URL(src, location.origin).searchParams.get('path') ?? '')
      void get('/fs/raw', { path }).then(r => { if (live) img.src = 'data:' + r.mime + ';base64,' + r.base64 }).catch(() => undefined)
    })
    return () => { live = false }
  }, [preview, rendered])

  const splitLive = useRef(split)
  const onSplitDown = (e: React.MouseEvent) => {
    dragRef.current = { x: e.clientX, w: split }
    const move = (ev: MouseEvent) => {
      if (!dragRef.current) return
      const w = Math.max(280, Math.min(720, dragRef.current.w + (dragRef.current.x - ev.clientX)))
      splitLive.current = w
      setSplit(w)
    }
    const up = () => { dragRef.current = null; saveLS('split', splitLive.current); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up) }
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up)
  }

  const sorted = useMemo(() => {
    const es = visible(hits ?? entries)
    const cmp = (a: Entry, b: Entry) => {
      if (foldersFirst && a.isDir !== b.isDir) return a.isDir ? -1 : 1
      let r = 0
      if (sortKey === 'name') r = a.name.localeCompare(b.name)
      else if (sortKey === 'size') r = a.size - b.size
      else if (sortKey === 'mtime') r = a.mtimeSecs - b.mtimeSecs
      else r = (a.isDir ? '0' : a.ext || 'zzz').localeCompare(b.isDir ? '0' : b.ext || 'zzz') || a.name.localeCompare(b.name)
      return r * sortDir
    }
    const out = [...es].sort(cmp)
    if (groupBy === 'kind') {
      const buckets: Record<string, Entry[]> = {}
      for (const e of out) { const g = e.isDir ? t('fsFolder') : (kindClass(e) || 'file'); (buckets[g] = buckets[g] ?? []).push(e) }
      return Object.entries(buckets).flatMap(([g, ls]) => [{ name: g, path: '__group__' + g, isDir: false, size: 0, mtimeSecs: 0, ext: '', grp: g } as any, ...ls])
    }
    return out
  }, [entries, hits, showHidden, sortKey, sortDir, groupBy, foldersFirst])
  const list = archive ? archiveEntries : sorted
  const selEntries = entries.filter(e => sel.has(e.path))
  const selSize = selEntries.reduce((a, e) => a + (e.isDir ? 0 : e.size), 0)
  const crumbs = cwd.split(/[\\/]/).filter(Boolean)

  const previewBody = () => {
    if (!preview) return null
    if (preview.kind === 'markdown') {
      if (!rendered) return <pre className="p-pre">{preview.text}</pre>
      const html = DOMPurify.sanitize(marked.parse(preview.text ?? '') as string)
        .replace(/src="(?!https?:|data:|\/)([^"]+)"/g, (_m, rel: string) => 'src="/pulse-plugin/api/fs/raw?path=' + encodeURIComponent(joinPath(cwd, rel)) + '"')
      return <div className="p-md" dangerouslySetInnerHTML={{ __html: html }} />
    }
    if (preview.kind === 'html') return rendered
      ? <iframe className="p-iframe" sandbox="" srcDoc={preview.text} title="preview" />
      : <pre className="p-pre">{preview.text}</pre>
    if (preview.kind === 'unsupported') return (
      <div className="p-note" style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
        <span>{preview.reason === 'codec' ? t('fsCodec') : t('fsUnsupported')} · {preview.name}{preview.size ? ' · ' + fmtSize(preview.size) : ''}</span>
        <button className="p-btn" onClick={() => void proposeFs({ op: 'open', path: preview.path ?? joinPath(cwd, preview.name) })}>{t('fsOpenSystem')}</button>
      </div>
    )
    if (preview.kind === 'office-doc') return <iframe className="p-iframe" sandbox="" srcDoc={DOMPurify.sanitize(preview.html ?? '')} title="docx" />
    if (preview.kind === 'office-sheet') {
      const sheets = preview.sheets ?? []
      const sh = sheets[Math.min(sheetIdx, sheets.length - 1)]
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, height: '100%' }}>
          <span className="p-seg" style={{ flex: 'none', overflowX: 'auto' }}>{sheets.map((s: any, i: number) => <button key={s.name} className={i === sheetIdx ? 'on' : ''} onClick={() => setSheetIdx(i)}>{s.name}</button>)}</span>
          <div style={{ overflow: 'auto' }}>
            <table className="p-table"><tbody>{(sh?.rows ?? []).map((r: string[], i: number) => <tr key={i}>{r.map((c: string, j: number) => i === 0 ? <th key={j}>{c}</th> : <td key={j}>{c}</td>)}</tr>)}</tbody></table>
          </div>
        </div>
      )
    }
    if (preview.kind === 'office-slides') {
      const slides = preview.slides ?? []
      const sl = slides[Math.min(slideIdx, slides.length - 1)]
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, height: '100%' }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flex: 'none' }}>
            <button className="p-btn mini" disabled={slideIdx === 0} onClick={() => setSlideIdx(i => Math.max(0, i - 1))}>←</button>
            <span className="p-note">{t('fsSlide')} {slideIdx + 1} / {slides.length}</span>
            <button className="p-btn mini" disabled={slideIdx >= slides.length - 1} onClick={() => setSlideIdx(i => Math.min(slides.length - 1, i + 1))}>→</button>
          </div>
          <div style={{ overflow: 'auto', border: '0.5px solid var(--dsw-alias-border-l2, #e1e5ee)', borderRadius: 10, padding: 14, background: 'var(--dsw-alias-bg-module-platform, #fff)' }}>
            {(sl?.texts ?? []).map((tx: string, i: number) => <div key={i} style={{ fontSize: i === 0 ? 18 : 13, fontWeight: i === 0 ? 600 : 400, margin: '6px 0' }}>{tx}</div>)}
            {(sl?.images ?? []).map((u: string, i: number) => <img key={i} src={u} alt="" style={{ maxWidth: '100%', borderRadius: 6, margin: '6px 0' }} />)}
          </div>
        </div>
      )
    }
    if (preview.kind === 'tar') return (
      <table className="p-table"><thead><tr><th>{t('fsName')}</th><th className="n">{t('size')}</th></tr></thead>
        <tbody>{(preview.entries ?? []).map((z: any) => (
          <tr key={z.name} onClick={async () => {
            if (z.isDir) return
            try {
              const ze = await get('/fs/tarentry', { path: preview.tarPath, entry: z.name })
              const k = detectKind(z.name)
              setPreviewName(z.name)
              if (ze.kind === 'binary') setPreview({ kind: 'unsupported', name: z.name, size: ze.size })
              else setPreview({ kind: k, text: ze.text, size: ze.size })
            } catch (er) { setErr(friendly(er)) }
          }}><td className="nm">{z.name}</td><td className="n">{z.isDir ? '—' : fmtSize(z.size)}</td></tr>
        ))}</tbody></table>
    )
    if (preview.kind === 'notebook') return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {(preview.cells ?? []).map((c: any, i: number) => (
          <div key={i} style={{ border: '0.5px solid var(--dsw-alias-border-l2, #e1e5ee)', borderRadius: 8, padding: 10 }}>
            <div className="p-lab">{c.cell_type}</div>
            {c.cell_type === 'markdown'
              ? <div className="p-md" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(marked.parse((c.source ?? []).join('')) as string) }} />
              : <pre className="p-pre">{(c.source ?? []).join('')}</pre>}
            {(c.outputs ?? []).map((o: any, j: number) => <pre key={j} className="p-pre" style={{ marginTop: 6, color: 'var(--dsw-alias-label-secondary, #81858c)' }}>{Array.isArray(o.text) ? o.text.join('') : Array.isArray(o.data?.['text/plain']) ? o.data['text/plain'].join('') : String(o.text ?? '')}</pre>)}
          </div>
        ))}
      </div>
    )
    if (preview.kind === 'font') return <FontPreview url={preview.url} name={preview.name} />
    if (preview.kind === 'image') return <img className="p-img" src={preview.url} alt={previewName} style={{ cursor: 'zoom-in' }} onClick={() => setLightbox(preview.url)} onError={() => setPreview({ kind: 'unsupported', name: previewName, reason: 'codec' })} />
    if (preview.kind === 'audio') return <audio controls src={preview.url} style={{ width: '100%' }} onError={() => setPreview({ kind: 'unsupported', name: previewName, reason: 'codec' })} />
    if (preview.kind === 'video') return <video controls src={preview.url} style={{ width: '100%', maxHeight: '70%' }} onError={() => setPreview({ kind: 'unsupported', name: previewName, reason: 'codec' })} />
    if (preview.kind === 'pdf') return <div style={{ overflow: 'auto' }}><img className="p-img" src={preview.url} alt={previewName} /><div className="p-note">{preview.pages} pages · page 1</div></div>
    if (preview.kind === 'zip') return (
      <table className="p-table"><thead><tr><th>{t('fsName')}</th><th className="n">{t('size')}</th></tr></thead>
        <tbody>{preview.entries.map((z: any) => (
          <tr key={z.name} onClick={async () => {
            if (z.isDir) return
            try {
              const ze = await get('/fs/zipentry', { path: preview.zipPath, entry: z.name })
              const k = detectKind(z.name)
              setPreviewName(z.name)
              if (ze.kind === 'binary') setPreview({ kind: ['image', 'audio', 'video'].includes(k) ? k : 'binary', url: 'data:application/octet-stream;base64,' + ze.base64, size: ze.size, zipPath: preview.zipPath, entries: preview.entries })
              else setPreview({ kind: k, text: ze.text, size: ze.size, zipPath: preview.zipPath, entries: preview.entries })
            } catch (er) { setErr(errorMessage(er)) }
          }}><td className="nm">{z.name}</td><td className="n">{z.isDir ? '—' : fmtSize(z.size)}</td></tr>
        ))}</tbody></table>
    )
    if (preview.kind === 'csv') {
      const rows = parseCsv(preview.text ?? '')
      return <table className="p-table"><thead><tr>{(rows[0] ?? []).map((h: string, i: number) => <th key={i}>{h}</th>)}</tr></thead><tbody>{rows.slice(1, 200).map((r: string[], i: number) => <tr key={i}>{r.map((c: string, j: number) => <td key={j}>{c}</td>)}</tr>)}</tbody></table>
    }
    if (preview.kind === 'json') return <pre className="p-pre">{prettyJson(preview.text ?? '') ?? preview.text}</pre>
    if (preview.kind === 'info') return (
      <div className="p-info">
        <div className="p-info-row"><span>{t('fsName')}</span><b>{preview.name}</b></div>
        <div className="p-info-row"><span>{t('path')}</span><b className="p-mono">{preview.path}</b></div>
        <div className="p-info-row"><span>{t('fsInfo')}</span><b>{preview.isDir ? t('fsFolder') : (preview.ext || t('fsFile'))}</b></div>
        {preview.isDir ? <div className="p-info-row"><span>{t('fsItems')}</span><b>{t('fsItemsN').replace('{n}', String(preview.items))}{preview.truncated ? '+' : ''}</b></div> : null}
        <div className="p-info-row"><span>{t('fsTotalSize')}</span><b>{fmtSize(preview.totalBytes ?? preview.size ?? 0)}</b></div>

        <div className="p-info-row"><span>{t('fsModified')}</span><b>{relTime(preview.mtimeSecs)}</b></div>
        {preview.readonly ? <div className="p-info-row"><span>{t('fsReadonly')}</span><b>✓</b></div> : null}
      </div>
    )
    if (preview.kind === 'binary') return <div className="p-note">{t('fsBinary')} · {fmtSize(preview.size ?? 0)}</div>
    const lines = (preview.text ?? '').split('\n')
    return <pre className="p-pre p-code">{lines.map((l: string, i: number) => <span key={i} className="p-line"><span className="p-ln">{i + 1}</span>{l}</span>)}</pre>
  }

  return (
    <div className={'p-panel' + (compact ? ' compact' : '')}>
      <div className="p-head">
        <h1><FilesIcon /> {t('fsTitle')}</h1>
        <span className="sp" />
        <button className="p-btn" onClick={() => setNewFolder(true)}>{t('fsNewFolder')}</button>
        <button className="p-btn" onClick={() => void load(cwd)}>{t('refresh')}</button>
      </div>
      <div className="p-tabbar">
        {tabs.map(tb => (
          <span key={tb.id} className={'p-tabitem' + (tb.id === activeTab ? ' on' : '')} onClick={() => { setActiveTab(tb.id); saveLS('activeTab', tb.id); void load(tb.path || cwd) }} onDoubleClick={() => { const n = prompt(t('fsTabName'), tb.path.split(/[\\/]/).pop() ?? ''); if (n) setTabs(ts => { const m = ts.map(x => x.id === tb.id ? { ...x, path: x.path, name: n } as any : x); saveLS('tabs', m); return m }) }}>
            {tb.pinned ? '📌' : ''}{(tb as any).name ?? (tb.path ? tb.path.split(/[\\/]/).pop() : t('fsHome'))}
            {!tb.pinned ? <button className="p-tabx" onClick={ev => { ev.stopPropagation(); closeTab(tb.id) }}>×</button> : null}
            <button className="p-tabx" onClick={ev => { ev.stopPropagation(); setTabs(ts => { const m = ts.map(x => x.id === tb.id ? { ...x, pinned: !x.pinned } : x); saveLS('tabs', m); return m }) }}>{tb.pinned ? '○' : '📌'}</button>
          </span>
        ))}
        <button className="p-btn mini" onClick={() => openTab(cwd)}>+</button>
        <span style={{ flex: 1 }} />
        <button className={'p-btn mini' + (dual ? ' primary' : '')} onClick={() => { setDual(!dual); saveLS('dual', !dual); if (!dual) void load2(cwd) }}>{t('fsDual')}</button>
        {dual ? <button className={'p-btn mini' + (syncBrowse ? ' primary' : '')} onClick={() => { setSyncBrowse(!syncBrowse); saveLS('syncBrowse', !syncBrowse) }}>{t('fsSync')}</button> : null}
        {dual ? <button className="p-btn mini" onClick={() => void get('/fs/diff', { a: cwd, b: cwd2 }).then(setDiffRes).catch(() => setDiffRes(null))}>{t('fsCompare')}</button> : null}
        <button className={'p-btn mini' + (shelf.length ? ' primary' : '')} onClick={() => setShelfOpen(!shelfOpen)}>{t('fsShelf')} {shelf.length || ''}</button>
      </div>
      <div className="p-cmdbar">
        <button className="p-btn mini" disabled={histIdx <= 0} onClick={goBack}>←</button>
        <button className="p-btn mini" disabled={histIdx >= hist.length - 1} onClick={goFwd}>→</button>
        <button className="p-btn mini" onClick={() => void load(parentOf(cwd))}>↑</button>
        <button className={'p-btn mini' + (home ? ' primary' : '')} onClick={() => { setHome(true); setHits(null) }}>⌂</button>
        <button className="p-btn mini" onClick={() => setJumpOpen(true)}>›</button>
        <input ref={addrRef} className="p-addr" value={addr} onChange={e => setAddr(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void load(addr) }} />
        <button className="p-btn mini" onClick={() => void load(addr)}>{t('fsGo')}</button>
        <span className="p-search" style={{ flex: '0 0 180px' }}>⌕<input ref={searchRef} list="pulse-recent-q" placeholder={t('fsSearchPlaceholder')} value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void doSearch() }} /></span>
        <span className="sp" />
        <span className="p-seg">
          <button className={compact ? '' : 'on'} onClick={() => { setCompact(false); saveLS('compact', false) }}>{t('comfort')}</button>
          <button className={compact ? 'on' : ''} onClick={() => { setCompact(true); saveLS('compact', true) }}>{t('compact')}</button>
        </span>
        <button className={'p-btn' + (showHidden ? ' primary' : '')} onClick={() => { setShowHidden(!showHidden); saveLS('hidden', !showHidden) }}>{t('fsHidden')}</button>
        <button className={'p-btn' + (showFilters ? ' primary' : '')} onClick={() => setShowFilters(!showFilters)}>{t('fsFilters')}</button>
        <button className="p-btn mini" onClick={() => void proposeFs({ op: 'terminal', path: cwd })}>{t('fsTerminal')}</button>
        <button className="p-btn mini" onClick={() => setPrefsOpen(!prefsOpen)}>{t('fsPrefs')}</button>
        {sel.size >= 2 ? <button className="p-btn mini primary" onClick={() => setBatchOpen(true)}>{t('fsBatchRename')} ({sel.size})</button> : null}
        {clip ? <button className="p-btn mini primary" onClick={() => void pasteClip()}>{t('fsPaste')} ({clip.paths.length})</button> : null}
        {undoStack.length ? <button className="p-btn mini" onClick={() => void doUndo()}>{t('fsUndo')}</button> : null}
        <select className="p-select" style={{ height: 24, fontSize: 11 }} value={sortKey} onChange={e => setSortKey(e.target.value as any)}>
          <option value="name">{t('fsName')}</option><option value="size">{t('size')}</option><option value="mtime">{t('fsModified')}</option><option value="kind">{t('fsInfo')}</option>
        </select>
        <button className="p-btn mini" onClick={() => setSortDir(d => (d === 1 ? -1 : 1))}>{sortDir === 1 ? '↑' : '↓'}</button>
        <span className="p-seg">
          <button className={groupBy === 'none' ? 'on' : ''} onClick={() => setGroupBy('none')}>{t('flat')}</button>
          <button className={groupBy === 'kind' ? 'on' : ''} onClick={() => setGroupBy('kind')}>{t('grp')}</button>
        </span>
        <span className="p-seg">
          <button className={view === 'list' ? 'on' : ''} onClick={() => { setView('list'); saveLS('view', 'list') }}>{t('fsViewList')}</button>
          <button className={view === 'grid' ? 'on' : ''} onClick={() => { setView('grid'); saveLS('view', 'grid') }}>{t('fsGrid')}</button>
          <button className={view === 'columns' ? 'on' : ''} onClick={() => { setView('columns'); saveLS('view', 'columns') }}>{t('fsViewColumns')}</button>
          <button className={view === 'gallery' ? 'on' : ''} onClick={() => { setView('gallery'); saveLS('view', 'gallery') }}>{t('fsViewGallery')}</button>
        </span>
      </div>
      {err ? <div className="p-error">{err}</div> : null}
      {notice ? <div className="p-success">{notice}</div> : null}
      {showFilters ? (
        <div className="p-batch">
          <select className="p-select" style={{ height: 22, fontSize: 11 }} value={fltKind} onChange={e => setFltKind(e.target.value)}>
            <option value="">{t('fsAllKinds')}</option><option value="dir">{t('fsFolder')}</option><option value="image">image</option><option value="video">video</option><option value="audio">audio</option><option value="doc">doc</option><option value="archive">archive</option><option value="code">code</option>
          </select>
          <input className="p-addr" style={{ flex: '0 0 90px', height: 22, fontSize: 11 }} placeholder={t('fsMinSize')} value={fltMin} onChange={e => setFltMin(e.target.value)} />
          <input className="p-addr" style={{ flex: '0 0 90px', height: 22, fontSize: 11 }} placeholder={t('fsWithinDays')} value={fltDays} onChange={e => setFltDays(e.target.value)} />
          <label className="p-note" style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><input type="checkbox" className="p-check" checked={fltRegex} onChange={e => setFltRegex(e.target.checked)} />regex</label>
          <label className="p-note" style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><input type="checkbox" className="p-check" checked={contentMode} onChange={e => setContentMode(e.target.checked)} />{t('fsContent')}</label>
          <button className="p-btn mini primary" onClick={() => void doSearch()}>{t('apply')}</button>
        </div>
      ) : null}
      {archive ? (
        <div className="p-batch">
          <span className="p-tag">{archive.kind.toUpperCase()}</span>
          <span className="p-mono" style={{ fontSize: 11 }}>{archive.path}{archive.inner ? ' › ' + archive.inner : ''}</span>
          <button className="p-btn mini" onClick={() => { if (archive.inner) void openArchive(archive.path, archive.kind, archive.inner.split('/').slice(0, -1).join('/')); else setArchive(null) }}>{t('fsUpArchive')}</button>
          <button className="p-btn mini" onClick={() => setArchive(null)}>{t('fsExitArchive')}</button>
        </div>
      ) : null}
      <div className="p-crumbs">
        {crumbs.map((c, i) => (
          <span key={i}>
            <button className="p-crumb" onClick={() => void load('/' + crumbs.slice(0, i + 1).join('/'))}>{c}</button>
            {i < crumbs.length - 1 ? <span className="p-crumbsep">/</span> : null}
          </span>
        ))}
        {hits ? <span className="p-note" style={{ marginLeft: 10 }}>{t('fsBrowseHit').replace('{n}', String(hits.length))} <button className="p-btn mini" onClick={() => { setHits(null); setQuery('') }}>{t('fsClear')}</button></span> : null}
      </div>
      {newFolder ? (
        <div className="p-batch"><input className="p-addr" style={{ flex: 1 }} autoFocus placeholder={t('fsNewFolder')} value={newName} onChange={e => setNewName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && newName) void proposeFs({ op: 'mkdir', path: joinPath(cwd, newName) }) }} />
          <button className="p-btn mini primary" disabled={!newName || busy} onClick={() => void proposeFs({ op: 'mkdir', path: joinPath(cwd, newName) })}>{t('confirm')}</button>
          <button className="p-btn mini" onClick={() => setNewFolder(false)}>{t('cancel')}</button></div>
      ) : null}
      {sel.size > 0 ? (
        <div className="p-batch">
          <span>{t('selectedN').replace('{n}', String(sel.size))} · {fmtSize(selSize)}</span>
          <button className="p-btn mini" disabled={busy} onClick={() => { setMoveTarget('copy'); setMoveVal(cwd) }}>{t('fsCopyTo')}</button>
          <button className="p-btn mini" disabled={busy} onClick={() => { setMoveTarget('move'); setMoveVal(cwd) }}>{t('fsMoveTo')}</button>
          <button className="p-btn mini danger" disabled={busy} onClick={() => void proposeFs({ op: 'trash', paths: [...sel] })}>{t('fsTrash')}</button>
          <button className="p-btn mini" onClick={() => setSel(new Set())}>{t('cancel')}</button>
        </div>
      ) : null}
      {moveTarget ? (
        <div className="p-batch"><span>{moveTarget === 'copy' ? t('fsCopyTo') : t('fsMoveTo')}</span>
          <input className="p-addr" style={{ flex: 1 }} autoFocus value={moveVal} onChange={e => setMoveVal(e.target.value)} />
          <button className="p-btn mini primary" disabled={busy || !moveVal || selEntries.length === 0} onClick={() => { void proposeFsMany(selEntries.map(e => ({ op: moveTarget, from: e.path, to: joinPath(moveVal, e.name) })), (moveTarget === 'copy' ? t('fsCopyTo') : t('fsMoveTo')) + ' × ' + selEntries.length + ': ' + selEntries.map(e => e.name).join(', ')) }}>{t('confirm')}</button>
          <button className="p-btn mini" onClick={() => setMoveTarget(null)}>{t('cancel')}</button></div>
      ) : null}
      {prefsOpen ? (
        <div className="p-batch">
          <span className="p-note">{t('fsUnits')}</span>
          <span className="p-seg"><button className={units === 'KiB' ? 'on' : ''} onClick={() => { setUnits('KiB'); saveLS('units', 'KiB') }}>KiB</button><button className={units === 'KB' ? 'on' : ''} onClick={() => { setUnits('KB'); saveLS('units', 'KB') }}>KB</button></span>
          <label className="p-note" style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><input type="checkbox" className="p-check" checked={dateAbs} onChange={e => { setDateAbs(e.target.checked); saveLS('dateAbs', e.target.checked) }} />{t('fsAbsDate')}</label>
          <button className="p-btn mini" onClick={() => { setColW({}); saveLS('colW', {}) }}>{t('fsResetCols')}</button>
        </div>
      ) : null}
      {grepHits.length ? (
        <div className="p-card" style={{ margin: '0 12px 8px' }}>
          <div className="p-lab">{t('fsContent')} · {grepHits.length}</div>
          {grepHits.slice(0, 40).map((h: any, i: number) => (
            <div key={i} className="p-shelfrow"><button className="p-place" style={{ flex: 1, textAlign: 'left' }} onClick={() => { const parent = h.path.split(/[\\/]/).slice(0, -1).join('/') || '/'; void load(parent) }}>{h.path.split(/[\\/]/).pop()}:{h.line}</button><span className="p-mono" style={{ fontSize: 10, flex: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h.text}</span></div>
          ))}
        </div>
      ) : null}
      {batchOpen ? (
        <div className="p-modal-mask" onClick={() => setBatchOpen(false)}>
          <div className="p-modal" onClick={ev => ev.stopPropagation()}>
            <div className="p-lab">{t('fsBatchRename')} · {sel.size}</div>
            <span className="p-seg">
              {(['prefix', 'suffix', 'replace', 'seq'] as const).map(m => <button key={m} className={batchMode === m ? 'on' : ''} onClick={() => setBatchMode(m)}>{t('batch_' + m)}</button>)}
            </span>
            <input className="p-addr" placeholder={batchMode === 'replace' ? t('batchFind') : t('batchText')} value={batchA} onChange={e => setBatchA(e.target.value)} />
            {batchMode === 'replace' ? <input className="p-addr" placeholder={t('batchReplace')} value={batchB} onChange={e => setBatchB(e.target.value)} /> : null}
            <div className="p-scroll" style={{ maxHeight: 180 }}>
              {[...sel].slice(0, 30).map((p, i) => {
                const old = p.split(/[\\/]/).pop() ?? ''
                const ext = old.includes('.') ? '.' + old.split('.').pop() : ''
                const base = ext ? old.slice(0, -ext.length) : old
                const nu = batchMode === 'prefix' ? batchA + old : batchMode === 'suffix' ? base + batchA + ext : batchMode === 'replace' ? old.split(batchA).join(batchB) : String(i + 1).padStart(3, '0') + ext
                return <div key={p} className="p-mono" style={{ fontSize: 10 }}>{old} → {nu}</div>
              })}
            </div>
            <div className="p-modal-actions">
              <button className="p-btn" onClick={() => setBatchOpen(false)}>{t('close')}</button>
              <button className="p-btn primary" onClick={() => {
                const bodies = [...sel].map((p, i) => {
                  const old = p.split(/[\\/]/).pop() ?? ''
                  const ext = old.includes('.') ? '.' + old.split('.').pop() : ''
                  const base = ext ? old.slice(0, -ext.length) : old
                  const nu = batchMode === 'prefix' ? batchA + old : batchMode === 'suffix' ? base + batchA + ext : batchMode === 'replace' ? old.split(batchA).join(batchB) : String(i + 1).padStart(3, '0') + ext
                  return { op: 'rename', from: p, to: joinPath(p.split(/[\\/]/).slice(0, -1).join('/') || '/', nu) }
                })
                setBatchOpen(false)
                void proposeFsMany(bodies, t('fsBatchRename') + ' × ' + bodies.length)
              }}>{t('apply')}</button>
            </div>
          </div>
        </div>
      ) : null}
      {home ? (
        <div className="p-scroll" style={{ padding: '14px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="p-card">
            <div className="p-lab">{t('fsFavorites')}</div>
            <div className="p-grid">{favorites.map(f => <button key={f} className="p-gtile file" onClick={() => void load(f)}><span className="p-gicon p-kind dir"><GridIcon kind="dir" /></span><span className="p-gname">{f.split(/[\\/]/).pop()}</span></button>)}
              <button className="p-gtile file" onClick={() => { const n = [...favorites.filter(x => x !== cwd), cwd]; setFavorites(n); saveLS('fav', n) }}><span className="p-gicon">+</span><span className="p-gname">{t('fsAddFav')}</span></button>
            </div>
          </div>
          <div className="p-card">
            <div className="p-lab">{t('fsDrives')}</div>
            <div className="p-grid">{drives.map(d => <button key={d.path} className="p-gtile file" onClick={() => void load(d.path)}><span className="p-gicon p-kind dir"><GridIcon kind="dir" /></span><span className="p-gname">{d.name}</span></button>)}</div>
          </div>
          <div className="p-card">
            <div className="p-lab">{t('fsRecentFiles')}</div>
            {recentFiles.length === 0 ? <div className="p-note">{t('fsEmpty')}</div> : recentFiles.map(f => <div key={f}><button className="p-place" style={{ width: '100%' }} onClick={() => { const parent = f.split(/[\\/]/).slice(0, -1).join('/') || '/'; void load(parent).then(() => { const en = entries.find(x => x.path === f); if (en) void openEntry(en) }) }}>{f}</button></div>)}
          </div>
        </div>
      ) : null}
      {jumpOpen ? (
        <div className="p-menu-mask" onClick={() => setJumpOpen(false)}>
          <div className="p-menu" style={{ left: 240, top: 90 }} onClick={ev => ev.stopPropagation()}>
            {places ? <button onClick={() => { setJumpOpen(false); void load(places.home) }}>{t('fsHome')}</button> : null}
            {places ? ['desktop', 'documents', 'downloads'].map(k => <button key={k} onClick={() => { setJumpOpen(false); void load(places[k]) }}>{k[0].toUpperCase() + k.slice(1)}</button>) : null}
            {drives.map(d => <button key={d.path} onClick={() => { setJumpOpen(false); void load(d.path) }}>{d.name}</button>)}
          </div>
        </div>
      ) : null}
      <div className="p-explorer" style={home ? { display: 'none' } : undefined}>
        <div className="p-places" style={sideCollapsed ? { display: 'none' } : { flexBasis: sideWidth }}>
          <div className="p-lab">{t('fsPlaces')}</div>
          {places ? (
            <button className={'p-place' + (cwd === places.root ? ' on' : '')} onClick={() => void load(places.root)}>{t('fsRoot')}</button>
          ) : null}
          {places ? ['desktop', 'documents', 'downloads'].map(k => (
            <button key={k} className={'p-place' + (cwd === places[k] ? ' on' : '')} onClick={() => void load(places[k])}>{k[0].toUpperCase() + k.slice(1)}</button>
          )) : null}
          <div className="p-lab" style={{ marginTop: 10 }}>{t('fsFavorites')}</div>
          {favorites.map(f => <button key={f} className={'p-place' + (cwd === f ? ' on' : '')} onClick={() => void load(f)}>{f.split(/[\\/]/).pop()}</button>)}
          <button className="p-place" onClick={() => { const n = [...favorites.filter(f => f !== cwd), cwd]; setFavorites(n); saveLS('fav', n) }}>+ {t('fsAddFav')}</button>
          <div className="p-lab" style={{ marginTop: 10 }}>{t('fsRecent')}</div>
          {recent.map(r => <button key={r} className={'p-place' + (cwd === r ? ' on' : '')} onClick={() => void load(r)}>{r.split(/[\\/]/).pop() || r}</button>)}
        </div>
        <div className="p-main">
          {view === 'columns' ? (
            <div className="p-cols">
              {cols.map((col, ci) => (
                <div className="p-col" key={col.path}>
                  {col.entries.map(e => (
                    <button key={e.path} className={'p-colitem' + (col.sel === e.path ? ' on' : '')} onClick={() => {
                      setCols(c => [...c.slice(0, ci), { ...col, sel: e.path }])
                      if (e.isDir) void get('/fs/list', { path: e.path }).then(v => setCols(c => [...c.slice(0, ci + 1), { path: e.path, entries: v?.entries ?? [], sel: null }]))
                      else void openEntry(e)
                    }}>{e.isDir ? '▸ ' : ''}{e.name}</button>
                  ))}
                </div>
              ))}
            </div>
          ) : view === 'grid' ? (
            <div className="p-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(' + iconSize + 'px, 1fr))' }} onWheel={e => { if (e.ctrlKey) { e.preventDefault(); setIconSize(s => { const n = Math.max(72, Math.min(220, s + (e.deltaY > 0 ? -12 : 12))); saveLS('iconSize', n); return n }) } }}>
              {list.map((e, i) => (
                <button key={e.path} className={'p-gtile file' + (i === cursor ? ' cur' : '') + (sel.has(e.path) ? ' sel' : '')} onClick={() => setCursor(i)} onDoubleClick={() => void openEntry(e)}>
                  <span className={'p-gicon p-kind ' + kindClass(e)}><GridIcon kind={gridKind(e)} /></span>
                  <span className="p-gname">{e.name}</span>
                  <span className="p-gsize">{e.isDir ? t('fsFolder') : fmtSize(e.size)}</span>
                </button>
              ))}
              {list.length === 0 ? <div className="p-note">{t('fsEmpty')}</div> : null}
            </div>
          ) : view === 'gallery' ? (
            <div className="p-gallery">
              {list.filter(e => !e.isDir && ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'].includes(e.ext)).map(e => (
                <GalleryTile key={e.path} entry={e} onOpen={() => void openEntry(e)} />
              ))}
              {list.filter(e => !e.isDir && ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'].includes(e.ext)).length === 0 ? <div className="p-note">{t('fsEmpty')}</div> : null}
            </div>
          ) : (
            <table className="p-table p-filetable">
              <thead><tr><th style={{ width: 28 }}><input type="checkbox" className="p-check" checked={sel.size > 0 && sel.size === entries.length} onChange={e => setSel(e.target.checked ? new Set(entries.map(x => x.path)) : new Set())} /></th><th style={colStyle('name')}>{t('fsName')}{dragHandle('name')}</th><th className="n" style={colStyle('size')}>{t('size')}{dragHandle('size')}</th><th className="n" style={colStyle('mtime')}>{t('fsModified')}{dragHandle('mtime')}</th><th className="n">{t('actions')}</th></tr></thead>
              <tbody>
                {list.map((e, i) => (
                  e.grp ? <tr key={e.path}><td colSpan={5} className="p-lab" style={{ padding: '6px 8px', background: 'color-mix(in srgb, var(--dsw-alias-label-primary, #0f1115) 3%, transparent)' }}>{e.grp}</td></tr> :
                  <tr key={e.path} draggable className={(sel.has(e.path) ? 'sel ' : '') + (i === cursor ? 'cur' : '') + (dragOver === e.path ? ' dragover' : '')} onDragStart={ev => { ev.dataTransfer.setData('text/pulse-paths', JSON.stringify(sel.has(e.path) ? [...sel] : [e.path])); ev.dataTransfer.effectAllowed = 'copyMove' }} onDragOver={ev => { if (e.isDir) { ev.preventDefault(); setDragOver(e.path); if (springRef.current) clearTimeout(springRef.current); springRef.current = setTimeout(() => { setDragOver(null); if (archive) void openArchive(archive.path, archive.kind, (archive.inner ? archive.inner + '/' : '') + e.name); else void load(e.path) }, 650) } }} onDragLeave={() => { setDragOver(null); if (springRef.current) clearTimeout(springRef.current) }} onDrop={ev => { ev.preventDefault(); setDragOver(null); if (springRef.current) clearTimeout(springRef.current); const paths = JSON.parse(ev.dataTransfer.getData('text/pulse-paths') || '[]'); if (!paths.length || !e.isDir) return; const bodies = paths.map((p: string) => ({ op: ev.altKey ? 'copy' : 'move', from: p, to: joinPath(e.path, p.split(/[\\/]/).pop() ?? '') })); void proposeFsMany(bodies, (ev.altKey ? t('fsCopyTo') : t('fsMoveTo')) + ' → ' + e.name) }} onDoubleClick={() => { if (archive) { if (e.isDir) void openArchive(archive.path, archive.kind, (archive.inner ? archive.inner + '/' : '') + e.name); else void openArchiveEntry(e) } else if (e.isDir) void load(e.path); else void proposeFs({ op: 'open', path: e.path }) }} onClick={() => { setCursor(i); if (archive) return; if (e.isDir) void load(e.path); else void openEntry(e) }} onContextMenu={ev => { ev.preventDefault(); setCursor(i); setMenu({ x: ev.clientX, y: ev.clientY, entry: e }) }}>
                    <td><input type="checkbox" className="p-check" checked={sel.has(e.path)} onChange={ev => { const n = new Set(sel); if (ev.target.checked) n.add(e.path); else n.delete(e.path); setSel(n) }} /></td>
                    <td className="nm">
                      {renaming === e.path ? (
                        <input className="p-addr" autoFocus value={renameVal} onChange={ev => setRenameVal(ev.target.value)} onKeyDown={ev => { if (ev.key === 'Enter') void proposeFs({ op: 'rename', from: e.path, to: joinPath(cwd, renameVal) }); if (ev.key === 'Escape') setRenaming(null) }} />
                      ) : (<span className="p-namecell"><span className={'p-kind ' + kindClass(e)}><GridIcon kind={gridKind(e)} /></span>{e.name}</span>)}
                    </td>
                    <td className="n">{e.isDir ? '—' : fmtSize(e.size)}</td>
                    <td className="n p-mono" style={{ fontSize: 10.5 }}>{relTime(e.mtimeSecs)}</td>
                    <td className="n p-rowacts">
                      {!e.isDir ? <button className="p-btn mini" onClick={() => void openEntry(e)}>{t('fsPreview')}</button> : null}
                      <button className="p-btn mini" onClick={() => { setRenaming(e.path); setRenameVal(e.name) }}>{t('fsRename')}</button>
                      <button className="p-btn mini" onClick={() => { void navigator.clipboard?.writeText(e.path); setNotice(t('pvCopied')) }}>{t('pvCopy')}</button>
                      <button className="p-btn mini danger" onClick={() => void proposeFs({ op: 'trash', paths: [e.path] })}>{t('fsTrash')}</button>
                    </td>
                  </tr>
                ))}
                {list.length === 0 ? <tr><td colSpan={5}><div className="p-empty"><GridIcon kind="dir" /><span className="t">{hits ? t('fsNoHits') : t('fsEmpty')}</span>{hits ? <button className="p-btn mini" onClick={() => { setHits(null); setQuery('') }}>{t('fsClear')}</button> : <button className="p-btn mini" onClick={() => setNewFolder(true)}>{t('fsNewFolder')}</button>}</div></td></tr> : null}
              </tbody>
            </table>
          )}
        </div>
        {preview ? (
          <>
            <div className="p-split" onMouseDown={onSplitDown} />
            <div className="p-preview" style={{ width: split }}>
              <div className="p-preview-toolbar">
                <span className="p-lab">{previewName}</span>
                <span className="p-pv-meta"><span className="p-tag">{(preview.kind ?? '').toUpperCase()}</span>{(() => { const en = entries.find(x => x.name === previewName); return en ? <span>{fmtSize(en.size)} · {relTime(en.mtimeSecs)}</span> : null })()}</span>
                <span className="sp" style={{ flex: 1 }} />
                <button className="p-btn mini" onClick={() => void proposeFs({ op: 'open', path: preview.path ?? joinPath(cwd, previewName) })}>{t('fsLocalOpen')}</button>
                <button className="p-btn mini" onClick={() => void proposeFs({ op: 'reveal', path: preview.path ?? joinPath(cwd, previewName) })}>{navigator.platform.includes('Mac') ? t('fsFinder') : t('fsRevealFolder')}</button>
                <button className="p-btn mini" onClick={() => { void navigator.clipboard?.writeText(preview.path ?? joinPath(cwd, previewName)); setNotice(t('pvCopied')) }}>{t('pvCopy')}</button>
                {['markdown', 'html'].includes(preview.kind) ? (
                  <span className="p-seg"><button className={rendered ? 'on' : ''} onClick={() => setRendered(true)}>{t('pvRendered')}</button><button className={rendered ? '' : 'on'} onClick={() => setRendered(false)}>{t('pvSource')}</button></span>
                ) : null}
                <button className="p-btn mini" onClick={() => setPreview(null)}>{t('fsClosePreview')}</button>
              </div>
              <div className="p-info-row" style={{ padding: '4px 10px' }}><span>{t('fsHash')}</span>
                <span style={{ display: 'inline-flex', gap: 4 }}>
                  {['md5', 'sha1', 'sha256'].map(a => <button key={a} className="p-btn mini" onClick={() => void get('/fs/hash', { path: preview.path ?? joinPath(cwd, previewName), algo: a }).then(setHashRes).catch(() => setHashRes(null))}>{a}</button>)}
                </span>
                {hashRes?.hash ? <span className="p-mono" style={{ fontSize: 9, wordBreak: 'break-all', flex: 1 }}>{hashRes.algo}: {hashRes.hash}</span> : null}
              </div>
              <div className="p-preview-body">{previewBody()}</div>
            </div>
          </>
        ) : null}
      </div>
      <div className="p-status">
        <span className="led">●</span>
        <span>{list.length} {t('fsItems')}</span>
        {sel.size > 0 ? <span>{t('selectedN').replace('{n}', String(sel.size))} · {fmtSize(selSize)}</span> : null}
        <span className="p-mono">{cwd}</span>
        <span>{t('fsKeysHint')}</span>
        <span>{compact ? t('compact') : t('comfort')}</span>
      </div>
      {dual ? (
        <div className="p-pane2">
          <div className="p-cmdbar"><input className="p-addr" value={cwd2} onChange={e => setCwd2(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void load2(cwd2) }} /><button className="p-btn mini" onClick={() => void load2(cwd2)}>{t('fsEnter')}</button></div>
          <div className="p-scroll"><table className="p-table"><tbody>{(showHidden ? entries2 : entries2.filter(e => !e.name.startsWith('.'))).map(e => <tr key={e.path} onDoubleClick={() => e.isDir ? void load2(e.path) : undefined}><td className="nm"><span className={'p-kind ' + kindClass(e)}><GridIcon kind={gridKind(e)} /></span>{e.name}</td><td className="n">{fmtSize(e.size)}</td></tr>)}</tbody></table></div>
        </div>
      ) : null}
      {diffRes ? (
        <div className="p-modal-mask" onClick={() => setDiffRes(null)}>
          <div className="p-modal" onClick={ev => ev.stopPropagation()}>
            <div className="p-lab">{t('fsCompare')} · {cwd} ↔ {cwd2}</div>
            <div className="p-scroll" style={{ maxHeight: 320 }}>
              <div className="p-note">{t('fsOnlyA')} ({diffRes.onlyA?.length ?? 0})</div>
              {(diffRes.onlyA ?? []).slice(0, 60).map((n: string) => <div key={'a' + n} className="p-mono" style={{ fontSize: 10 }}>{n}</div>)}
              <div className="p-note">{t('fsOnlyB')} ({diffRes.onlyB?.length ?? 0})</div>
              {(diffRes.onlyB ?? []).slice(0, 60).map((n: string) => <div key={'b' + n} className="p-mono" style={{ fontSize: 10 }}>{n}</div>)}
              <div className="p-note">{t('fsDiffer')} ({diffRes.differ?.length ?? 0})</div>
              {(diffRes.differ ?? []).slice(0, 60).map((n: string) => <div key={'d' + n} className="p-mono" style={{ fontSize: 10 }}>{n}</div>)}
            </div>
            <div className="p-modal-actions"><button className="p-btn" onClick={() => setDiffRes(null)}>{t('close')}</button></div>
          </div>
        </div>
      ) : null}
      {shelfOpen ? (
        <div className="p-shelf">
          <div className="p-lab">{t('fsShelf')} · {shelf.length}</div>
          {shelf.map(p => <div key={p} className="p-shelfrow"><span className="p-mono" style={{ fontSize: 10, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>{p}</span><button className="p-btn mini" onClick={() => setShelf(s => { const n = s.filter(x => x !== p); saveLS('shelf', n); return n })}>×</button></div>)}
          <div className="p-modal-actions">
            <button className="p-btn mini primary" onClick={() => { const bodies = shelf.map(p => ({ op: 'copy', from: p, to: joinPath(cwd, p.split(/[\\/]/).pop() ?? '') })); void proposeFsMany(bodies, t('fsCopyTo') + ' × ' + bodies.length) }}>{t('fsCopyHere')}</button>
            <button className="p-btn mini" onClick={() => { setShelf([]); saveLS('shelf', []) }}>{t('fsClear')}</button>
          </div>
        </div>
      ) : null}
      {menu ? (
        <div className="p-menu-mask" onClick={() => setMenu(null)} onContextMenu={ev => { ev.preventDefault(); setMenu(null) }}>
          <div className="p-menu" style={{ left: Math.min(menu.x, window.innerWidth - 220), top: Math.min(menu.y, window.innerHeight - 320) }} onClick={ev => ev.stopPropagation()}>
            <button onClick={() => { setMenu(null); void openEntry(menu.entry) }}>{t('fsPreview')}</button>
            <button onClick={() => { setMenu(null); openTab(menu.entry.isDir ? menu.entry.path : cwd) }}>{t('fsNewTab')}</button>
            {['zip', 'tar', 'tgz'].includes(menu.entry.ext) ? <button onClick={() => { setMenu(null); void openArchive(menu.entry.path, menu.entry.ext === 'zip' ? 'zip' : 'tar') }}>{t('fsAsFolder')}</button> : null}
            <button onClick={() => { setMenu(null); setShelf(s => { const n = [...s.filter(x => x !== menu.entry.path), menu.entry.path]; saveLS('shelf', n); return n }) }}>{t('fsAddShelf')}</button>
            <button onClick={() => { setMenu(null); void proposeFs({ op: 'open', path: menu.entry.path }) }}>{t('fsLocalOpen')}</button>
            <button onClick={() => { setMenu(null); void proposeFs({ op: 'reveal', path: menu.entry.path }) }}>{navigator.platform.includes('Mac') ? t('fsFinder') : t('fsRevealFolder')}</button>
            <button onClick={() => { setMenu(null); void navigator.clipboard?.writeText(menu.entry.path); setNotice(t('pvCopied')) }}>{t('pvCopy')}</button>
            <button onClick={() => { setMenu(null); setRenaming(menu.entry.path); setRenameVal(menu.entry.name) }}>{t('fsRename')}</button>
            <button onClick={() => { setMenu(null); setSel(new Set([menu.entry.path])); setMoveTarget('copy'); setMoveVal(cwd) }}>{t('fsCopyTo')}</button>
            <button onClick={() => { setMenu(null); setSel(new Set([menu.entry.path])); setMoveTarget('move'); setMoveVal(cwd) }}>{t('fsMoveTo')}</button>
            <button className="danger" onClick={() => { setMenu(null); void proposeFs({ op: 'trash', paths: [menu.entry.path] }) }}>{t('fsTrash')}</button>
          </div>
        </div>
      ) : null}
      {lightbox ? (
        <div className="p-lightbox" onClick={() => setLightbox(null)}><img src={lightbox} alt={previewName} /></div>
      ) : null}
      <datalist id="pulse-recent-q">{recentQ.map(q => <option key={q} value={q} />)}</datalist>
      {confirm ? (
        <div className="p-modal-mask" onClick={() => setConfirm(null)}>
          <div className="p-modal" onClick={e => e.stopPropagation()}>
            <h3>{t('confirmTitle')}</h3>
            <div className="summary">{confirm.summary}</div>
            <div className="p-note">{t('confirmHint')}</div>
            <div className="row">
              <button className="p-btn" onClick={() => setConfirm(null)}>{t('cancel')}</button>
              <button className="p-btn primary" disabled={busy} onClick={() => void doConfirm()}>{t('confirm')}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function FontPreview({ url, name }: { url: string; name: string }) {
  const [ok, setOk] = useState<null | boolean>(null)
  useEffect(() => {
    let live = true
    fetch(url, { credentials: 'same-origin' }).then(r => r.arrayBuffer()).then(async buf => {
      try {
        const face = new FontFace('pulse-preview-font', buf)
        await face.load()
        ;(document as any).fonts.add(face)
        if (live) setOk(true)
      } catch { if (live) setOk(false) }
    }).catch(() => { if (live) setOk(false) })
    return () => { live = false }
  }, [url])
  if (ok === null) return <div className="p-note">…</div>
  if (!ok) return <div className="p-note">font load failed</div>
  return (
    <div style={{ fontFamily: 'pulse-preview-font', display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ fontSize: 34 }}>AaBbGgQqRr 0123456789</div>
      <div style={{ fontSize: 20 }}>The quick brown fox jumps over the lazy dog.</div>
      <div style={{ fontSize: 16 }}>汉字预览：天地玄黄 宇宙洪荒 日月盈昃 辰宿列张</div>
      <div style={{ fontSize: 12 }}>{}[]()&lt;&gt;=+-*/%#@!?;:,. — … ‘’ “”</div>
      <div className="p-note" style={{ fontFamily: 'inherit' }}>{name}</div>
    </div>
  )
}

function GridIcon({ kind }: { kind: 'dir' | 'image' | 'text' | 'code' | 'file' }) {
  const stroke = 'currentColor'
  if (kind === 'dir') return <svg width="30" height="30" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 6.5C3 5.7 3.7 5 4.5 5h4l1.5 1.8h9.5c.8 0 1.5.7 1.5 1.5v9.2c0 .8-.7 1.5-1.5 1.5h-15C3.7 19 3 18.3 3 17.5v-11Z" stroke={stroke} strokeWidth="1.4" strokeLinejoin="round" /></svg>
  if (kind === 'image') return <svg width="30" height="30" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2" stroke={stroke} strokeWidth="1.4" /><circle cx="9" cy="10" r="1.8" stroke={stroke} strokeWidth="1.3" /><path d="M4.5 17l4.5-4.5 3.5 3.5 3-3 4 4" stroke={stroke} strokeWidth="1.4" strokeLinejoin="round" /></svg>
  if (kind === 'code') return <svg width="30" height="30" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M8.5 8L5 12l3.5 4M15.5 8L19 12l-3.5 4M13 6l-2 12" stroke={stroke} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
  if (kind === 'text') return <svg width="30" height="30" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 3.5h8l4 4v13H6v-17Z" stroke={stroke} strokeWidth="1.4" strokeLinejoin="round" /><path d="M9 11h6M9 14.5h6M9 8h3" stroke={stroke} strokeWidth="1.3" strokeLinecap="round" /></svg>
  return <svg width="30" height="30" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 3.5h8l4 4v13H6v-17Z" stroke={stroke} strokeWidth="1.4" strokeLinejoin="round" /><path d="M14 3.5v4h4" stroke={stroke} strokeWidth="1.4" strokeLinejoin="round" /></svg>
}

function GalleryTile({ entry, onOpen }: { entry: Entry; onOpen: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void get('/fs/raw', { path: entry.path }).then(r => { if (live) setUrl('data:' + r.mime + ';base64,' + r.base64) }).catch(() => undefined)
    return () => { live = false }
  }, [entry.path])
  return (
    <button className="p-gtile" onClick={onOpen}>
      {url ? <img src={url} alt={entry.name} loading="lazy" /> : <span className="p-note">…</span>}
      <span className="p-gname">{entry.name}</span>
    </button>
  )
}
