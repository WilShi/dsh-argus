#!/usr/bin/env node
/** Mock Argus MCP bridge for development and tests on any OS.
 * Mirrors the REAL Argus v0.8.0 tool schemas and answer shapes
 * (crates/argus-app/src/automation/tools.rs + answers.rs) and the documented
 * refusal semantics (docs/guide/settings/ai-access.md).
 * Env: MOCK_REFUSAL=not-running|access-off|busy|identity|version-mismatch|warming-up
 * Data is simulated and deterministic; never represents a real machine. */
import { createInterface } from 'node:readline'

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const REFUSALS = {
  'not-running': 'Argus is not running.',
  'access-off': 'AI access is turned off in Argus.',
  'busy': 'Argus is busy answering another request.',
  'identity': 'Argus did not answer: it answers only programs of the same Windows user that are not sandboxed.',
  'version-mismatch': 'Argus answered in a form this program cannot read.',
  'warming-up': 'Argus has not taken its first sample yet.',
}
const refusal = process.env.MOCK_REFUSAL && REFUSALS[process.env.MOCK_REFUSAL]

let tick = 0
const wave = (seed, min, max) => {
  const t = tick / 7 + seed
  return Math.round((min + (max - min) * (0.5 + 0.5 * Math.sin(t))) * 10) / 10
}
const iso = ms => new Date(ms).toISOString()
const parseTime = (v, fallback) => {
  if (v === undefined || v === null || v === '') return fallback
  if (v === 'now') return Date.now()
  const t = Date.parse(v)
  return Number.isNaN(t) ? fallback : t
}
const range = (args, defaultHours) => {
  const to = parseTime(args?.to, Date.now())
  const from = parseTime(args?.from, to - defaultHours * 3_600_000)
  return { from, to }
}

const PROCESSES = [
  { pid: 4, name: 'System', description: 'NT Kernel & System', path: 'C:\\Windows\\System32\\ntoskrnl.exe' },
  { pid: 612, name: 'svchost.exe', description: 'Host Process for Windows Services', path: 'C:\\Windows\\System32\\svchost.exe' },
  { pid: 1288, name: 'explorer.exe', description: 'Windows Explorer', path: 'C:\\Windows\\explorer.exe' },
  { pid: 2412, name: 'chrome.exe', description: 'Google Chrome', path: '%LOCALAPPDATA%\\Google\\Chrome\\Application\\chrome.exe' },
  { pid: 3104, name: 'Code.exe', description: 'Visual Studio Code', path: '%LOCALAPPDATA%\\Programs\\Microsoft VS Code\\Code.exe' },
  { pid: 3890, name: 'dsh.exe', description: 'DeepSeek Harness', path: '%LOCALAPPDATA%\\Programs\\DeepSeek Harness\\dsh.exe' },
  { pid: 4222, name: 'argus.exe', description: 'Argus', path: 'C:\\Program Files\\Argus\\argus.exe' },
  { pid: 5110, name: 'Teams.exe', description: 'Microsoft Teams', path: '%LOCALAPPDATA%\\Microsoft\\Teams\\current\\Teams.exe' },
  { pid: 6023, name: 'OneDrive.exe', description: 'Microsoft OneDrive', path: '%LOCALAPPDATA%\\Microsoft\\OneDrive\\OneDrive.exe' },
  { pid: 7444, name: 'SearchHost.exe', description: 'Search application', path: 'C:\\Windows\\SystemApps\\SearchHost.exe' },
]

const rows = () => PROCESSES.map((p, i) => ({
  pid: p.pid, name: p.name, description: p.description,
  startedAt: iso(Date.now() - (i + 1) * 3_600_000),
  cpuPercent: wave(i * 1.7, 0, i === 3 ? 45 : 12),
  memoryMiB: wave(i * 2.3, 20, i === 3 ? 2400 : 600),
  diskReadKiBps: wave(i * 3.1, 0, 900), diskWriteKiBps: wave(i * 4.9, 0, 400),
  networkKiBps: wave(i * 5.7, 0, 250), gpuPercent: wave(i * 6.3, 0, i === 3 ? 30 : 4),
  gpuMemoryMiB: wave(i * 7.1, 0, 500),
  ...(i === 5 ? { flags: ['efficiencyMode'] } : {}),
}))

