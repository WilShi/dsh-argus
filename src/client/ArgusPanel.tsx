/** Argus panel body: status/setup/guidance, live overview, processes with
 * confirmation-gated operations, history playback summaries, services/startup.
 * All data comes from the host API, which queries the real Argus engine. */
import { useCallback, useEffect, useState } from 'react'
import { get, post, errorMessage } from './api.ts'

type T = (key: string) => string
interface PanelProps { t: T; sessionId?: unknown }

const fmt = (v: unknown, digits = 1): string =>
  typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits) : '—'
const num = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null

const STATE_BADGE: Record<string, string> = {
  ok: 'ok', busy: 'warn', 'warming-up': 'warn', 'access-off': 'warn',
  'not-running': 'err', identity: 'err', 'version-mismatch': 'err',
  unknown: 'err', unsupported: 'err', 'not-installed': 'err',
}
const STATE_LABEL: Record<string, string> = {
  ok: 'engineOk', 'not-running': 'stateNotRunning', 'access-off': 'stateAccessOff',
  busy: 'stateBusy', identity: 'stateIdentity', 'version-mismatch': 'stateVersionMismatch',
  'warming-up': 'stateWarmingUp', unknown: 'stateUnknown', unsupported: 'stateUnsupported',
  'not-installed': 'stateNotInstalled',
}
const GUIDE: Record<string, string> = {
  'not-running': 'guideNotRunning', 'access-off': 'guideAccessOff', busy: 'guideBusy',
  identity: 'guideIdentity', 'version-mismatch': 'guideVersionMismatch',
  'warming-up': 'guideWarmingUp', unknown: 'guideUnknown', unsupported: 'guideUnsupported',
  'not-installed': 'guideNotInstalled',
}

export function ArgusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 3C4.5 3 1.8 6.2 1 8c.8 1.8 3.5 5 7 5s6.2-3.2 7-5c-.8-1.8-3.5-5-7-5Z" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="8" cy="8" r="2.4" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="8" cy="8" r="0.9" fill="currentColor" />
    </svg>
  )
}

export function ArgusTabTitle({ t }: PanelProps) {
  return <span className="argus-title"><ArgusIcon />{t('title')}</span>
}

/** Global left-nav panel body: same panel, session-independent. */
export function ArgusGlobalPage(props: { t: T }) {
  return <ArgusPanel t={props.t} />
}

function Spark({ values }: { values: number[] | null }) {
  if (!values || values.length < 2) return null
  const max = Math.max(...values, 1)
  const pts = values.map((v, i) => (i / (values.length - 1)) * 100 + ',' + (34 - (v / max) * 30))
  return (
    <svg className="argus-spark" viewBox="0 0 100 36" preserveAspectRatio="none">
      <polygon className="spark-area" points={'0,36 ' + pts.join(' ') + ' 100,36'} />
      <polyline points={pts.join(' ')} />
    </svg>
  )
}

/** Donut gauge in the native Argus visual language, DSH token colors. */
function Gauge({ label, percent, sub }: { label: string; percent: unknown; sub?: string }) {
  const p = typeof percent === 'number' && Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : null
  const C = 2 * Math.PI * 26
  return (
    <div className="argus-gauge">
      <svg viewBox="0 0 64 64" width="76" height="76" aria-hidden="true">
        <circle cx="32" cy="32" r="26" className="ring-bg" />
        {p !== null ? <circle cx="32" cy="32" r="26" className="ring-fg" strokeDasharray={(p / 100) * C + ' ' + C} /> : null}
        <text x="32" y="37" textAnchor="middle" className="ring-text">{p === null ? '—' : Math.round(p) + '%'}</text>
      </svg>
      <span className="g-k">{label}</span>
      {sub ? <span className="g-s">{sub}</span> : null}
    </div>
  )
}

function Chip({ k, v, s }: { k: string; v: string; s?: string }) {
  return (
    <div className="argus-chip">
      <div className="row"><span className="k">{k}</span><span className="v">{v}</span></div>
      {s ? <span className="s">{s}</span> : null}
    </div>
  )
}

function Metric({ k, v, s }: { k: string; v: string; s?: string }) {
  return <div className="argus-metric"><span className="k">{k}</span><span className="v">{v}</span>{s ? <span className="s">{s}</span> : null}</div>
}

