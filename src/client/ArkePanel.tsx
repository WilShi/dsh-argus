/** Arke panel in native file-explorer layout: toolbar + address bar,
 * full-height listing with sticky header, side preview/state pane, status
 * bar. Whole-computer search over the Arke index; read-only by design. */
import { useCallback, useEffect, useState } from 'react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import { get, post, errorMessage } from './api.ts'
import { detectKind, parseCsv, prettyJson } from './preview.ts'

type T = (key: string) => string

export function ArkeIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M1.5 4.5h5l1.5 2h6.5v7h-13v-9Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M1.5 6.5h13" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

export function ArkeTabTitle({ t }: { t: T }) {
  return <span className="argus-title"><ArkeIcon />{t('arkeTitle')}</span>
}

const fmtSize = (n: unknown): string => {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—'
  if (n > 1 << 30) return (n / (1 << 30)).toFixed(1) + ' GiB'
  if (n > 1 << 20) return (n / (1 << 20)).toFixed(1) + ' MiB'
  if (n > 1024) return (n / 1024).toFixed(1) + ' KiB'
  return n + ' B'
}
const joinPath = (a: string, b: string) => a.replace(/[\\/]+$/, '') + (a.includes('\\') ? '\\' : '/') + b
const parentOf = (p: string) => p.replace(/[\\/][^\\/]+$/, '') || p