const overview = () => ({
  now: iso(Date.now()), sampledAt: iso(Date.now() - 800), sampleAgeSeconds: 0.8,
  uptimeHours: 73.4,
  cpu: { name: 'Mock CPU (simulated)', cores: 8, logicalProcessors: 16, usagePercent: wave(0.5, 3, 60), kernelPercent: wave(1.1, 1, 15), busiestLogicalProcessorPercent: wave(2.2, 10, 95), clockMHz: 3200, packageCelsius: wave(3.3, 42, 78), packageWatts: wave(4.4, 15, 65), thermalThrottling: false },
  memory: { totalMiB: 32768, usedMiB: wave(5.5, 8000, 24000), availableMiB: wave(5.6, 8000, 24000), usedPercent: wave(6.6, 25, 75), committedMiB: wave(6.7, 9000, 26000), commitLimitMiB: 36864, cachedMiB: wave(6.8, 2000, 6000) },
  disks: [{ index: 0, model: 'Mock NVMe SSD', volumes: ['C:'], ssd: true, sizeGiB: 1024, activePercent: wave(7.7, 0, 40), readKiBps: wave(8.8, 0, 50000), writeKiBps: wave(9.9, 0, 20000), responseMs: wave(10.1, 0.1, 3), celsius: wave(11.2, 35, 55) }],
  networkAdapters: [{ name: 'Ethernet', description: 'Mock Ethernet Adapter', kind: 'ethernet', linkMbps: 1000, receiveKiBps: wave(12.3, 0, 8000), sendKiBps: wave(13.4, 0, 2000) }],
  gpus: [{ name: 'Mock GPU', usagePercent: wave(14.5, 0, 50), dedicatedUsedMiB: wave(15.6, 500, 6000), dedicatedTotalMiB: 8192, sharedUsedMiB: wave(16.7, 100, 1500), celsius: wave(17.8, 40, 70), watts: wave(18.9, 20, 120) }],
  batteries: [],
  processes: { count: PROCESSES.length, threads: 2600, handles: 98000 },
  perProcessNetwork: true,
  suspectedLeaks: [{ pid: 5110, name: 'Teams.exe', kind: 'handles', count: 18234, growth: 120, since: iso(Date.now() - 86_400_000) }],
  history: { recording: true, from: iso(Date.now() - 30 * 86_400_000), to: iso(Date.now()) },
})

const METRICS = [
  { key: 'cpuPercent', label: 'CPU usage', unit: 'Percent', group: 'cpu', device: null },
  { key: 'memoryPercent', label: 'Memory usage', unit: 'Percent', group: 'memory', device: null },
  { key: 'gpuPercent', label: 'GPU usage', unit: 'Percent', group: 'gpu', device: 'Mock GPU' },
  { key: 'diskActivePercent', label: 'Disk active', unit: 'Percent', group: 'disk', device: 'Mock NVMe SSD' },
]