function Overview({ t, bump }: { t: T; bump: number }) {
  const [ov, setOv] = useState<any>(null)
  const [series, setSeries] = useState<number[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    const load = async () => {
      try {
        const v = await get('/overview')
        if (live) { setOv(v); setErr(null) }
      } catch (e) { if (live) setErr(errorMessage(e)) }
    }
    void load()
    const id = setInterval(load, 5000)
    return () => { live = false; clearInterval(id) }
  }, [bump])
  useEffect(() => {
    let live = true
    get('/history/metrics', { hours: 1 })
      .then(m => {
        const keys: any[] = m?.metrics ?? []
        const cpuKey = keys.find(x => String(x?.key ?? '').toLowerCase().includes('cpu'))?.key ?? keys[0]?.key
        if (!cpuKey) return null
        return get('/history/series', { keys: cpuKey, minutes: 60, points: 90 }).then(s => {
          const col = s?.series?.[cpuKey] ?? (Array.isArray(s?.series) ? s.series[0] : null)
          return (col?.mean ?? []).filter((v: unknown) => typeof v === 'number')
        })
      })
      .then(vals => { if (live) setSeries(vals && vals.length > 1 ? vals : null) })
      .catch(() => { if (live) setSeries(null) })
    return () => { live = false }
  }, [bump])
  if (err) return <div className="argus-error">{err}</div>
  if (!ov) return <div className="argus-note">{t('loading')}</div>
  const cpu = ov.cpu ?? {}
  const mem = ov.memory ?? {}
  const disk = (ov.disks ?? [])[0] ?? {}
  const nic = (ov.networkAdapters ?? ov.adapters ?? [])[0] ?? {}
  const gpu = (ov.gpus ?? [])[0] ?? {}
  const leaks: any[] = ov.suspectedLeaks ?? ov.leaks ?? []
  return (
    <>
      <div className="argus-dash">
        <div className="argus-gauges">
          <Gauge label={t('cpu')} percent={cpu.usagePercent} sub={[cpu.name, fmt(cpu.packageCelsius, 0) + ' °C', fmt(cpu.packageWatts, 0) + ' W'].filter(x => x && x !== '— °C' && x !== '— W').join(' · ')} />
          <Gauge label={t('memory')} percent={mem.usedPercent} sub={fmt(mem.usedMiB, 0) + ' / ' + fmt(mem.totalMiB, 0) + ' MiB'} />
          <Gauge label={t('gpu')} percent={gpu.usagePercent} sub={fmt(gpu.dedicatedUsedMiB, 0) + ' / ' + fmt(gpu.dedicatedTotalMiB, 0) + ' MiB'} />
        </div>
        <div className="argus-chips">
          <Chip k={t('disk')} v={fmt(disk.activePercent, 0) + ' %'} s={'R ' + fmt(disk.readKiBps, 0) + ' · W ' + fmt(disk.writeKiBps, 0) + ' KiB/s'} />
          <Chip k={t('network')} v={'↓ ' + fmt(nic.receiveKiBps, 0) + ' KiB/s'} s={'↑ ' + fmt(nic.sendKiBps, 0) + ' KiB/s'} />
          <Chip k={t('processCount')} v={String(ov.processes?.count ?? ov.processCount ?? '—')} s={t('uptime') + ' ' + fmt(ov.uptimeHours, 0) + ' ' + t('hours')} />
        </div>
      </div>
      {series ? (
        <div className="argus-card">
          <div className="argus-cardhead"><h3>{t('cpuTrend')}</h3><span className="argus-note">max {fmt(Math.max(...series), 0)} %</span></div>
          <Spark values={series} />
        </div>
      ) : null}
      {leaks.length > 0 ? (
        <div className="argus-card">
          <h3>{t('leaks')}</h3>
          {leaks.map((l, i) => <div key={i} className="argus-note">{l.name} (PID {l.pid}) · {l.kind} {l.count} (+{l.growth}) — {t('leakHint')}</div>)}
        </div>
      ) : null}
      <div className="argus-statusbar argus-statusbar-fixed"><span>{t('sampleAge')}: {fmt(ov.sampleAgeSeconds)} s</span></div>
    </>
  )
}

