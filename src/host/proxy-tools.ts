/** Built-in proxy tools for hosts without dsh-mcp-manager (DSH 0.2.0/0.2.1).
 * Same model-facing names and schemas as the official Argus MCP tools; each
 * execute forwards to the PanelBridge (real argus.exe --mcp, or the mock).
 * On newer hosts the manager registration takes over and these are disposed. */
import type { Context } from '@deepseek-ai/cordis'
import type { PanelBridge } from './bridge.ts'
import type { RawToolDefinition } from './types.ts'

const TIME_ARG = { type: 'string', description: 'ISO 8601 date and time; without an offset it is local time; "now" is the current time.' }
const rangeProps = { from: TIME_ARG, to: TIME_ARG }
const limit = (d: number, max: number) => ({ type: 'integer', minimum: 1, maximum: max, description: 'How many to return; ' + d + ' when left out.' })

interface ProxySpec { name: string; description: string; properties: Record<string, unknown>; required?: string[] }

const SPECS: ProxySpec[] = [
  { name: 'get_overview', description: 'Current state of this Windows computer as Argus measures it: CPU, memory, disks, network adapters, GPUs, batteries, process counts, suspected leaks, and the recorded history range. Call it first.', properties: {} },
  { name: 'list_processes', description: 'Running processes from the latest sample, sorted by one resource, highest first. byName adds up the processes of each program.', properties: { sortBy: { type: 'string', enum: ['cpu', 'memory', 'disk', 'network', 'gpu'] }, limit: limit(15, 100), nameContains: { type: 'string' }, byName: { type: 'boolean' } } },
  { name: 'get_process', description: 'Details of one running process by its PID: path, publisher, version, parent/children, taskbar window titles, resource use, threads, handles, elevation/suspension/efficiency mode.', properties: { pid: { type: 'integer', minimum: 0 } }, required: ['pid'] },
  { name: 'list_history_metrics', description: 'The metrics recorded in history over a time range, with the keys get_history_series takes.', properties: { ...rangeProps } },
  { name: 'get_history_series', description: 'Recorded values of up to eight metrics over a range, averaged into buckets with mean and max.', properties: { keys: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 8 }, points: { type: 'integer', minimum: 1, maximum: 200 }, ...rangeProps }, required: ['keys'] },
  { name: 'find_history_events', description: 'Periods of high CPU/memory/GPU/disk/network use or high CPU temperature, newest first, each with peak and top program.', properties: { ...rangeProps, limit: limit(20, 50) } },
  { name: 'get_history_processes', description: 'Processes over a recorded range, ranked by average or peak CPU, peak memory, disk/network totals, or average GPU.', properties: { ...rangeProps, sortBy: { type: 'string', enum: ['cpu', 'cpuPeak', 'memory', 'disk', 'network', 'gpu'] }, limit: limit(15, 100) } },
  { name: 'get_history_moment', description: 'What was recorded at one moment: system readings and the processes using the most CPU then.', properties: { at: TIME_ARG, limit: limit(15, 100) }, required: ['at'] },
  { name: 'list_services', description: 'Windows services with state, start type and process ID.', properties: { state: { type: 'string', enum: ['running', 'stopped', 'all'] }, nameContains: { type: 'string' }, limit: limit(50, 300) } },
  { name: 'list_startup_items', description: 'Programs set to start at sign-in, whether enabled, and whether changing needs administrator rights.', properties: {} },
]

export function registerArgusProxyTools(ctx: Context, bridge: PanelBridge): (() => void) | null {
  const tools = ctx.tools
  if (!tools) return null
  const render = (_args: unknown, value: any) => [{ type: 'text' as const, text: JSON.stringify(value, null, 1) }]
  const disposers: Array<() => void> = []
  for (const spec of SPECS) {
    const def: RawToolDefinition = {
      name: 'mcp__argus__' + spec.name,
      description: spec.description + ' (Proxied by dsh-argus over the official Argus MCP bridge; read-only.)',
      parameters: { type: 'object', properties: spec.properties, ...(spec.required ? { required: spec.required } : {}), additionalProperties: false },
      output: { schema: { type: 'object' }, render },
      execute: async (args: any) => await bridge.callTool(spec.name, args ?? {}),
      timeoutMs: 70_000,
    }
    const d = tools.register(def) as unknown
    if (typeof d === 'function') disposers.push(d as () => void)
  }
  return () => { for (const d of disposers.reverse()) { try { d() } catch { /* already gone */ } } }
}