const answer = (name, args) => {
  tick++
  const now = Date.now()
  switch (name) {
    case 'get_overview': return overview()
    case 'list_processes': {
      let list = rows()
      if (args.nameContains) {
        const n = String(args.nameContains).toLowerCase()
        list = list.filter(p => p.name.toLowerCase().includes(n) || p.description.toLowerCase().includes(n))
      }
      const sortBy = args.sortBy ?? 'cpu'
      const key = { cpu: 'cpuPercent', memory: 'memoryMiB', disk: 'diskReadKiBps', network: 'networkKiBps', gpu: 'gpuPercent' }[sortBy] ?? 'cpuPercent'
      list.sort((a, b) => (b[key] ?? 0) - (a[key] ?? 0))
      const limit = Math.min(args.limit ?? 15, 100, list.length)
      const out = { sampledAt: iso(now), sortedBy: sortBy, matched: list.length, shown: limit }
      if (args.byName) {
        const groups = new Map()
        for (const p of list) {
          const g = groups.get(p.name) ?? { name: p.name, processes: 0, cpuPercent: 0, memoryMiB: 0 }
          g.processes++; g.cpuPercent += p.cpuPercent; g.memoryMiB += p.memoryMiB
          groups.set(p.name, g)
        }
        out.programs = [...groups.values()].slice(0, limit)
        out.groups = groups.size
      } else {
        out.processes = list.slice(0, limit)
      }
      return out
    }
    case 'get_process': {
      const p = PROCESSES.find(x => x.pid === args.pid)
      if (!p) return { pid: args.pid, note: 'process not found (mock)' }
      const row = rows().find(x => x.pid === args.pid)
      return {
        pid: p.pid, name: p.name, description: p.description, company: 'Mock Publisher', version: '1.0.0',
        path: p.path, startedAt: row.startedAt, parent: { pid: 612, name: 'svchost.exe' },
        children: { count: 0, names: [] }, session: 'user', architecture: 'x64',
        elevated: false, ownsWindow: true, windows: [{ title: p.description + ' (mock window)' }],
        suspended: false, efficiencyMode: p.pid === 3890, basePriority: 8,
        cpuPercent: row.cpuPercent, cpuTimeSeconds: 123.4, privateMemoryMiB: row.memoryMiB, workingSetMiB: row.memoryMiB * 1.2,
        ioReadKiBps: row.diskReadKiBps, ioWriteKiBps: row.diskWriteKiBps,
        diskReadKiBps: row.diskReadKiBps, diskWriteKiBps: row.diskWriteKiBps,
        networkReceiveKiBps: row.networkKiBps / 2, networkSendKiBps: row.networkKiBps / 2,
        gpuPercent: row.gpuPercent, gpuDedicatedMiB: row.gpuMemoryMiB, threads: 40, handles: 300,
      }
    }
    case 'list_history_metrics': {
      const r = range(args, 24)
      return { metrics: METRICS.map(m => ({ ...m, first: iso(r.from), last: iso(r.to) })) }
    }
    case 'get_history_series': {
      const r = range(args, 1)
      const points = Math.min(Math.max(args.points ?? 60, 1), 200)
      const keys = (args.keys ?? []).slice(0, 8)
      const step = (r.to - r.from) / Math.max(1, points - 1)
      const series = {}
      for (const [ki, key] of keys.entries()) {
        series[key] = {
          unit: 'Percent',
          mean: Array.from({ length: points }, (_, i) => Math.round((20 + 30 * Math.abs(Math.sin(i / 9 + ki))) * 10) / 10),
          max: Array.from({ length: points }, (_, i) => Math.round((40 + 50 * Math.abs(Math.sin(i / 7 + ki))) * 10) / 10),
        }
      }
      return { bucketSeconds: Math.round(step / 1000), at: Array.from({ length: points }, (_, i) => iso(r.from + i * step)), series, gaps: [] }
    }
    case 'find_history_events': {
      const r = range(args, 24)
      const events = [
        { kind: 'highUsage', resource: 'cpu', from: iso(r.to - 5_400_000), to: iso(r.to - 4_800_000), peak: 96.2, unit: '%', peakAt: iso(r.to - 5_100_000), topProgram: { name: 'chrome.exe', sharePercent: 62.5 } },
        { kind: 'highUsage', resource: 'memory', from: iso(r.to - 86_400_000), to: iso(r.to - 85_000_000), peak: 91.0, unit: '%', peakAt: iso(r.to - 85_800_000), topProgram: { name: 'Code.exe', sharePercent: 41.0 } },
      ]
      return { found: events.length, truncated: false, events: events.slice(0, args.limit ?? 20) }
    }
    case 'get_history_processes': {
      const r = range(args, 24)
      return {
        recordedSeconds: Math.round((r.to - r.from) / 1000), sortedBy: args.sortBy ?? 'cpu', listed: 5,
        processes: PROCESSES.slice(0, 5).map((p, i) => ({
          name: p.name, pid: p.pid, startedAt: iso(r.from), cpuAveragePercent: wave(i, 1, 20), cpuPeakPercent: wave(i + 3, 20, 90),
          memoryPeakMiB: wave(i + 9, 200, 2500), diskReadMiB: wave(i + 1, 10, 900), diskWriteMiB: wave(i + 2, 5, 400),
          networkMiB: wave(i + 4, 1, 200), gpuAveragePercent: wave(i + 5, 0, 15), gpuMemoryPeakMiB: wave(i + 6, 0, 800),
          firstSeen: iso(r.from), lastSeen: iso(r.to),
        })),
        note: 'CPU and GPU are averaged over the recorded time; disk and network are totals over the range; memory is the peak.',
      }
    }
    case 'get_history_moment': {
      const at = parseTime(args.at, now)
      return {
        at: iso(at), spanSeconds: 2,
        system: { cpuPercent: wave(0.5, 3, 60), memoryPercent: wave(6.6, 25, 75), gpuPercent: wave(14.5, 0, 50) },
        processes: rows().slice(0, args.limit ?? 15),
        mostProcesses: [{ name: 'svchost.exe', processes: 12 }, { name: 'chrome.exe', processes: 8 }],
        programCount: 6,
      }
    }
    case 'list_services': {
      const all = [
        { name: 'WinRM', displayName: 'Windows Remote Management', state: 'stopped', startType: 'manual', pid: null, sharedProcess: false },
        { name: 'Spooler', displayName: 'Print Spooler', state: 'running', startType: 'automatic', pid: 2210, sharedProcess: false },
        { name: 'WSearch', displayName: 'Windows Search', state: 'running', startType: 'automatic', pid: 7444, sharedProcess: false },
        { name: 'SysMain', displayName: 'SysMain', state: 'running', startType: 'automatic', pid: 1830, sharedProcess: true },
      ]
      let chosen = all
      if (args.state === 'running' || args.state === 'stopped') chosen = chosen.filter(s => s.state === args.state)
      if (args.nameContains) {
        const n = String(args.nameContains).toLowerCase()
        chosen = chosen.filter(s => s.name.toLowerCase().includes(n) || s.displayName.toLowerCase().includes(n))
      }
      return { total: all.length, running: all.filter(s => s.state === 'running').length, matched: chosen.length, services: chosen.slice(0, args.limit ?? 50) }
    }
    case 'list_startup_items': return { items: [
      { name: 'OneDrive', publisher: 'Microsoft', enabled: true, location: 'HKCU\\Run', needsAdmin: false, programExists: true, program: '%LOCALAPPDATA%\\Microsoft\\OneDrive\\OneDrive.exe' },
      { name: 'Teams', publisher: 'Microsoft', enabled: false, location: 'HKCU\\Run', needsAdmin: false, programExists: true, program: '%LOCALAPPDATA%\\Microsoft\\Teams\\current\\Teams.exe' },
    ] }
    default: throw new Error('unknown tool ' + name)
  }
}