function Processes({ t, bump, propose }: { t: T; bump: number; propose: (body: any) => void }) {
  const [rows, setRows] = useState<any[]>([])
  const [sort, setSort] = useState('cpu')
  const [name, setName] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [detail, setDetail] = useState<{ pid: number; info: any } | null>(null)
  useEffect(() => {
    let live = true
    const load = async () => {
      try {
        const v = await get('/processes', { sort, limit: 40, name })
        if (live) { setRows(v?.processes ?? v?.programs ?? []); setErr(null) }
      } catch (e) { if (live) setErr(errorMessage(e)) }
    }
    void load()
    const id = setInterval(load, 4000)
    return () => { live = false; clearInterval(id) }
  }, [sort, name, bump])
  const showDetail = async (pid: number) => {
    if (detail?.pid === pid) { setDetail(null); return }
    try { setDetail({ pid, info: await get('/process', { pid }) }) } catch (e) { setErr(errorMessage(e)) }
  }
  return (
    <>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <span className="argus-note">{t('sortBy')}</span>
        <select className="argus-select" value={sort} onChange={e => setSort(e.target.value)}>
          <option value="cpu">{t('cpu')}</option>
          <option value="memory">{t('memory')}</option>
          <option value="disk">{t('disk')}</option>
          <option value="network">{t('network')}</option>
          <option value="gpu">{t('gpu')}</option>
        </select>
        <input className="argus-input" placeholder={t('filterName')} value={name} onChange={e => setName(e.target.value)} style={{ flex: 1 }} />
      </div>
      {err ? <div className="argus-error">{err}</div> : null}
      <table className="argus-table">
        <thead>
          <tr><th>{t('name')}</th><th>{t('pid')}</th><th>{t('cpuPercent')}</th><th>{t('memoryMiB')}</th><th>{t('diskRate')}</th><th>{t('netRate')}</th><th>{t('gpuPercent')}</th><th style={{ textAlign: 'right' }}>{t('actions')}</th></tr>
        </thead>
        <tbody>
          {rows.map((p: any) => (
            <tr key={p.pid ?? p.name}>
              <td>
                {p.name}
                {(p.flags ?? []).map((f: string) => <span key={f} className="argus-flag">{f}</span>)}
              </td>
              <td>{p.pid ?? '—'}</td>
              <td>{fmt(p.cpuPercent)}</td>
              <td>{fmt(p.memoryMiB, 0)}</td>
              <td>{fmt(p.diskReadKiBps, 0)}/{fmt(p.diskWriteKiBps, 0)}</td>
              <td>{fmt(p.networkKiBps, 0)}</td>
              <td>{fmt(p.gpuPercent)}</td>
              <td>
                <div className="argus-row-actions">
                  {p.pid ? (
                    <>
                      <button className="argus-mini" onClick={() => showDetail(p.pid)}>{t('details')}</button>
                      <select className="argus-select" value="" onChange={e => { if (e.target.value) propose({ op: 'priority', pid: p.pid, priority: e.target.value }); e.target.value = '' }}>
                        <option value="">{t('priority')}</option>
                        {['Idle', 'BelowNormal', 'Normal', 'AboveNormal', 'High'].map(c => <option key={c} value={c}>{c}</option>)}
                      </select>
                      <button className="argus-mini" onClick={() => propose({ op: 'reveal', pid: p.pid })}>{t('reveal')}</button>
                      <button className="argus-mini danger" onClick={() => propose({ op: 'kill', pid: p.pid })}>{t('kill')}</button>
                    </>
                  ) : null}
                </div>
              </td>
            </tr>
          ))}
          {detail ? (
            <tr className="argus-details">
              <td colSpan={8}>
                <div>{t('path')}: {detail.info?.path ?? '—'}</div>
                <div>{t('publisher')}: {detail.info?.company ?? detail.info?.publisher ?? '—'} · {t('version')}: {detail.info?.version ?? '—'} · {fmt(detail.info?.privateMemoryMiB, 0)} MiB</div>
                <div>{t('parent')}: {detail.info?.parent?.name ?? '—'} ({detail.info?.parent?.pid ?? '—'})</div>
                <div>{t('windows')}: {(detail.info?.windows ?? []).map((w: any) => (typeof w === 'string' ? w : w?.title)).filter(Boolean).join(' · ') || '—'}</div>
              </td>
            </tr>
          ) : null}
          {rows.length === 0 ? <tr><td colSpan={8} className="argus-note">{t('empty')}</td></tr> : null}
        </tbody>
      </table>
    </>
  )
}

