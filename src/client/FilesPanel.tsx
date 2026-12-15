/** Pulse Files — v4 explorer: places sidebar, list/columns/gallery views,
 * rich preview (md/html/image/av/csv/json/code/zip/pdf), gated mutations,
 * keyboard-first, draggable split. Real engine on every OS. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import { get, post, errorMessage } from './api.ts'
import { detectKind, parseCsv, prettyJson } from './preview.ts'

type T = (key: string) => string
type Entry = { name: string; path: string; isDir: boolean; size: number; mtimeSecs: number; ext: string }

const fmtSize = (n: number): string => n > 1073741824 ? (n / 1073741824).toFixed(1) + ' GiB' : n > 1048576 ? (n / 1048576).toFixed(1) + ' MiB' : n > 1024 ? (n / 1024).toFixed(0) + ' KiB' : n + ' B'
const relTime = (secs: number): string => {
  if (!secs) return '—'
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
  const [confirm, setConfirm] = useState<{ nonces: string[]; summary: string; op?: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [addr, setAddr] = useState(cwd)
  const [favorites, setFavorites] = useState<string[]>([...new Set<string>(loadLS('fav', []))])
  const [showHidden, setShowHidden] = useState<boolean>(loadLS('hidden', false))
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

  const load = useCallback(async (path: string) => {
    try {
      const v = await get('/fs/list', { path })
      setEntries(v?.entries ?? [])
      setCwd(path); setAddr(path); setHits(null); setSel(new Set()); setCursor(0)
      setRecent(r => { const n = [path, ...r.filter(x => x !== path)].slice(0, 8); saveLS('recent', n); return n })
      saveLS('cwd', path)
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
  }, [])
  useEffect(() => {
    if (view !== 'columns') return
    void get('/fs/list', { path: cwd }).then(v => setCols([{ path: cwd, entries: v?.entries ?? [], sel: null }])).catch(() => setCols([]))
  }, [view, cwd])

  const openEntry = useCallback(async (e: Entry) => {
    if (e.isDir) { void load(e.path); return }
    setPreviewName(e.name)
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
      const v = await get('/fs/search', { query: query.trim(), root: cwd, limit: 200 })
      setHits(v?.hits ?? []); setErr(null)
      setRecentQ(r => { const n = [query.trim(), ...r.filter(x => x !== query.trim())].slice(0, 6); saveLS('rq', n); return n })
    } catch (e) { setErr(errorMessage(e)) }
  }, [query, cwd])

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
    try { const p = await post('/fs/propose', body); setConfirm({ nonces: [p.nonce], summary: p.summary, op: body.op }) }
    catch (e) { setErr(friendly(e)) }
    finally { setBusy(false) }
  }
  const proposeFsMany = async (bodies: any[], summary: string) => {
    setBusy(true); setErr(null)
    try {
      const nonces: string[] = []
      for (const b of bodies) { const p = await post('/fs/propose', b); nonces.push(p.nonce) }
      setConfirm({ nonces, summary })
    } catch (e) { setErr(friendly(e)) }
    finally { setBusy(false) }
  }
  const doConfirm = async () => {
    if (!confirm) return
    setBusy(true)
    try {
      for (const n of confirm.nonces) await post('/fs/confirm', { nonce: n })
      setNotice(confirm.op === 'open' ? t('fsOpenedSystem') : confirm.op === 'reveal' ? t('fsRevealed') : t('fsDone')); setConfirm(null); setSel(new Set()); setMoveTarget(null); setNewFolder(false); setRenaming(null); await load(cwd)
    }
    catch (e) { setErr(friendly(e)); setConfirm(null) }
    finally { setBusy(false) }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const inInput = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
      if (e.key === '/' && !inInput) { e.preventDefault(); searchRef.current?.focus(); return }
      if (e.key === 'Escape') { setMenu(null); setLightbox(null); setPreview(null); setConfirm(null); setHits(null); return }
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

  const list = visible(hits ?? entries)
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
      <div className="p-cmdbar">
        <button className="p-btn mini" onClick={() => void load(parentOf(cwd))}>↑</button>
        <input ref={addrRef} className="p-addr" value={addr} onChange={e => setAddr(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void load(addr) }} />
        <button className="p-btn mini" onClick={() => void load(addr)}>{t('fsGo')}</button>
        <span className="p-search" style={{ flex: '0 0 180px' }}>⌕<input ref={searchRef} list="pulse-recent-q" placeholder={t('fsSearchPlaceholder')} value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void doSearch() }} /></span>
        <span className="sp" />
        <span className="p-seg">
          <button className={compact ? '' : 'on'} onClick={() => { setCompact(false); saveLS('compact', false) }}>{t('comfort')}</button>
          <button className={compact ? 'on' : ''} onClick={() => { setCompact(true); saveLS('compact', true) }}>{t('compact')}</button>
        </span>
        <button className={'p-btn' + (showHidden ? ' primary' : '')} onClick={() => { setShowHidden(!showHidden); saveLS('hidden', !showHidden) }}>{t('fsHidden')}</button>
        <span className="p-seg">
          <button className={view === 'list' ? 'on' : ''} onClick={() => { setView('list'); saveLS('view', 'list') }}>{t('fsViewList')}</button>
          <button className={view === 'grid' ? 'on' : ''} onClick={() => { setView('grid'); saveLS('view', 'grid') }}>{t('fsGrid')}</button>
          <button className={view === 'columns' ? 'on' : ''} onClick={() => { setView('columns'); saveLS('view', 'columns') }}>{t('fsViewColumns')}</button>
          <button className={view === 'gallery' ? 'on' : ''} onClick={() => { setView('gallery'); saveLS('view', 'gallery') }}>{t('fsViewGallery')}</button>
        </span>
      </div>
      {err ? <div className="p-error">{err}</div> : null}
      {notice ? <div className="p-success">{notice}</div> : null}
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
      <div className="p-explorer">
        <div className="p-places">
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
            <div className="p-grid">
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
              <thead><tr><th style={{ width: 28 }}><input type="checkbox" className="p-check" checked={sel.size > 0 && sel.size === entries.length} onChange={e => setSel(e.target.checked ? new Set(entries.map(x => x.path)) : new Set())} /></th><th>{t('fsName')}</th><th className="n">{t('size')}</th><th className="n">{t('fsModified')}</th><th className="n">{t('actions')}</th></tr></thead>
              <tbody>
                {list.map((e, i) => (
                  <tr key={e.path} className={(sel.has(e.path) ? 'sel ' : '') + (i === cursor ? 'cur' : '')} onDoubleClick={() => { if (e.isDir) void load(e.path); else void proposeFs({ op: 'open', path: e.path }) }} onClick={() => { setCursor(i); if (e.isDir) void load(e.path); else void openEntry(e) }} onContextMenu={ev => { ev.preventDefault(); setCursor(i); setMenu({ x: ev.clientX, y: ev.clientY, entry: e }) }}>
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
      {menu ? (
        <div className="p-menu-mask" onClick={() => setMenu(null)} onContextMenu={ev => { ev.preventDefault(); setMenu(null) }}>
          <div className="p-menu" style={{ left: Math.min(menu.x, window.innerWidth - 220), top: Math.min(menu.y, window.innerHeight - 320) }} onClick={ev => ev.stopPropagation()}>
            <button onClick={() => { setMenu(null); void openEntry(menu.entry) }}>{t('fsPreview')}</button>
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