const TOOLS = [
  { name: 'get_overview', description: 'Current state of this Windows computer as Argus measures it (simulated in mock).', inputSchema: { type: 'object', properties: {} } },
  { name: 'list_processes', description: 'Running processes sorted by one resource, highest first.', inputSchema: { type: 'object', properties: { sortBy: { type: 'string', enum: ['cpu', 'memory', 'disk', 'network', 'gpu'] }, limit: { type: 'integer', minimum: 1, maximum: 100 }, nameContains: { type: 'string' }, byName: { type: 'boolean' } } } },
  { name: 'get_process', description: 'Details of one running process by its PID.', inputSchema: { type: 'object', properties: { pid: { type: 'integer', minimum: 0 } }, required: ['pid'] } },
  { name: 'list_history_metrics', description: 'The metrics recorded in history over a time range.', inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } } } },
  { name: 'get_history_series', description: 'Recorded values of up to eight metrics over a time range.', inputSchema: { type: 'object', properties: { keys: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 8 }, points: { type: 'integer', minimum: 1, maximum: 200 }, from: { type: 'string' }, to: { type: 'string' } }, required: ['keys'] } },
  { name: 'find_history_events', description: 'Periods of high use or high temperature, newest first.', inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50 } } } },
  { name: 'get_history_processes', description: 'Processes over a recorded time range, ranked.', inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, sortBy: { type: 'string', enum: ['cpu', 'cpuPeak', 'memory', 'disk', 'network', 'gpu'] }, limit: { type: 'integer', minimum: 1, maximum: 100 } } } },
  { name: 'get_history_moment', description: 'What was recorded at one moment.', inputSchema: { type: 'object', properties: { at: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 100 } }, required: ['at'] } },
  { name: 'list_services', description: 'Windows services with state, start type and PID.', inputSchema: { type: 'object', properties: { state: { type: 'string', enum: ['running', 'stopped', 'all'] }, nameContains: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 300 } } } },
  { name: 'list_startup_items', description: 'Programs set to start when the user signs in.', inputSchema: { type: 'object', properties: {} } },
]

const send = msg => process.stdout.write(JSON.stringify(msg) + '\n')
const reply = (id, result) => send({ jsonrpc: '2.0', id, result })
const replyError = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } })

const rl = createInterface({ input: process.stdin })
rl.on('line', line => {
  const text = line.trim()
  if (!text) return
  let msg
  try { msg = JSON.parse(text) } catch { return replyError(null, -32700, 'Parse error') }
  const handle = m => {
    if (!m || typeof m !== 'object') return
    if (m.method === 'initialize') {
      const requested = m.params?.protocolVersion
      return reply(m.id, {
        protocolVersion: VERSIONS.includes(requested) ? requested : VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'argus-mock', version: '0.8.0-mock' },
        instructions: 'MOCK Argus server for development. All readings are simulated.',
      })
    }
    if (m.method === 'notifications/initialized' || m.method === 'initialized') return
    if (m.method === 'ping') return reply(m.id, {})
    if (m.method === 'tools/list') return reply(m.id, { tools: TOOLS })
    if (m.method === 'tools/call') {
      if (refusal) return reply(m.id, { content: [{ type: 'text', text: refusal }], isError: true })
      try {
        const value = answer(m.params?.name, m.params?.arguments ?? {})
        return reply(m.id, { content: [{ type: 'text', text: JSON.stringify(value) }] })
      } catch (err) {
        return reply(m.id, { content: [{ type: 'text', text: String(err?.message ?? err) }], isError: true })
      }
    }
    if (m.id !== undefined) return replyError(m.id, -32601, 'Method not found')
  }
  if (Array.isArray(msg)) msg.forEach(handle)
  else handle(msg)
})
