/** Pulse monitor panel — v4 design: bento cards, DSH-neutral tokens, mono
 * numerals, process tree + batch ops, history range/multi-metric, device
 * selectors, keyboard-first. Real engine data on every OS. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { get, post, errorMessage } from './api.ts'

type T = (key: string) => string

export function ArgusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6.4" stroke="currentColor" strokeWidth="1.3" />
      <path d="M3.6 8h2l1.2-2.6 1.6 5.2 1.2-2.6h2.8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function ArgusTabTitle({ t }: { t: T }) {
  return <span className="argus-title"><ArgusIcon />{t('title')}</span>
}

export function ArgusGlobalPage(props: { t: T }) {
  return <ArgusPanel t={props.t} />
}

const fmt = (v: unknown, d = 1): string => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : '—')
const heat = (v: number, hi: number, mid: number) => (v > hi ? 'h4' : v > mid ? 'h3' : v > mid / 3 ? 'h2' : '')

const loadLS = (k: string, d: any) => { try { const v = localStorage.getItem('pulse.' + k); return v == null ? d : JSON.parse(v) } catch { return d } }
const saveLS = (k: string, v: any) => { try { localStorage.setItem('pulse.' + k, JSON.stringify(v)) } catch { /* ignore */ } }

function Spark({ values, unit }: { values: (number | null)[]; unit?: string }) {
  const [tip, setTip] = useState<{ x: number; v: number } | null>(null)
  const vals = values.filter((v): v is number => typeof v === 'number')
  if (vals.length < 2) return null
  const max = Math.max(...vals, 1)
  const pts = values.map((v, i) => (i / (values.length - 1)) * 100 + ',' + (34 - ((typeof v === 'number' ? v : 0) / max) * 30))
  const last = values[values.length - 1]
  return (
    <span style={{ position: 'relative', display: 'block' }}>
      <svg className="p-spark" viewBox="0 0 100 36" preserveAspectRatio="none"
        onMouseMove={e => { const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect(); const i = Math.round(((e.clientX - r.left) / r.width) * (values.length - 1)); const v = values[i]; if (typeof v === 'number') setTip({ x: (i / (values.length - 1)) * 100, v }) }}
        onMouseLeave={() => setTip(null)}>
        <polygon className="area" points={'0,36 ' + pts.join(' ') + ' 100,36'} />
        <polyline points={pts.join(' ')} />
        <circle className="end" cx="100" cy={34 - ((typeof last === 'number' ? last : 0) / max) * 30} r="2" />
        {tip ? <line x1={tip.x} x2={tip.x} y1="0" y2="36" stroke="var(--dsw-alias-label-tertiary, #adb2b8)" strokeWidth="0.4" /> : null}
      </svg>
      {tip ? <span className="p-chip" style={{ position: 'absolute', left: Math.min(80, tip.x) + '%', top: -18, zIndex: 5 }}>{fmt(tip.v, 1)}{unit ?? ''}</span> : null}
    </span>
  )
}

function Gauge({ pct }: { pct: number }) {
  const p = Math.max(0, Math.min(100, pct || 0))
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <circle className="bg" cx="32" cy="32" r="26" />
      <circle className="fg" cx="32" cy="32" r="26" strokeDasharray={(p / 100) * 163.4 + ' 163.4'} />
    </svg>
  )
}