function History({ t, bump }: { t: T; bump: number }) {
  const [events, setEvents] = useState<any[] | null>(null)
  const [procs, setProcs] = useState<any[]>([])
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    Promise.all([
      get('/history/events', { hours: 24, limit: 20 }).catch(() => ({ events: [] })),
      get('/history/processes', { hours: 24, limit: 15 }).catch(() => ({ processes: [] })),
    ]).then(([e, p]) => {
      if (!live) return
      setEvents(e?.events ?? [])
      setProcs(p?.processes ?? [])
      setErr(null)
    }).catch(e => { if (live) setErr(errorMessage(e)) })
    return () => { live = false }
  }, [bump])
  const when = (v: unknown): string => {
    if (typeof v !== 'string') return '—'
    const d = new Date(v)
    return Number.isNaN(d.getTime()) ? v : d.toLocaleString()
  }
  return (
    <>
      {err ? <div className="argus-error">{err}</div> : null}
      <div className="argus-card">
        <h3>{t('busyEvents')}</h3>
        {events === null ? <div className="argus-note">{t('loading')}</div> : events.length === 0 ? <div className="argus-note">{t('noEvents')}</div> : events.map((e, i) => (
          <div key={i} className="argus-note">
            {when(e.from)} – {when(e.to)} · <span className="argus-flag">{e.resource ?? e.kind}</span> {e.kind === 'notRecorded' ? (e.reason ?? '') : <>{t('peak')} {fmt(e.peak)}{e.unit ?? '%'} · {t('topProcess')}: {e.topProgram?.name ?? e.topProcess?.name ?? '—'}{typeof e.topProgram?.sharePercent === 'number' ? ' (' + fmt(e.topProgram.sharePercent) + '%)' : ''}</>}
          </div>
        ))}
      </div>
      <div className="argus-card">
        <h3>{t('historyProcesses')}</h3>
        <table className="argus-table">
          <thead><tr><th>{t('name')}</th><th>{t('avgCpu')}</th><th>{t('peakMem')}</th></tr></thead>
          <tbody>
            {procs.map((p: any, i: number) => <tr key={i}><td>{p.name}</td><td>{fmt(p.cpuAveragePercent ?? p.cpuPercentMean)}</td><td>{fmt(p.memoryPeakMiB ?? p.memoryMiBPeak, 0)}</td></tr>)}
            {procs.length === 0 ? <tr><td colSpan={3} className="argus-note">{t('empty')}</td></tr> : null}
          </tbody>
        </table>
      </div>
    </>
  )
}

function Services({ t, bump }: { t: T; bump: number }) {
  const [services, setServices] = useState<any[]>([])
  const [startup, setStartup] = useState<any[]>([])
  const [filter, setFilter] = useState('')
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    Promise.all([
      get('/services', { limit: 200 }).catch(() => ({ services: [] })),
      get('/startup').catch(() => ({ items: [] })),
    ]).then(([s, u]) => {
      if (!live) return
      setServices(s?.services ?? [])
      setStartup(u?.items ?? [])
      setErr(null)
    }).catch(e => { if (live) setErr(errorMessage(e)) })
    return () => { live = false }
  }, [bump])
  const shown = services.filter(s => !filter || String(s.displayName ?? s.name ?? '').toLowerCase().includes(filter.toLowerCase()) || String(s.name ?? '').toLowerCase().includes(filter.toLowerCase()))
  return (
    <>
      {err ? <div className="argus-error">{err}</div> : null}
      <div className="argus-card">
        <h3>{t('services')}</h3>
        <input className="argus-input" placeholder={t('filterServices')} value={filter} onChange={e => setFilter(e.target.value)} />
        <table className="argus-table">
          <thead><tr><th>{t('name')}</th><th>{t('state')}</th><th>{t('startType')}</th><th>{t('pid')}</th></tr></thead>
          <tbody>
            {shown.slice(0, 100).map((s: any, i: number) => (
              <tr key={i}><td>{s.displayName ?? s.name}<div className="argus-note">{s.name}</div></td><td>{s.state}</td><td>{s.startType}</td><td>{s.pid ?? '—'}</td></tr>
            ))}
            {shown.length === 0 ? <tr><td colSpan={4} className="argus-note">{t('empty')}</td></tr> : null}
          </tbody>
        </table>
      </div>
      <div className="argus-card">
        <h3>{t('startup')}</h3>
        <table className="argus-table">
          <thead><tr><th>{t('name')}</th><th>{t('publisher')}</th><th>{t('location')}</th><th>{t('enabled')}</th></tr></thead>
          <tbody>
            {startup.map((u: any, i: number) => (
              <tr key={i}><td>{u.name}</td><td>{u.publisher ?? '—'}</td><td>{u.location ?? '—'}</td><td>{u.enabled ? t('enabled') : t('disabled')}</td></tr>
            ))}
            {startup.length === 0 ? <tr><td colSpan={4} className="argus-note">{t('empty')}</td></tr> : null}
          </tbody>
        </table>
      </div>
    </>
  )
}