export function ArkePanel({ t }: { t: T }) {
  const [status, setStatus] = useState<any>(null)
  const [hostVersion, setHostVersion] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<any[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [state, setState] = useState<any>(null)
  const [openPath, setOpenPath] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [browsePath, setBrowsePath] = useState('')
  const [browse, setBrowse] = useState<any>(null)
  const [browsing, setBrowsing] = useState(false)
  const [preview, setPreview] = useState<any>(null)
  const [rendered, setRendered] = useState(true)
  const [wrap, setWrap] = useState(true)
  const [selected, setSelected] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try { const s = await get('/status'); setHostVersion(s?.hostVersion ?? '') } catch { setHostVersion(null) }
    try { setStatus(await get('/arke/status')); setError(null) } catch (e) { setError(errorMessage(e)) }
    try { setState(await get('/arke/state', { selection: 0 })) } catch { setState(null) }
  }, [])
  useEffect(() => {
    void refresh()
    const id = setInterval(refresh, 8000)
    return () => clearInterval(id)
  }, [refresh])
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(null), 4000)
    return () => clearTimeout(id)
  }, [notice])

  const loadBrowse = async (p: string) => {
    if (!p.trim()) return
    setBrowsing(true); setError(null); setPreview(null); setHits(null)
    try { const r = await get('/fs/list', { path: p }); setBrowse(r); setBrowsePath(r.path) }
    catch (e) {
      const msg = errorMessage(e)
      setBrowse(null)
      if (/not-found/.test(msg)) setError(t('fsNotFound'))
      else if (/access-denied/.test(msg)) setError(t('fsAccessDenied'))
      else setError(msg)
    }
    finally { setBrowsing(false) }
  }
  const openPreview = async (p: string) => {
    setSelected(p.split(/[\\/]/).pop() ?? null)
    const kind = detectKind(p)
    try {
      const r = (kind === 'image' || kind === 'audio' || kind === 'video')
        ? await get('/fs/raw', { path: p })
        : await get('/fs/preview', { path: p })
      setPreview({ name: p, kind, ...r })
      setRendered(true)
    } catch (e) { setError(errorMessage(e)) }
  }
  const copyText = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setNotice(t('pvCopied')) }
    catch (e) { setError(errorMessage(e)) }
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPreview(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const doSearch = async () => {
    if (!query.trim()) return
    setSearching(true); setError(null)
    try {
      const r = await get('/arke/search', { q: query, limit: 100 })
      setHits(r?.hits ?? [])
    } catch (e) {
      const msg = errorMessage(e)
      if (/unavailable|not running/i.test(msg)) { setNotice(t('arkeNotRunningHint')); setHits(null) }
      else { setError(msg); setHits(null) }
    }
    finally { setSearching(false) }
  }
  const openInArke = async (path: string) => {
    setBusy(true); setError(null)
    try { await post('/arke/open', { path }); setNotice(t('arkeOpened')) }
    catch (e) { setError(errorMessage(e)) }
    finally { setBusy(false) }
  }
  const launch = async () => {
    setBusy(true); setError(null)
    try { await post('/arke/launch', {}); setNotice(t('arkeLaunched')); setTimeout(() => void refresh(), 3000) }
    catch (e) { setError(errorMessage(e)) }
    finally { setBusy(false) }
  }
  const provision = async () => {
    setBusy(true); setError(null)
    try { await post('/arke/provision', {}); setNotice(t('arkeProvisioned')); await refresh() }
    catch (e) { setError(errorMessage(e)) }
    finally { setBusy(false) }
  }

  const activeFolder = (() => {
    const w = (state?.windows ?? []).find((x: any) => x.active) ?? (state?.windows ?? [])[0]
    const tab = (w?.tabs ?? []).find((x: any) => x.active) ?? (w?.tabs ?? [])[0]
    const pane = (tab?.panes ?? []).find((x: any) => x.active) ?? (tab?.panes ?? [])[0]
    return pane?.location?.kind === 'folder' ? pane.location.path : null
  })()
  const allOther = (state?.windows ?? []).length > 0 && (state.windows).every((w: any) => (w.tabs ?? []).every((tb: any) => (tb.panes ?? []).every((p: any) => p.location?.kind === 'other')))
  const rows = hits !== null ? hits : (browse?.entries ?? [])
  const sep = browse?.path?.includes('\\') ? '\\' : '/'

  return (
    <div className="argus-panel">
      <div className="argus-head">
        <h2><ArkeIcon />{t('arkeTitle')}</h2>
        <span className={'argus-badge ' + (status?.installed ? 'ok' : 'warn')}>{status?.installed ? t('arkeInstalled') : t('arkeNotInstalled')}</span>
        {status?.source === 'bundled' ? <span className="argus-note">{t('arkeBundled')}</span> : null}
        {status?.installed ? <button className="argus-btn" disabled={busy} onClick={() => void launch()}>{t('arkeLaunch')}</button> : null}
        <button className="argus-btn" onClick={() => void refresh()}>{t('refresh')}</button>
      </div>
      {hostVersion !== null && hostVersion !== __PLUGIN_VERSION__ ? <div className="argus-error">{t('restartNeeded')}</div> : null}
      {error ? <div className="argus-error">{error}</div> : null}
      {notice ? <div className="argus-success">{notice}</div> : null}
      {!status?.installed ? (
        <div className="argus-card">
          <h3>{t('arkeNotInstalled')}</h3>
          <div className="argus-note">{t('arkeAutoProvision')}</div>
          {status?.progress?.phase && status.progress.phase !== 'idle' ? <div className="argus-note">{t('installing')} {status.progress.phase}{status.progress.error ? ' — ' + status.progress.error : ''}</div> : null}
          <button className="argus-btn primary" disabled={busy} onClick={() => void provision()}>{t('arkeProvisionNow')}</button>
        </div>
      ) : null}
      <div className="argus-toolbar">
        <button className="argus-btn" disabled={!browse?.parent || browsing} onClick={() => void loadBrowse(browse.parent)}>{t('fsUp')}</button>
        <button className="argus-btn" disabled={!activeFolder} onClick={() => void loadBrowse(activeFolder)}>{t('fsFollowArke')}</button>
        <input className="argus-input" style={{ flex: 1, minWidth: 180 }} placeholder={t('fsPathPlaceholder')} value={browsePath}
          onChange={e => setBrowsePath(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void loadBrowse(browsePath) }} />
        <button className="argus-btn" disabled={browsing || !browsePath.trim()} onClick={() => void loadBrowse(browsePath)}>{t('fsGo')}</button>
        <span className="argus-toolbar-sep" />
        <input className="argus-input" style={{ flex: 1, minWidth: 160 }} placeholder={t('arkeSearchPlaceholder')} value={query}
          onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void doSearch() }} />
        <button className="argus-btn primary" disabled={searching || !query.trim()} onClick={() => void doSearch()}>{searching ? t('loading') : t('arkeSearch')}</button>
      </div>
      <div className="argus-explorer">
        <div className="argus-explorer-main">
          {hits !== null ? (
            <div className="argus-results-head">
              <span>{t('arkeSearchTitle')} · {query} · {hits.length}</span>
              <button className="argus-mini" onClick={() => setHits(null)}>{t('fsClear')}</button>
            </div>
          ) : browse ? (
            <div className="argus-crumbs">
              {browse.path.split(/[\\/]/).filter(Boolean).map((seg: string, i: number, arr: string[]) => (
                <span key={i} style={{ display: 'inline-flex', alignItems: 'center' }}>
                  {i > 0 ? <span className="sep">{sep}</span> : null}
                  <button onClick={() => void loadBrowse((sep === '/' ? '/' : '') + arr.slice(0, i + 1).join(sep))}>{seg}</button>
                </span>
              ))}
            </div>
          ) : (
            <div className="argus-crumbs"><span className="argus-note">{t('fsBrowseTitle')}</span></div>
          )}
          <div className="argus-explorer-table">
            <table className="argus-table">
              <thead>
                <tr><th>{t('fsName')}</th><th>{t('size')}</th><th>{t('fsModified')}</th><th style={{ textAlign: 'right' }}>{t('actions')}</th></tr>
              </thead>
              <tbody>
                {rows.map((e: any, i: number) => {
                  const full = hits !== null ? e.path : joinPath(browse.path, e.name)
                  const name = hits !== null ? e.path : e.name
                  return (
                    <tr key={i} className={selected === name ? 'argus-selected' : ''}>
                      <td><button className="argus-link" onClick={() => e.is_dir ? void loadBrowse(full) : void openPreview(full)}>{e.is_dir ? '📁 ' : '📄 '}{name}</button></td>
                      <td>{e.is_dir ? '—' : fmtSize(e.size)}</td>
                      <td>{e.mtime ? new Date(e.mtime).toLocaleString() : '—'}</td>
                      <td><div className="argus-row-actions">
                        {hits !== null ? <button className="argus-mini" onClick={() => { setSelected(name); void loadBrowse(parentOf(full)) }}>{t('fsBrowseHit')}</button> : null}
                        <button className="argus-mini" disabled={busy} onClick={() => void openInArke(full)}>{t('arkeOpen')}</button>
                      </div></td>
                    </tr>
                  )
                })}
                {rows.length === 0 && (browse || hits !== null) ? <tr><td colSpan={4} className="argus-note">{hits !== null ? t('arkeNoHits') : t('fsEmpty')}</td></tr> : null}
                {!browse && hits === null ? <tr><td colSpan={4} className="argus-note">{t('fsStartHint')}</td></tr> : null}
              </tbody>
            </table>
          </div>
        </div>
        <div className="argus-explorer-side">
          {preview ? (
            <>
              <h3 className="argus-side-title">{preview.name}</h3>
              <div className="argus-preview-toolbar">
                <span className="argus-badge">{preview.kind}</span>
                <span className="argus-note">{fmtSize(preview.size)}</span>
                {(preview.kind === 'markdown' || preview.kind === 'html') && preview.text !== undefined ? (
                  <button className="argus-mini" onClick={() => setRendered(!rendered)}>{rendered ? t('pvSource') : t('pvRendered')}</button>
                ) : null}
                {preview.text !== undefined ? <button className="argus-mini" onClick={() => void copyText(preview.text)}>{t('pvCopy')}</button> : null}
                {(preview.kind === 'code' || preview.kind === 'text' || preview.kind === 'json') ? (
                  <button className="argus-mini" onClick={() => setWrap(!wrap)}>{wrap ? t('pvNowrap') : t('pvWrap')}</button>
                ) : null}
                <button className="argus-mini" disabled={busy} onClick={() => void openInArke(preview.name)}>{t('arkeOpen')}</button>
                <button className="argus-mini" onClick={() => setPreview(null)}>{t('fsClosePreview')}</button>
              </div>
              {preview.tooLarge ? <div className="argus-note">{preview.kind === 'image' || preview.kind === 'audio' || preview.kind === 'video' ? t('pvRawTooLarge') : t('fsTooLarge')}</div>
                : preview.binary ? <div className="argus-note">{t('fsBinary')}</div>
                : preview.kind === 'markdown' ? (rendered
                  ? <div className="argus-md" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(String(marked.parse(preview.text ?? ''))) }} />
                  : <pre className={'argus-pre' + (wrap ? ' argus-wrap' : '')}>{preview.text}</pre>)
                : preview.kind === 'html' ? (rendered
                  ? <iframe className="argus-iframe" sandbox="" srcDoc={preview.text ?? ''} title={preview.name} />
                  : <pre className={'argus-pre' + (wrap ? ' argus-wrap' : '')}>{preview.text}</pre>)
                : preview.kind === 'image' ? <img className="argus-img" src={'data:' + preview.mime + ';base64,' + preview.base64} alt={preview.name} />
                : preview.kind === 'audio' ? <audio controls style={{ width: '100%' }} src={'data:' + preview.mime + ';base64,' + preview.base64} />
                : preview.kind === 'video' ? <video controls className="argus-img" src={'data:' + preview.mime + ';base64,' + preview.base64} />
                : preview.kind === 'csv' ? (
                  <table className="argus-table">
                    <thead><tr>{(parseCsv(preview.text ?? '')[0] ?? []).map((h: string, i: number) => <th key={i}>{h}</th>)}</tr></thead>
                    <tbody>{parseCsv(preview.text ?? '').slice(1).map((r: string[], i: number) => <tr key={i}>{r.map((c: string, j: number) => <td key={j}>{c}</td>)}</tr>)}</tbody>
                  </table>
                )
                : preview.kind === 'json' ? <pre className="argus-pre argus-wrap">{prettyJson(preview.text ?? '') ?? preview.text}</pre>
                : (
                  <pre className={'argus-pre argus-code' + (wrap ? ' argus-wrap' : '')}>
                    {(preview.text ?? '').split('\n').map((ln: string, i: number) => (
                      <span key={i} className="argus-line"><span className="argus-ln">{i + 1}</span>{ln}</span>
                    ))}
                  </pre>
                )}
            </>
          ) : (
            <>
              <h3 className="argus-side-title">{t('arkeStateTitle')}</h3>
              {activeFolder ? <div className="argus-note">{t('arkeActiveFolder')}: {activeFolder}</div> : <div className="argus-note">{t('arkeNoWindow')}</div>}
              <input className="argus-input" placeholder={t('arkeOpenPlaceholder')} value={openPath}
                onChange={e => setOpenPath(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && openPath.trim()) void openInArke(openPath) }} />
              <button className="argus-btn" disabled={busy || !openPath.trim()} onClick={() => void openInArke(openPath)}>{t('arkeOpen')}</button>
              {allOther ? <div className="argus-note">{t('arkeOnboardingHint')}</div> : null}
              <div className="argus-note">{t('arkeSafetyNote')}</div>
            </>
          )}
        </div>
      </div>
      <div className="argus-statusbar argus-statusbar-fixed">
        <span>{rows.length} {t('fsItems')}</span>
        {selected ? <span>{selected}</span> : null}
        {browse?.truncated ? <span>{t('fsTruncated')}</span> : null}
        <span style={{ flex: 1 }} />
        <span>{t('arkeSearchHint')}</span>
      </div>
    </div>
  )
}

export function ArkeGlobalPage(props: { t: T }) {
  return <ArkePanel t={props.t} />
}
