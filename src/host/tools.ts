/** Agent tools over the pulse engine (read tools + gated operate). */
import type { Context } from '@deepseek-ai/cordis'
import type { PulseBridge } from './pulse-bridge.ts'

export interface PulseToolDeps {
  bridge: PulseBridge
  getStatus: () => Promise<any>
  ops: { propose: (body: any) => Promise<any>; confirm: (nonce: string) => Promise<any> }
  fs: { propose: (body: any) => Promise<any>; confirm: (nonce: string) => Promise<any> }
}

export function registerPulseTools(ctx: Context, deps: PulseToolDeps): void {
  const tools = (ctx as any).tools
  if (!tools) return
  const render = (_a: unknown, v: any) => [{ type: 'text' as const, text: JSON.stringify(v, null, 1) }]
  const out = { schema: { type: 'object' }, render }
  const reg = (name: string, description: string, parameters: any, execute: (args: any) => Promise<any>, timeoutMs = 20_000) =>
    tools.register({ name, description, parameters, output: out, execute, timeoutMs })

  reg('pulse_status', 'Pulse engine status: binary path, running state, version, platform. Read-only.', { type: 'object', properties: {}, additionalProperties: false }, async () => deps.getStatus())
  reg('pulse_overview', 'Current system readings: CPU (total + per-core), memory/swap, per-disk and per-adapter rates, temperatures where the OS exposes them, process count, uptime. Read-only.', { type: 'object', properties: {}, additionalProperties: false }, async () => deps.bridge.call('overview'))
  reg('pulse_processes', 'Processes sorted by cpu|memory|disk, optional name filter, limit. Read-only.', { type: 'object', properties: { sort: { type: 'string', enum: ['cpu', 'memory', 'disk'] }, limit: { type: 'integer', minimum: 1, maximum: 500 }, nameContains: { type: 'string' } }, additionalProperties: false }, async (a: any) => deps.bridge.call('processes', { sort: a?.sort ?? 'cpu', limit: a?.limit ?? 40, nameContains: a?.nameContains ?? '' }))
  reg('pulse_process', 'One process detail: exe, command line, parent/children, cpu/memory/disk, status. Read-only.', { type: 'object', properties: { pid: { type: 'integer' } }, required: ['pid'], additionalProperties: false }, async (a: any) => deps.bridge.call('process', { pid: a.pid }))
  reg('pulse_history', 'Recorded history series (keys: cpu,memory,diskRead,diskWrite,netRx,netTx; up to 8) with mean/max buckets. Read-only.', { type: 'object', properties: { keys: { type: 'array', items: { type: 'string' } }, minutes: { type: 'integer', minimum: 1, maximum: 1440 }, points: { type: 'integer', minimum: 2, maximum: 200 } }, additionalProperties: false }, async (a: any) => deps.bridge.call('history', { keys: a?.keys ?? ['cpu'], minutes: a?.minutes ?? 60, points: a?.points ?? 90 }))
  reg('pulse_events', 'High-usage episodes detected in recorded history. Read-only.', { type: 'object', properties: { hours: { type: 'integer', minimum: 1, maximum: 24 } }, additionalProperties: false }, async (a: any) => deps.bridge.call('events', { hours: a?.hours ?? 24 }))
  reg('pulse_services', 'OS services with state and start type. Read-only.', { type: 'object', properties: {}, additionalProperties: false }, async () => deps.bridge.call('services'))
  reg('pulse_startup', 'Startup items (registry Run keys / LaunchAgents / autostart). Read-only.', { type: 'object', properties: {}, additionalProperties: false }, async () => deps.bridge.call('startup'))
  reg('pulse_operate', 'Gated process operation: kill | priority | eco | suspend | resume. Two-step: propose returns a single-use nonce; confirm executes. Requires user approval in DSH.', { type: 'object', properties: { op: { type: 'string', enum: ['kill', 'priority', 'eco', 'suspend', 'resume'] }, pid: { type: 'integer' }, priority: { type: 'string', enum: ['Idle', 'BelowNormal', 'Normal', 'AboveNormal', 'High'] }, on: { type: 'boolean' } }, required: ['op', 'pid'], additionalProperties: false }, async (a: any) => {
    const proposed = await deps.ops.propose(a)
    return await deps.ops.confirm(proposed.nonce)
  }, 90_000)
  reg('pulse_files_list', 'List a directory (dirs first, name/size/mtime/ext). Read-only.', { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false }, async (a: any) => deps.bridge.call('fs_list', { path: a.path }))
  reg('pulse_files_search', 'Search file/folder names under a root (default: home). Read-only.', { type: 'object', properties: { query: { type: 'string' }, root: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 500 } }, required: ['query'], additionalProperties: false }, async (a: any) => deps.bridge.call('fs_search', { query: a.query, root: a.root, limit: a.limit ?? 100 }))
  reg('pulse_files_operate', 'Gated file operation: mkdir | rename | copy | move | trash | delete. Two-step propose->confirm with user approval. delete is permanent; prefer trash.', { type: 'object', properties: { op: { type: 'string', enum: ['mkdir', 'rename', 'copy', 'move', 'trash', 'delete'] }, path: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, paths: { type: 'array', items: { type: 'string' } } }, required: ['op'], additionalProperties: false }, async (a: any) => {
    const proposed = await deps.fs.propose(a)
    return await deps.fs.confirm(proposed.nonce)
  }, 120_000)
}