export function ArgusPanel({ t }: PanelProps) {
  const [status, setStatus] = useState<any>(null)
  const [tab, setTab] = useState<'overview' | 'processes' | 'history' | 'services'>('overview')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<{ nonce: string; summary: string; detail?: { op: string; pid?: number; priority?: string; path?: string; label?: string } } | null>(null)
  const [busy, setBusy] = useState(false)
  const [installPhase, setInstallPhase] = useState<string | null>(null)
  const [showConfig, setShowConfig] = useState(false)
  const [bump, setBump] = useState(0)

  const refreshStatus = useCallback(async () => {
    try { setStatus(await get('/status')); setError(null) } catch (e) { setError(errorMessage(e)) }
  }, [])
  useEffect(() => {
    void refreshStatus()
    const id = setInterval(refreshStatus, 5000)
    return () => clearInterval(id)
  }, [refreshStatus])
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(null), 4000)
    return () => clearTimeout(id)
  }, [notice])

  const propose = async (body: any) => {
    setBusy(true); setError(null)
    try { setConfirm(await post('/operations/propose', body)) }
    catch (e) { setError(errorMessage(e)) }
    finally { setBusy(false) }
  }
  const doConfirm = async () => {
    if (!confirm) return
    setBusy(true)
    try {
      await post('/operations/confirm', { nonce: confirm.nonce })
      setNotice(t('operationDone'))
      setConfirm(null)
      setBump(b => b + 1)
      void refreshStatus()
    } catch (e) {
      setError(t('operationFailed') + ' — ' + errorMessage(e))
      setConfirm(null)
    } finally { setBusy(false) }
  }
  const startInstall = async (channel: string) => {
    setBusy(true); setInstallPhase('fetching-release'); setError(null)
    const poll = setInterval(() => {
      get('/install/progress').then(p => setInstallPhase(p?.phase ?? null)).catch(() => undefined)
    }, 1000)
    try {
      await post('/install', { channel })
      setNotice(t('installDone'))
      await refreshStatus()
      setBump(b => b + 1)
    } catch (e) { setError(t('installFailed') + ' — ' + errorMessage(e)) }
    finally { clearInterval(poll); setInstallPhase(null); setBusy(false) }
  }
  const launch = async () => {
    setBusy(true)
    try {
      await post('/launch', { hidden: true })
      setNotice(t('launch'))
      setTimeout(() => { void refreshStatus(); setBump(b => b + 1) }, 1500)
    } catch (e) { setError(errorMessage(e)) }
    finally { setBusy(false) }
  }
  const copyConfig = async () => {
    const path = status?.installed?.path
    if (!path) return
    const config = JSON.stringify({ mcpServers: { argus: { command: path, args: ['--mcp'] } } }, null, 2)
    try { await navigator.clipboard.writeText(config); setNotice(t('copied')) }
    catch { setShowConfig(true) }
  }

  const state: string = status?.engine?.state ?? 'unknown'
  const ok = state === 'ok'
  const installed = status?.installed
  const mcpConfigText = installed ? JSON.stringify({ mcpServers: { argus: { command: installed.path, args: ['--mcp'] } } }, null, 2) : ''

  return (
    <div className="argus-panel">
      <div className="argus-head">
        <h2><ArgusIcon />{t('title')}</h2>
        {status?.mock ? <span className="argus-badge mock">MOCK</span> : null}
        <span className={'argus-badge ' + (STATE_BADGE[state] ?? 'err')}>{t(STATE_LABEL[state] ?? 'stateUnknown')}</span>
        <button className="argus-btn" onClick={() => { void refreshStatus(); setBump(b => b + 1) }}>{t('refresh')}</button>
      </div>
      {ok ? (
        <div className="argus-tabs">
          {(['overview', 'processes', 'history', 'services'] as const).map(k => (
            <button key={k} className={'argus-tab' + (tab === k ? ' active' : '')} onClick={() => setTab(k)}>
              {t(k === 'overview' ? 'tabOverview' : k === 'processes' ? 'tabProcesses' : k === 'history' ? 'tabHistory' : 'tabServices')}
            </button>
          ))}
        </div>
      ) : null}
      <div className="argus-scroll">
        {status && (status.hostVersion ?? '') !== __PLUGIN_VERSION__ ? <div className="argus-error">{t('restartNeeded')}</div> : null}
        {status?.mock ? <div className="argus-note">{t('mockBanner')}</div> : null}
        {status?.notices?.includes('aiAccessPreseeded') ? <div className="argus-note">{t('noticePreseeded')}</div> : null}
        {error ? <div className="argus-error">{error}</div> : null}
        {notice ? <div className="argus-success">{notice}</div> : null}
        {!status ? <div className="argus-note">{t('loading')}</div> : null}

        {status && !installed ? (
          <div className="argus-card">
            <h3>{t('stateNotInstalled')}</h3>
            <div className="argus-note">{t('autoProvision')}</div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="argus-btn primary" disabled={busy} onClick={() => void startInstall('auto')}>{t('installNow')}</button>
              <button className="argus-btn" disabled={busy} onClick={() => void startInstall('installer')}>{t('installInstaller')}</button>
            </div>
            {installPhase ? <div className="argus-note">{t('installing')} {installPhase}</div> : null}
          </div>
        ) : null}

        {status && installed && !ok ? (
          <div className="argus-card">
            <h3>{t(STATE_LABEL[state] ?? 'stateUnknown')}</h3>
            <div className="argus-note">{t(GUIDE[state] ?? 'guideUnknown')}</div>
            {state === 'not-running' ? <button className="argus-btn primary" disabled={busy} onClick={() => void launch()}>{t('launch')}</button> : null}
            {state === 'access-off' ? (
              <>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="argus-btn" onClick={() => void copyConfig()}>{t('copyConfig')}</button>
                  <button className="argus-btn" disabled={busy} onClick={() => propose({ op: 'open-window' })}>{t('openWindow')}</button>
                </div>
                {showConfig ? <pre className="argus-note" style={{ whiteSpace: 'pre-wrap' }}>{mcpConfigText}</pre> : null}
              </>
            ) : null}
            {state === 'version-mismatch' || state === 'busy' || state === 'warming-up' ? (
              <button className="argus-btn" onClick={() => { void refreshStatus(); setBump(b => b + 1) }}>{t('refresh')}</button>
            ) : null}
          </div>
        ) : null}

        {ok && tab === 'overview' ? <Overview t={t} bump={bump} /> : null}
        {ok && tab === 'processes' ? <Processes t={t} bump={bump} propose={propose} /> : null}
        {ok && tab === 'history' ? <History t={t} bump={bump} /> : null}
        {ok && tab === 'services' ? <Services t={t} bump={bump} /> : null}
      </div>
      <div className="argus-foot">
        {installed ? (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button className="argus-btn" disabled={busy} onClick={() => propose({ op: 'open-window' })}>{t('openWindow')}</button>
            <span className="argus-note" style={{ flex: 1 }}>{installed.version ? 'v' + installed.version : ''}{status?.engineSource === 'bundled' ? ' · ' + t('engineBundled') : ''}</span>
          </div>
        ) : null}
        <div className="argus-note">{t('openNativeHint')}</div>
        <div className="argus-note">{t('privacyNote')}</div>
      </div>
      {confirm ? (
        <div className="argus-modal-mask" onClick={() => setConfirm(null)}>
          <div className="argus-modal" onClick={e => e.stopPropagation()}>
            <h3>{t('confirmTitle')}</h3>
            <div className="summary">{(() => {
              const d = confirm.detail
              if (!d) return confirm.summary
              const fill = (s: string) => s.replace('{label}', d.label ?? '').replace('{pid}', String(d.pid ?? '')).replace('{priority}', d.priority ?? '').replace('{path}', d.path ?? '')
              if (d.op === 'kill') return fill(t('opKillSummary'))
              if (d.op === 'priority') return fill(t('opPrioritySummary'))
              if (d.op === 'reveal') return fill(t('opRevealSummary'))
              return t('opOpenSummary')
            })()}</div>
            <div className="argus-note">{t('confirmHint')}</div>
            <div className="row">
              <button className="argus-btn" onClick={() => setConfirm(null)}>{t('cancel')}</button>
              <button className="argus-btn danger" disabled={busy} onClick={() => void doConfirm()}>{t('confirm')}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