export function ArgusPanel({ t }: { t: T }) {
  const [tab, setTab] = useState<'overview' | 'processes' | 'history' | 'services'>('overview')
  const [ov, setOv] = useState<any>(null)
  const [err, setErr] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [paused, setPaused] = useState(false)
  const [compact, setCompact] = useState(false)
  const [filter, setFilter] = useState('')
  const [sort, setSort] = useState('cpu')
  const [tree, setTree] = useState(false)
  const [rows, setRows] = useState<any[]>([])
  const [sel, setSel] = useState<Set<number>>(new Set())
  const [detail, setDetail] = useState<any>(null)
  const [range, setRange] = useState(60)
  const [keys, setKeys] = useState<string[]>(['cpu', 'memory'])
  const [series, setSeries] = useState<any>(null)
  const [events, setEvents] = useState<any[]>([])
  const [services, setServices] = useState<any[]>([])
  const [startup, setStartup] = useState<any[]>([])
  const [diskIdx, setDiskIdx] = useState(0)
  const [netIdx, setNetIdx] = useState(0)
  const [confirm, setConfirm] = useState<{ nonces: string[]; summary: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [alertOpen, setAlertOpen] = useState(true)
  const searchRef = useRef<HTMLInputElement>(null)
  const [group, setGroup] = useState<'flat' | 'tree' | 'group'>('flat')
  const [menu, setMenu] = useState<{ x: number; y: number; row: any } | null>(null)
  const [extra, setExtra] = useState<any>(null)
  const [svcFilter, setSvcFilter] = useState('')
  const [memDetail, setMemDetail] = useState<any>(null)
  const [gpuList, setGpuList] = useState<any[]>([])
  const [batt, setBatt] = useState<any>(null)
  const [diskInfo, setDiskInfo] = useState<any>(null)
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [follow, setFollow] = useState(true)
  const [hiddenDev, setHiddenDev] = useState<string[]>(loadLS('hiddenDev', []))
  const procBuf = useRef<Record<number, number[]>>({})
  const devBuf = useRef<Record<string, number[]>>({ diskR: [], diskW: [], netRx: [], netTx: [], batt: [] })
  const [timeline, setTimeline] = useState<any[]>([])
  const [devCurves, setDevCurves] = useState(false)
  const liveBuf = useRef<Record<string, number[]>>({ cpu: [], memory: [], diskRead: [], diskWrite: [], netRx: [], netTx: [] })

  const loadOverview = useCallback(async () => {
    try {
      const v = await get('/overview')
      setOv(v); setErr(null)
      const b = liveBuf.current
      const push = (k: string, val: number) => { b[k] = [...(b[k] ?? []), val].slice(-60) }
      push('cpu', v?.cpu?.usagePercent ?? 0)
      push('memory', v?.memory?.usedPercent ?? 0)
      push('diskRead', (v?.disks ?? []).reduce((a: number, d: any) => a + (d.readKiBps ?? 0), 0))
      push('diskWrite', (v?.disks ?? []).reduce((a: number, d: any) => a + (d.writeKiBps ?? 0), 0))
      push('netRx', (v?.networkAdapters ?? []).reduce((a: number, n: any) => a + (n.receiveKiBps ?? 0), 0))
      push('netTx', (v?.networkAdapters ?? []).reduce((a: number, n: any) => a + (n.sendKiBps ?? 0), 0))
      const db = devBuf.current
      const dpush = (k: string, val: number) => { db[k] = [...(db[k] ?? []), val].slice(-120) }
      const d0 = (v?.disks ?? [])[diskIdx] ?? (v?.disks ?? [])[0]
      const n0 = (v?.networkAdapters ?? [])[netIdx] ?? (v?.networkAdapters ?? [])[0]
      dpush('diskR', d0?.readKiBps ?? 0); dpush('diskW', d0?.writeKiBps ?? 0)
      dpush('netRx', n0?.receiveKiBps ?? 0); dpush('netTx', n0?.sendKiBps ?? 0)
      if (batt?.percent != null) dpush('batt', batt.percent)
    } catch (e) { setErr(errorMessage(e)) }
  }, [])
  useEffect(() => {
    void loadOverview()
    void get('/processes', { sort: 'cpu', limit: 5 }).then(v => setRows(v?.processes ?? [])).catch(() => undefined)
    void get('/history', { keys: 'cpu,memory,diskRead,diskWrite,netRx,netTx', minutes: 60, points: 90 }).then(setSeries).catch(() => undefined)
    if (paused) return
    const id = setInterval(() => { if (!document.hidden) void loadOverview() }, 5000)
    return () => clearInterval(id)
  }, [loadOverview, paused])
  useEffect(() => {
    if (tab !== 'processes') return
    const load = async () => {
      try { const v = await get('/processes', { sort, limit: compact ? 100 : 40, name: filter }); setRows(v?.processes ?? []); setErr(null); for (const r of v?.processes ?? []) { const b = procBuf.current[r.pid] ?? []; procBuf.current[r.pid] = [...b, r.cpuPercent ?? 0].slice(-40) } } catch (e) { setErr(errorMessage(e)) }
    }
    void load()
    if (paused) return
    const id = setInterval(() => { if (!document.hidden) void load() }, 4000)
    return () => clearInterval(id)
  }, [tab, sort, filter, compact, paused])
  useEffect(() => {
    if (tab !== 'history') return
    void get('/history', { keys: keys.join(','), minutes: range, points: 90 }).then(setSeries).catch(() => setSeries(null))
    void get('/events', { hours: Math.max(1, Math.round(range / 60)) }).then(v => setEvents(v?.events ?? [])).catch(() => setEvents([]))
  }, [tab, range, keys])
  useEffect(() => {
    if (tab !== 'services') return
    void get('/services').then(v => setServices(v?.services ?? [])).catch(() => setServices([]))
    void get('/startup').then(v => setStartup(v?.startup ?? [])).catch(() => setStartup([]))
  }, [tab])
  useEffect(() => {
    void get('/sys/memory').then(setMemDetail).catch(() => undefined)
    void get('/sys/gpus').then(v => setGpuList(v?.gpus ?? [])).catch(() => undefined)
    void get('/sys/battery').then(setBatt).catch(() => undefined)
    const bid = setInterval(() => { if (!document.hidden) void get('/sys/battery').then(setBatt).catch(() => undefined) }, 60000)
    return () => clearInterval(bid)
  }, [])
  useEffect(() => {
    const d = (ov?.disks ?? [])[diskIdx]
    if (d?.mount || d?.name) void get('/sys/disk', { path: d.mount ?? '/' }).then(setDiskInfo).catch(() => undefined)
  }, [diskIdx, ov?.disks?.[diskIdx]?.mount])
  useEffect(() => {
    if (detail?.pid) void get('/process/extra', { pid: detail.pid }).then(setExtra).catch(() => setExtra(null))
    else setExtra(null)
  }, [detail])
  useEffect(() => {
    if (tab !== 'history') return
    void get('/events', { hours: Math.min(720, Math.max(1, Math.round(range / 60))) }).then(v => setTimeline(v?.timeline ?? [])).catch(() => setTimeline([]))
  }, [tab, range])
  useEffect(() => {
    if (tab !== 'history' || !follow) return
    const id = setInterval(() => {
      if (document.hidden) return;
      void get('/history', { keys: keys.join(','), minutes: range, points: 90 }).then(setSeries).catch(() => undefined)
    }, 10000)
    return () => clearInterval(id)
  }, [tab, follow, keys, range])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); searchRef.current?.focus() }
      if (e.key === 'Escape') { setMenu(null); setConfirm(null); setDetail(null) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(null), 3500)
    return () => clearTimeout(id)
  }, [notice])

  const toggleDev = (k: string) => setHiddenDev(h => { const n = h.includes(k) ? h.filter(x => x !== k) : [...h, k]; saveLS('hiddenDev', n); return n })
  const proposeSys = async (body: any) => {
    setBusy(true); setErr(null)
    try { const p = await post('/sys/propose', body); setConfirm({ nonces: [p.nonce], summary: p.summary }) }
    catch (e) { setErr(errorMessage(e)) }
    finally { setBusy(false) }
  }
  const copyText = (s: string) => { void navigator.clipboard?.writeText(s); setNotice(t('pvCopied')) }
  const proposeMany = async (bodies: any[], summary: string) => {
    setBusy(true); setErr(null)
    try {
      const nonces: string[] = []
      for (const b of bodies) { const p = await post('/operations/propose', b); nonces.push(p.nonce) }
      setConfirm({ nonces, summary })
    } catch (e) { setErr(errorMessage(e)) }
    finally { setBusy(false) }
  }
  const doConfirm = async () => {
    if (!confirm) return
    setBusy(true)
    try {
      for (const n of confirm.nonces) await post('/operations/confirm', { nonce: n })
      setNotice(t('confirm')); setConfirm(null); setSel(new Set())
      void loadOverview()
    } catch (e) { setErr(errorMessage(e)); setConfirm(null) }
    finally { setBusy(false) }
  }

  const groupOf = (r: any): string => {
    const exe = String(r.exe ?? '')
    if (navigator.platform.includes('Win')) return exe.startsWith('C:\\Windows') ? t('grpSystem') : t('grpApp')
    if (exe.startsWith('/Applications') || exe.startsWith('/System/Applications')) return t('grpApp')
    if (exe.startsWith('/System') || exe.startsWith('/usr/libexec') || exe.startsWith('/usr/sbin')) return t('grpSystem')
    return t('grpBackground')
  }
  const treeRows = useMemo(() => {
    if (group === 'group') {
      const buckets: Record<string, any[]> = {}
      for (const r of rows) { const g = groupOf(r); (buckets[g] = buckets[g] ?? []).push(r) }
      const out: any[] = []
      for (const g of [t('grpApp'), t('grpBackground'), t('grpSystem')]) for (const r of buckets[g] ?? []) out.push({ ...r, depth: 0, grp: g })
      return out
    }
    if (!tree) return rows.map(r => ({ ...r, depth: 0 }))
    const byPid = new Map(rows.map(r => [r.pid, r]))
    const out: any[] = []
    const walk = (r: any, depth: number) => { out.push({ ...r, depth }); rows.filter(c => c.parentPid === r.pid && byPid.has(c.pid)).forEach(c => walk(c, depth + 1)) }
    rows.filter(r => !byPid.has(r.parentPid)).forEach(r => walk(r, 0))
    return out
  }, [rows, tree, group])

  const leaks: any[] = ov?.suspectedLeaks ?? []
  const disks: any[] = ov?.disks ?? []
  const nets: any[] = ov?.networkAdapters ?? []
  const disk = disks[diskIdx] ?? disks[0] ?? {}
  const net = nets[netIdx] ?? nets[0] ?? {}
  const cpuSeries = series?.series?.cpu?.mean ?? []
  const memSeries = series?.series?.memory?.mean ?? []
  const sparkVals = (k: string): (number | null)[] => {
    const m = series?.series?.[k]?.mean ?? []
    const nums = m.filter((v: any) => typeof v === 'number')
    return nums.length > 8 ? m : (liveBuf.current[k] ?? [])
  }

  return (
    <div className={'p-panel' + (compact ? ' compact' : '')}>
      <div className="p-head">
        <h1><ArgusIcon /> {t('title')}</h1>
        <span className={'p-badge' + (ov ? '' : ' warn')}>{ov ? t('engineOk') : t('engineOffline')}</span>
        <span className="sp" />
        <button className="p-btn" onClick={() => void loadOverview()}>{t('refresh')}</button>
      </div>
      <div className="p-cmdbar">
        <span className="p-search">⌕<input ref={searchRef} placeholder={t('filterName')} value={filter} onChange={e => { setFilter(e.target.value); setTab('processes') }} /></span>
        <span className="sp" />
        <span className="p-seg">
          <button className={compact ? '' : 'on'} onClick={() => setCompact(false)}>{t('comfort')}</button>
          <button className={compact ? 'on' : ''} onClick={() => setCompact(true)}>{t('compact')}</button>
        </span>
        <button className="p-btn" onClick={() => setPaused(!paused)}>{paused ? t('resumeSampling') : t('pause')}</button>
        <span className="p-kbd">/</span>
      </div>
      {err ? <div className="p-error">{err}</div> : null}
      {notice ? <div className="p-success">{notice}</div> : null}
      {leaks.length > 0 && alertOpen ? (
        <div className="p-alert">● {t('leaks')}: {leaks.map((l: any) => l.name + ' (PID ' + l.pid + ') ' + l.count + ' (+' + l.growth + ')').join('; ')}
          <button className="x" onClick={() => setAlertOpen(false)}>{t('collapse')}</button>
        </div>
      ) : null}
      <div className="p-tabs">
        {(['overview', 'processes', 'history', 'services'] as const).map(k => (
          <button key={k} className={'p-tab' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>{t(k)}</button>
        ))}
      </div>
      <div className="p-scroll">
        {tab === 'overview' && !ov ? (
          <div className="p-bento">{[0, 1, 2, 3, 4, 5].map(i => <div key={i} className={'p-card p-skel' + (i === 0 ? ' c-cpu' : i === 5 ? ' c-proc' : '')} style={{ minHeight: i === 0 ? 220 : i === 5 ? 160 : 110 }} />)}</div>
        ) : null}
        {tab === 'overview' && ov ? (
          <div className="p-bento">
            <div className="p-card c-cpu">
              <div className="p-lab">CPU <span className="dot" /></div>
              <div className="p-gaugerow">
                <Gauge pct={ov?.cpu?.usagePercent ?? 0} />
                <div>
                  <div className="p-big">{fmt(ov?.cpu?.usagePercent)}<small>%</small></div>
                  <div className="p-sub">{ov?.cpu?.name ?? ''} · {ov?.cpu?.cores ?? '—'} cores</div>
                </div>
              </div>
              <div className="p-cores">{(ov?.cpu?.perCore ?? []).map((v: number, i: number) => <i key={i} style={{ height: Math.max(4, Math.min(100, v)) + '%' }} title={fmt(v) + '%'} />)}</div>
              <div className="p-ticks"><span>{ov?.cpu?.cores ?? '—'} cores</span><span>load {fmt(Math.max(...(ov?.cpu?.perCore ?? [0])))}%</span></div>
              <div className="p-chips">
                {(ov?.cpu?.frequencyMhz ?? 0) > 0 ? <span className="p-chip"><b>{fmt(ov?.cpu?.frequencyMhz, 0)}</b> MHz</span> : null}
                {(() => { const t = (ov?.temperatures ?? []).map((x: any) => x.celsius).filter((c: number) => Number.isFinite(c) && c > 0 && c < 110); return t.length ? <span className="p-chip"><b>{fmt(Math.max(...t), 0)}</b> °C</span> : null })()}
                <span className="p-chip"><b>{ov?.cpu?.cores ?? '—'}</b> {t('cores')}</span>
                {(ov?.cpu?.physicalCores ?? 0) > 0 ? <span className="p-chip"><b>{ov?.cpu?.physicalCores}</b> {t('physical')}</span> : null}
                {(ov?.cpu?.perCoreFreq ?? []).some((f: number) => f > 0) ? <span className="p-chip">{t('perCoreFreq')} {(ov?.cpu?.perCoreFreq ?? []).filter((f: number) => f > 0).map((f: number) => fmt(f / 1000, 1)).join('/')}</span> : null}
              </div>
            </div>
            <div className="p-card c-mem">
              <div className="p-lab">{t('memory')}</div>
              <div className="p-big">{fmt(ov?.memory?.usedPercent, 0)}<small>%</small></div>
              <div className="p-membar"><i style={{ width: (ov?.memory?.usedPercent ?? 0) + '%' }} /></div>
              <div className="p-legend"><span>{t('used')} <b>{fmt((ov?.memory?.usedMiB ?? 0) / 1024, 1)}</b></span><span>{t('total')} <b>{fmt((ov?.memory?.totalMiB ?? 0) / 1024, 1)} GiB</b></span></div>
              {(ov?.memory?.swapTotalMiB ?? 0) > 0 ? (
                <>
                  <div className="p-membar" style={{ marginTop: 8, opacity: 0.75 }}><i style={{ width: Math.min(100, ((ov?.memory?.swapUsedMiB ?? 0) / (ov?.memory?.swapTotalMiB ?? 1)) * 100) + '%', background: 'var(--dsw-alias-label-secondary, #81858c)' }} /></div>
                  <div className="p-legend"><span>swap <b>{fmt((ov?.memory?.swapUsedMiB ?? 0) / 1024, 1)}</b> / {fmt((ov?.memory?.swapTotalMiB ?? 0) / 1024, 1)} GiB</span></div>
                </>
              ) : null}
              <div className="p-chips">
                <span className="p-chip"><b>{fmt((ov?.memory?.availableMiB ?? 0) / 1024, 1)}</b> GiB {t('available')}</span>
                {memDetail?.cached != null ? <span className="p-chip"><b>{fmt(memDetail.cached / 1073741824, 1)}</b> GiB {t('cached')}</span> : null}
                {memDetail?.compressed != null ? <span className="p-chip"><b>{fmt(memDetail.compressed / 1073741824, 1)}</b> GiB {t('compressed')}</span> : null}
                {memDetail?.wired != null ? <span className="p-chip"><b>{fmt(memDetail.wired / 1073741824, 1)}</b> GiB {t('wired')}</span> : null}
              </div>
            </div>
            {!hiddenDev.includes('gpu') && (gpuList.length ?? 0) > 0 ? (
              <div className="p-card c-gpu">
                <div className="p-lab">GPU</div>
                <div className="p-big">{fmt(gpuList[0]?.usagePercent ?? 0, 0)}<small>%</small></div>
                <div className="p-sub">{gpuList[0]?.name ?? ''}</div>
                <Spark values={sparkVals('cpu')} />
              </div>
            ) : null}
            {!hiddenDev.includes('net') ? <div className="p-card c-net">
              <div className="p-lab"><span className="p-tag">NET</span>
                <select className="p-select" style={{ height: 22, fontSize: 10 }} value={netIdx} onChange={e => setNetIdx(Number(e.target.value))}>
                  {nets.map((n: any, i: number) => <option key={i} value={i}>{n.name}</option>)}
                </select>
              </div>
              <div className="p-big" style={{ fontSize: 22 }}>↓ {fmt(net.receiveKiBps, 0)}<small> KiB/s</small></div>
              <div className="p-sub">↑ {fmt(net.sendKiBps, 0)} KiB/s</div>
              <Spark values={sparkVals('netRx')} unit=" KiB/s" />
            </div> : null}
            {!hiddenDev.includes('disk') ? <div className={'p-card c-disk' + ((ov?.gpus?.length ?? 0) > 0 ? '' : ' wide')}>
              <div className="p-lab"><span className="p-tag">DISK</span>
                <select className="p-select" style={{ height: 22, fontSize: 10 }} value={diskIdx} onChange={e => setDiskIdx(Number(e.target.value))}>
                  {disks.map((d: any, i: number) => <option key={i} value={i}>{d.name || d.mount}</option>)}
                </select>
              </div>
              <div className="p-big" style={{ fontSize: 22 }}>{fmt(disk.readKiBps, 0)}<small> R KiB/s</small></div>
              <div className="p-sub">W {fmt(disk.writeKiBps, 0)} KiB/s · {fmt((disk.availableBytes ?? 0) / 1073741824, 0)} GiB free{diskInfo?.ssd != null ? (diskInfo.ssd ? ' · SSD' : ' · HDD') : ''}{diskInfo?.smart ? ' · SMART ' + diskInfo.smart : ''}</div>
              <Spark values={sparkVals('diskRead')} unit=" KiB/s" />
            </div> : null}
            <div className="p-card c-proc">
              <div className="p-lab">{t('processes')} · top 5 <button className="p-more" onClick={() => setTab('processes')}>{t('viewAll').replace('{n}', String(ov?.processes?.count ?? rows.length))}</button></div>
              <table className="p-table">
                <thead><tr><th>{t('name')}</th><th className="n">PID</th><th className="n">CPU %</th><th className="n">{t('memoryMiB')}</th><th className="n">{t('diskRate')}</th></tr></thead>
                <tbody>
                  {rows.slice(0, 5).map((r: any) => (
                    <tr key={r.pid}><td className="nm">{r.name}</td><td className="n">{r.pid}</td><td className={'n ' + heat(r.cpuPercent ?? 0, 30, 8)}>{fmt(r.cpuPercent)}<span className="p-bar"><i style={{ width: Math.min(100, r.cpuPercent ?? 0) + '%', background: 'var(--dsw-alias-bg-brand, #2563eb)' }} /></span></td><td className="n">{fmt(r.memoryMiB, 0)}</td><td className="n">{fmt(r.diskReadKiBps, 0)}/{fmt(r.diskWriteKiBps, 0)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
        {tab === 'processes' ? (
          <>
            <div className="p-toolbar">
              <span className="p-note">{t('sortBy')}</span>
              <select className="p-select" value={sort} onChange={e => setSort(e.target.value)}>
                <option value="cpu">CPU</option><option value="memory">{t('memory')}</option><option value="disk">{t('disk')}</option>
              </select>
              <span className="p-seg">
                <button className={group === 'flat' ? 'on' : ''} onClick={() => { setGroup('flat'); setTree(false) }}>{t('flat')}</button>
                <button className={group === 'tree' ? 'on' : ''} onClick={() => { setGroup('tree'); setTree(true) }}>{t('tree')}</button>
                <button className={group === 'group' ? 'on' : ''} onClick={() => setGroup('group')}>{t('grp')}</button>
              </span>
              <span style={{ flex: 1 }} />
              <span className="p-note">{rows.length} / {ov?.processes?.count ?? '—'}</span>
            </div>
            {sel.size > 0 ? (
              <div className="p-batch">
                <span>{t('selectedN').replace('{n}', String(sel.size))}</span>
                <button className="p-btn mini danger" disabled={busy} onClick={() => void proposeMany([...sel].map(pid => ({ op: 'kill', pid })), t('batchKill').replace('{n}', String(sel.size)))}>{t('batchKill').replace('{n}', String(sel.size))}</button>
                <select className="p-select" style={{ height: 22, fontSize: 11 }} defaultValue="" onChange={e => { const v = e.target.value; if (v) void proposeMany([...sel].map(pid => ({ op: 'priority', pid, priority: v })), t('batchPriority') + ' → ' + v + ' × ' + sel.size + ': PID ' + [...sel].join(', ')); e.target.value = '' }}>
                  <option value="">{t('batchPriority')}</option>
                  {['Idle', 'BelowNormal', 'Normal', 'AboveNormal', 'High'].map(c => <option key={c} value={c}>{c}</option>)}
                </select>
                <button className="p-btn mini" onClick={() => setSel(new Set())}>{t('cancel')}</button>
              </div>
            ) : null}
            <table className="p-table">
              <thead><tr><th style={{ width: 28 }}><input type="checkbox" className="p-check" checked={sel.size > 0 && sel.size === rows.length} onChange={e => setSel(e.target.checked ? new Set(rows.map(r => r.pid)) : new Set())} /></th><th>{t('name')}</th><th className="n">PID</th><th className="n">CPU %</th><th className="n">{t('memoryMiB')}</th><th className="n">{t('diskRate')}</th><th className="n">{t('actions')}</th></tr></thead>
              <tbody>
                {treeRows.map((r: any) => (
                  <tr key={r.pid} className={sel.has(r.pid) ? 'sel' : ''} onContextMenu={ev => { ev.preventDefault(); setMenu({ x: ev.clientX, y: ev.clientY, row: r }) }}>
                    <td><input type="checkbox" className="p-check" checked={sel.has(r.pid)} onChange={e => { const n = new Set(sel); if (e.target.checked) n.add(r.pid); else n.delete(r.pid); setSel(n) }} /></td>
                    <td className="nm"><span className="p-tree-indent" style={{ width: (r.depth ?? 0) * 14 }} />{r.grp ? <span className="p-tag" style={{ marginRight: 6 }}>{r.grp}</span> : null}{r.name}</td>
                    <td className="n">{r.pid}</td>
                    <td className={'n ' + heat(r.cpuPercent ?? 0, 30, 8)}>{fmt(r.cpuPercent)}<span className="p-bar"><i style={{ width: Math.min(100, r.cpuPercent ?? 0) + '%', background: 'var(--dsw-alias-bg-brand, #2563eb)' }} /></span></td>
                    <td className={'n ' + heat(r.memoryMiB ?? 0, 800, 300)}>{fmt(r.memoryMiB, 0)}</td>
                    <td className="n">{fmt(r.diskReadKiBps, 0)}/{fmt(r.diskWriteKiBps, 0)}</td>
                    <td className="n">
                      <button className="p-btn mini" onClick={() => setDetail(detail?.pid === r.pid ? null : r)}>{t('details')}</button>{' '}
                      <button className="p-btn mini danger" disabled={busy} onClick={() => void proposeMany([{ op: 'kill', pid: r.pid }], t('kill') + ' ' + r.name + ' (PID ' + r.pid + ')')}>{t('kill')}</button>
                    </td>
                  </tr>
                ))}
                {detail ? (
                  <tr><td colSpan={7} className="p-note" style={{ padding: 10 }}>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
                      <button className="p-btn mini" onClick={() => copyText(detail.name ?? '')}>{t('copyName')}</button>
                      <button className="p-btn mini" onClick={() => copyText(String(detail.pid))}>{t('copyPid')}</button>
                      <button className="p-btn mini" onClick={() => copyText(detail.exe ?? '')}>{t('copyPath')}</button>
                      <button className="p-btn mini" onClick={() => copyText((detail.cmd ?? []).join(' '))}>{t('copyCmd')}</button>
                      <button className="p-btn mini" onClick={() => void proposeMany([{ op: 'eco', pid: detail.pid }], t('eco') + ' ' + detail.name)}>{t('eco')}</button>
                      <button className="p-btn mini" onClick={() => void proposeMany([{ op: 'suspend', pid: detail.pid }], t('suspend') + ' ' + detail.name)}>{t('suspend')}</button>
                      <button className="p-btn mini" onClick={() => void proposeMany([{ op: 'resume', pid: detail.pid }], t('resume') + ' ' + detail.name)}>{t('resume')}</button>
                      {navigator.platform.includes('Win') ? (
                        <>
                          <select className="p-select" style={{ height: 22, fontSize: 10 }} defaultValue="2" onChange={e => void proposeMany([{ op: 'io_priority', pid: detail.pid, value: Number(e.target.value) }], t('ioPriority') + ' ' + detail.name)}>
                            <option value="0">{t('ioPriority')} 0</option><option value="1">1</option><option value="2">2</option><option value="3">3</option>
                          </select>
                          <select className="p-select" style={{ height: 22, fontSize: 10 }} defaultValue="5" onChange={e => void proposeMany([{ op: 'mem_priority', pid: detail.pid, value: Number(e.target.value) }], t('memPriority') + ' ' + detail.name)}>
                            <option value="0">{t('memPriority')} 0</option><option value="3">3</option><option value="5">5</option>
                          </select>
                        </>
                      ) : null}
                    </div>
                    {detail.exe ?? ''} · parent {detail.parentPid ?? '—'} · children {(detail.children ?? []).length} · {detail.status}
                    {extra ? <span> · {t('user')} {extra.user ?? '—'} · {t('fds')} {extra.fds ?? '—'}{extra.hasWindow ? ' · ' + t('hasWindow') : ''}</span> : null}
                    {(procBuf.current[detail.pid] ?? []).length > 1 ? <div style={{ width: 220, marginTop: 6 }}><Spark values={procBuf.current[detail.pid]} /></div> : null}
                    {detail.cmd?.length ? <div className="p-mono" style={{ fontSize: 10, marginTop: 4 }}>{detail.cmd.join(' ')}</div> : null}
                    {(extra?.connections ?? []).length ? <div className="p-mono" style={{ fontSize: 10, marginTop: 4 }}>{extra.connections.slice(0, 12).map((c: any, i: number) => <div key={i}>{c.proto} {c.local} {c.remote ?? ''} {c.state ?? ''}</div>)}</div> : null}
                  </td></tr>
                ) : null}
              </tbody>
            </table>
          </>
        ) : null}
        {tab === 'history' ? (
          <div style={{ padding: '14px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="p-toolbar" style={{ padding: 0 }}>
              <span className="p-note">{t('range')}</span>
              <span className="p-seg">{[15, 60, 360, 1440, 10080, 43200].map(m => <button key={m} className={range === m ? 'on' : ''} onClick={() => setRange(m)}>{m < 60 ? m + 'm' : m < 1440 ? m / 60 + 'h' : m / 1440 + 'd'}</button>)}</span>
              <button className={'p-btn mini' + (devCurves ? ' primary' : '')} onClick={() => setDevCurves(!devCurves)}>{t('devCurves')}</button>
              <label className="p-note" style={{ display: 'inline-flex', gap: 4, alignItems: 'center', marginLeft: 12 }}>
                <input type="checkbox" className="p-check" checked={follow} onChange={e => setFollow(e.target.checked)} />{t('follow')}
              </label>
              <span className="p-note" style={{ marginLeft: 8 }}>{t('customRange')}</span>
              <input type="datetime-local" className="p-addr" style={{ flex: '0 0 150px', height: 22, fontSize: 10 }} value={customFrom} onChange={e => setCustomFrom(e.target.value)} />
              <input type="datetime-local" className="p-addr" style={{ flex: '0 0 150px', height: 22, fontSize: 10 }} value={customTo} onChange={e => setCustomTo(e.target.value)} />
              <button className="p-btn mini" onClick={() => {
                if (!customFrom || !customTo) return
                const mins = Math.max(1, Math.round((new Date(customTo).getTime() - new Date(customFrom).getTime()) / 60000))
                setRange(Math.min(43200, mins))
                void get('/history', { keys: keys.join(','), minutes: Math.min(43200, mins), points: 120 }).then(setSeries).catch(() => undefined)
              }}>{t('apply')}</button>
              <span className="p-note" style={{ marginLeft: 12 }}>{t('metrics')}</span>
              {['cpu', 'memory', 'diskRead', 'diskWrite', 'netRx', 'netTx', 'cpuTemp', 'cpuFreq', 'memAvailable', 'procCount'].map(k => (
                <label key={k} className="p-note" style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                  <input type="checkbox" className="p-check" checked={keys.includes(k)} onChange={e => setKeys(e.target.checked ? [...keys, k] : keys.filter(x => x !== k))} />{k}
                </label>
              ))}
            </div>
            {keys.map(k => (
              <div className="p-card" key={k}>
                <div className="p-lab">{k} <span>{fmt(Math.max(...(series?.series?.[k]?.max ?? [0]).filter((v: any) => typeof v === 'number')), 1)}</span></div>
                <Spark values={series?.series?.[k]?.mean ?? []} />
                <div className="p-ticks"><span>-{range < 60 ? range + 'm' : range / 60 + 'h'}</span><span>now</span></div>
              </div>
            ))}
            <div className="p-card">
              <div className="p-lab">{t('events')}</div>
              {events.length === 0 ? <div className="p-note">{t('noEvents')}</div> : events.map((e: any, i: number) => (
                <div key={i} className="p-note">{new Date(e.from * 1000).toLocaleString()} → {new Date(e.to * 1000).toLocaleTimeString()} · {e.kind} peak {fmt(e.peak)}%</div>
              ))}
            </div>
          </div>
        ) : null}
        {tab === 'history' && devCurves ? (
          <div className="p-card">
            <div className="p-lab">{t('devCurves')} · {disk?.name || disk?.mount || 'disk'} / {net?.name || 'net'}{batt?.percent != null ? ' / batt' : ''}</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
              <div><div className="p-note">disk R</div><Spark values={devBuf.current.diskR} unit=" KiB/s" /></div>
              <div><div className="p-note">disk W</div><Spark values={devBuf.current.diskW} unit=" KiB/s" /></div>
              <div><div className="p-note">net RX</div><Spark values={devBuf.current.netRx} unit=" KiB/s" /></div>
              <div><div className="p-note">net TX</div><Spark values={devBuf.current.netTx} unit=" KiB/s" /></div>
              {batt?.percent != null ? <div><div className="p-note">{t('battery')}</div><Spark values={devBuf.current.batt} unit="%" /></div> : null}
            </div>
          </div>
        ) : null}
        {tab === 'history' && timeline.length ? (
          <div className="p-card">
            <div className="p-lab">{t('eventsTimeline')} · {timeline.length}</div>
            <div className="p-scroll" style={{ maxHeight: 200 }}>
              {timeline.slice(-60).reverse().map((e: any, i: number) => (
                <div key={i} className="p-shelfrow"><span className="p-tag">{e.kind}</span><span className="p-mono" style={{ fontSize: 10 }}>{new Date(e.ts * 1000).toLocaleString()}</span><span style={{ fontSize: 11, flex: 1 }}>{e.msg}</span></div>
              ))}
            </div>
          </div>
        ) : null}
        {tab === 'services' ? (
          <div style={{ padding: '14px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="p-card">
              <div className="p-lab">{t('services')} · {services.length}
                <input className="p-addr" style={{ flex: '0 0 160px', height: 22, fontSize: 11 }} placeholder={t('filterServices')} value={svcFilter} onChange={e => setSvcFilter(e.target.value)} />
              </div>
              <table className="p-table">
                <thead><tr><th>{t('name')}</th><th>{t('state')}</th><th>{t('startType')}</th><th className="n">{t('actions')}</th></tr></thead>
                <tbody>{services.filter((s: any) => !svcFilter || String(s.name).toLowerCase().includes(svcFilter.toLowerCase())).slice(0, 80).map((s: any, i: number) => (
                  <tr key={i}><td className="nm">{s.name}</td><td>{s.state}</td><td>{s.startType ?? '—'}</td>
                    <td className="n">
                      {navigator.platform.includes('Win') ? (
                        <select className="p-select" style={{ height: 20, fontSize: 10, marginRight: 4 }} value={s.startType ?? 'demand'} onChange={e => void proposeSys({ kind: 'service', op: 'set_start_type', name: s.name, startType: e.target.value })}>
                          <option value="auto">auto</option><option value="demand">demand</option><option value="disabled">disabled</option>
                        </select>
                      ) : null}
                      <button className="p-btn mini" onClick={() => void proposeSys({ kind: 'service', op: s.state === 'running' || s.state === 'Running' ? 'stop' : 'start', name: s.name })}>{s.state === 'running' || s.state === 'Running' ? t('stop') : t('start')}</button>{' '}
                      <button className="p-btn mini danger" onClick={() => void proposeSys({ kind: 'service', op: 'delete', name: s.name })}>{t('delete')}</button>
                    </td></tr>
                ))}</tbody>
              </table>
            </div>
            <div className="p-card">
              <div className="p-lab">{t('startup')} · {startup.length}</div>
              <table className="p-table">
                <thead><tr><th>{t('name')}</th><th>{t('location')}</th><th className="n">{t('actions')}</th></tr></thead>
                <tbody>{startup.map((s: any, i: number) => (
                  <tr key={i}><td className="nm">{s.name}</td><td className="p-mono" style={{ fontSize: 10 }}>{s.location}</td>
                    <td className="n">
                      <button className="p-btn mini" onClick={() => void proposeSys({ kind: 'startup', op: 'disable', name: s.name, location: s.location })}>{t('disable')}</button>{' '}
                      <button className="p-btn mini" onClick={() => void proposeSys({ kind: 'startup', op: 'enable', name: s.name, location: s.location })}>{t('enable')}</button>{' '}
                      <button className="p-btn mini danger" onClick={() => void proposeSys({ kind: 'startup', op: 'delete', name: s.name, location: s.location })}>{t('delete')}</button>
                    </td></tr>
                ))}</tbody>
              </table>
            </div>
          </div>
        ) : null}
      </div>
      <div className="p-status">
        <span className="led">●</span>
        <span>{t('sampleAge')}: {fmt(ov?.sampleAgeSeconds)}s</span>
        <span>{ov?.processes?.count ?? '—'} {t('processes')}</span>
        <span>{t('uptime')} {fmt(ov?.uptimeHours, 0)}{t('hours')}</span>
        <span style={{ display: 'inline-flex', gap: 4 }}>
          {['net', 'disk', 'gpu'].map(k => <button key={k} className="p-btn mini" style={{ opacity: hiddenDev.includes(k) ? 0.4 : 1 }} onClick={() => toggleDev(k)}>{k.toUpperCase()}</button>)}
        </span>
        <span>{leaks.length} ALERTS</span>
        {batt?.percent != null ? <span>{t('battery')} {fmt(batt.percent, 0)}%{batt.charging ? ' ⚡' : batt.onAC ? ' 🔌' : ''}</span> : null}
        <span>{compact ? t('compact') : t('comfort')}</span>
      </div>
      {menu ? (
        <div className="p-menu-mask" onClick={() => setMenu(null)} onContextMenu={ev => { ev.preventDefault(); setMenu(null) }}>
          <div className="p-menu" style={{ left: Math.min(menu.x, window.innerWidth - 220), top: Math.min(menu.y, window.innerHeight - 340) }} onClick={ev => ev.stopPropagation()}>
            <button onClick={() => { setMenu(null); setDetail(menu.row) }}>{t('details')}</button>
            <button onClick={() => { setMenu(null); copyText(menu.row.name ?? '') }}>{t('copyName')}</button>
            <button onClick={() => { setMenu(null); copyText(String(menu.row.pid)) }}>{t('copyPid')}</button>
            <button onClick={() => { setMenu(null); copyText(menu.row.exe ?? '') }}>{t('copyPath')}</button>
            <button onClick={() => { setMenu(null); void proposeMany([{ op: 'eco', pid: menu.row.pid }], t('eco') + ' ' + menu.row.name) }}>{t('eco')}</button>
            <button onClick={() => { setMenu(null); void proposeMany([{ op: 'suspend', pid: menu.row.pid }], t('suspend') + ' ' + menu.row.name) }}>{t('suspend')}</button>
            <button onClick={() => { setMenu(null); void proposeMany([{ op: 'resume', pid: menu.row.pid }], t('resume') + ' ' + menu.row.name) }}>{t('resume')}</button>
            <button className="danger" onClick={() => { setMenu(null); void proposeMany([{ op: 'kill', pid: menu.row.pid }], t('kill') + ' ' + menu.row.name) }}>{t('kill')}</button>
          </div>
        </div>
      ) : null}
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
