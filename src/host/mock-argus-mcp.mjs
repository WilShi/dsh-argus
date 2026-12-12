#!/usr/bin/env node
/** Mock Argus MCP bridge for development and tests on any OS.
 * Implements the documented stdio protocol and refusal semantics of
 * argus.exe --mcp (Argus v0.8.0 docs/guide/settings/ai-access.md).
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
  memory: { totalMiB: 32768, usedMiB: wave(5.5, 8000, 24000), usedPercent: wave(6.6, 25, 75) },
  disks: [{ index: 0, model: 'Mock NVMe SSD', volumes: ['C:'], ssd: true, sizeGiB: 1024, activePercent: wave(7.7, 0, 40), readKiBps: wave(8.8, 0, 50000), writeKiBps: wave(9.9, 0, 20000), responseMs: wave(10.1, 0.1, 3), celsius: wave(11.2, 35, 55) }],
  adapters: [{ name: 'Ethernet', description: 'Mock Ethernet Adapter', kind: 'ethernet', linkMbps: 1000, receiveKiBps: wave(12.3, 0, 8000), sendKiBps: wave(13.4, 0, 2000) }],
  gpus: [{ name: 'Mock GPU', usagePercent: wave(14.5, 0, 50), dedicatedUsedMiB: wave(15.6, 500, 6000), dedicatedTotalMiB: 8192, sharedUsedMiB: wave(16.7, 100, 1500), celsius: wave(17.8, 40, 70), watts: wave(18.9, 20, 120) }],
  batteries: [],
  processCount: PROCESSES.length,
  leaks: [{ pid: 5110, name: 'Teams.exe', kind: 'handles', count: 18234, growth: 120, since: iso(Date.now() - 86_400_000) }],
  history: { from: iso(Date.now() - 30 * 86_400_000), to: iso(Date.now()), recording: true },
})

const METRICS = [
  { key: 'cpuPercent', label: 'CPU usage', unit: 'Percent' },
  { key: 'memoryPercent', label: 'Memory usage', unit: 'Percent' },
  { key: 'gpuPercent', label: 'GPU usage', unit: 'Percent' },
  { key: 'diskActivePercent', label: 'Disk active', unit: 'Percent' },
]

const series = (keys, from, to, points) => {
  const step = (to - from) / Math.max(1, points - 1)
  const timestamps = Array.from({ length: points }, (_, i) => iso(from + i * step))
  return {
    from: iso(from), to: iso(to), points, timestamps,
    series: keys.map((key, ki) => ({
      key, unit: 'Percent',
      mean: Array.from({ length: points }, (_, i) => Math.round((20 + 30 * Math.abs(Math.sin(i / 9 + ki))) * 10) / 10),
      max: Array.from({ length: points }, (_, i) => Math.round((40 + 50 * Math.abs(Math.sin(i / 7 + ki))) * 10) / 10),
    })),
  }
}

const answer = (name, args) => {
  tick++
  const now = Date.now()
  switch (name) {
    case 'get_overview': return overview()
    case 'list_processes': {
      let list = rows()
      if (args.name) list = list.filter(p => p.name.toLowerCase().includes(String(args.name).toLowerCase()))
      const sort = args.sort ?? 'cpu'
      const key = { cpu: 'cpuPercent', memory: 'memoryMiB', disk: 'diskReadKiBps', network: 'networkKiBps', gpu: 'gpuPercent' }[sort] ?? 'cpuPercent'
      list.sort((a, b) => (b[key] ?? 0) - (a[key] ?? 0))
      const limit = Math.min(args.limit ?? 40, list.length)
      return { sampledAt: iso(now), sortedBy: sort, matched: list.length, shown: limit, processes: list.slice(0, limit) }
    }
    case 'get_process': {
      const p = PROCESSES.find(x => x.pid === args.pid)
      if (!p) return { pid: args.pid, note: 'process not found (mock)' }
      const row = rows().find(x => x.pid === args.pid)
      return { ...row, path: p.path, publisher: 'Mock Publisher', version: '1.0.0', parent: { pid: 612, name: 'svchost.exe' }, children: [], windows: p.name === 'explorer.exe' ? [] : [{ title: p.description + ' (mock window)' }], elevated: false, suspended: false, efficiencyMode: p.pid === 3890 }
    }
    case 'list_history_metrics': return { from: iso(args.from ?? now - 86_400_000), to: iso(args.to ?? now), metrics: METRICS }
    case 'get_history_series': return series(args.keys ?? ['cpuPercent'], args.from ?? now - 3_600_000, args.to ?? now, args.points ?? 120)
    case 'find_history_events': return { events: [
      { from: iso(now - 5_400_000), to: iso(now - 4_800_000), kind: 'cpu', peakPercent: 96.2, topProcess: { pid: 2412, name: 'chrome.exe' } },
      { from: iso(now - 86_400_000), to: iso(now - 85_000_000), kind: 'memory', peakPercent: 91.0, topProcess: { pid: 3104, name: 'Code.exe' } },
    ] }
    case 'get_history_processes': return { processes: PROCESSES.slice(0, 5).map((p, i) => ({ name: p.name, cpuPercentMean: wave(i, 1, 20), memoryMiBPeak: wave(i + 9, 200, 2500) })) }
    case 'get_history_moment': return { at: iso(args.at ?? now), readings: overview(), topProcesses: rows().slice(0, 5) }
    case 'list_services': return { services: [
      { name: 'WinRM', displayName: 'Windows Remote Management', state: 'stopped', startType: 'manual', pid: null },
      { name: 'Spooler', displayName: 'Print Spooler', state: 'running', startType: 'automatic', pid: 2210 },
      { name: 'WSearch', displayName: 'Windows Search', state: 'running', startType: 'automatic', pid: 7444 },
      { name: 'SysMain', displayName: 'SysMain', state: 'running', startType: 'automatic', pid: 1830 },
    ] }
    case 'list_startup_items': return { items: [
      { name: 'OneDrive', publisher: 'Microsoft', location: 'HKCU\\Run', enabled: true, path: '%LOCALAPPDATA%\\Microsoft\\OneDrive\\OneDrive.exe', needsAdmin: false },
      { name: 'Teams', publisher: 'Microsoft', location: 'HKCU\\Run', enabled: false, path: '%LOCALAPPDATA%\\Microsoft\\Teams\\current\\Teams.exe', needsAdmin: false },
    ] }
    default: throw new Error('unknown tool ' + name)
  }
}

const TOOLS = [
  ['get_overview', 'Current CPU, memory, disk, network, GPU and battery readings, process count, suspected leaks, and the recorded history range.'],
  ['list_processes', 'Processes sorted by cpu, memory, disk, network or gpu; filter by name; byName merges per executable.'],
  ['get_process', 'One process by pid: path, publisher, version, parent/children, taskbar window titles, resource usage, flags.'],
  ['list_history_metrics', 'Which readings were recorded in a time range.'],
  ['get_history_series', 'Mean and max of up to 8 readings over a range, up to 200 points.'],
  ['find_history_events', 'High-usage periods in history with the busiest programs.'],
  ['get_history_processes', 'Per-process averages and peaks over a range.'],
  ['get_history_moment', 'System readings and top CPU processes at one moment.'],
  ['list_services', 'Windows services: state, start type, pid; filter by state or name.'],
  ['list_startup_items', 'Startup items: name, publisher, location, enabled, path.'],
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
    if (m.method === 'tools/list') {
      return reply(m.id, { tools: TOOLS.map(([name, description]) => ({ name, description, inputSchema: { type: 'object', properties: {} } })) })
    }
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
