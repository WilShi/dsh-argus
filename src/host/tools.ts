/** Agent-facing tools. Raw JSON-Schema definitions register on ctx.tools with
 * zero runtime imports from DSH packages. argus_operate is dangerous: the
 * harness approval policy gates the call itself; the summary is shown to the
 * user by the approval UI through the tool arguments. */
import type { Context } from '@deepseek-ai/cordis'
import type { ArgusStatus, RawToolDefinition } from './types.ts'

export interface ToolDeps {
  getStatus: () => Promise<ArgusStatus>
  install: (channel: string) => Promise<string>
  launch: (hidden: boolean) => Promise<void>
  guide: () => unknown
  propose: (body: any) => Promise<{ nonce: string; summary: string }>
  confirm: (nonce: string) => Promise<any>
}

const renderJson = (_args: unknown, value: any) => [{ type: 'text' as const, text: JSON.stringify(value, null, 1) }]

export function registerArgusTools(ctx: Context, deps: ToolDeps): void {
  const tools = ctx.tools
  if (!tools) return

  const statusTool: RawToolDefinition = {
    name: 'argus_status',
    description: 'Read the Argus integration status on this Windows machine: whether Argus is installed (path, version), running, whether AI access is enabled, and whether the Argus MCP tools are registered. Read-only. When the engine state is not ok, the result guidance explains what the user must do in Argus.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: { schema: { type: 'object' }, render: renderJson },
    execute: async () => await deps.getStatus(),
    timeoutMs: 30_000,
  }

  const setupTool: RawToolDefinition = {
    name: 'argus_setup',
    description: 'Install or launch Argus (the Windows task manager), or return the setup guide. install downloads the official release from github.com/Ray-lea/Argus and verifies its SHA256 before placing it; channel portable (default) needs no administrator rights, channel installer runs the official NSIS installer silently. launch starts Argus into the tray. guide returns the steps the user must perform in Argus (enable Settings > AI access > Allow AI client access).',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', description: 'install | launch | guide' },
        channel: { type: 'string', description: 'portable (default) or installer; only for install' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: { schema: { type: 'object' }, render: renderJson },
    execute: async (args: any) => {
      const action = String(args?.action ?? '')
      if (action === 'install') return { ok: true, path: await deps.install(['auto', 'bundled', 'portable', 'installer'].includes(args?.channel) ? args.channel : 'auto') }
      if (action === 'launch') { await deps.launch(true); return { ok: true, launched: true } }
      if (action === 'guide') return deps.guide() as any
      throw new Error('action must be install, launch, or guide')
    },
    timeoutMs: 300_000,
  }

  const operateTool: RawToolDefinition = {
    name: 'argus_operate',
    description: 'DANGEROUS system operation on this Windows machine, gated by the harness approval policy. op=kill ends a process by PID (unsaved work is lost); op=priority sets a process priority class (Idle, BelowNormal, Normal, AboveNormal, High); op=reveal shows a process executable or an explicit path in Explorer; op=open-window opens the Argus window. Always tell the user the exact target (process name and PID) before calling. Requires Argus running with AI access for target identification; kill/priority need pid.',
    parameters: {
      type: 'object',
      properties: {
        op: { type: 'string', description: 'kill | priority | reveal | open-window' },
        pid: { type: 'number', description: 'target process id (kill, priority, reveal-by-pid)' },
        priority: { type: 'string', description: 'Idle | BelowNormal | Normal | AboveNormal | High (priority only)' },
        path: { type: 'string', description: 'explicit file path (reveal only, when no pid)' },
      },
      required: ['op'],
      additionalProperties: false,
    },
    output: { schema: { type: 'object' }, render: renderJson },
    execute: async (args: any) => {
      const proposed = await deps.propose(args)
      return await deps.confirm(proposed.nonce)
    },
    timeoutMs: 90_000,
  }

  tools.register(statusTool)
  tools.register(setupTool)
  tools.register(operateTool)
}

/** Arke Integration API v1 tools (read-only file surface by Arke's design). */
export interface ArkeToolDeps {
  call: (cmd: string, params?: Record<string, unknown>) => Promise<any>
  provision: () => Promise<string>
  status: () => Promise<{ installed: string | null; progress: unknown }>
}

export function registerArkeTools(ctx: Context, deps: ArkeToolDeps): void {
  const tools = ctx.tools
  if (!tools) return
  const render = (_args: unknown, value: any) => [{ type: 'text' as const, text: JSON.stringify(value, null, 1) }]
  const objOut = { schema: { type: 'object' }, render }

  tools.register({
    name: 'arke_status',
    description: 'Arke (Windows file explorer) provisioning status on this machine: installed path and provision progress. Read-only.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: objOut,
    execute: async () => await deps.status(),
    timeoutMs: 15_000,
  })
  tools.register({
    name: 'arke_state',
    description: 'What Arke currently shows: every window, its tabs and panes, each pane location (folder path / remote url / search query) and selected item paths. Read-only. Use selection=false for folder-only queries.',
    parameters: { type: 'object', properties: { selection: { type: 'boolean', description: 'include selected paths; default true' } }, additionalProperties: false },
    output: objOut,
    execute: async (args: any) => await deps.call('state', args?.selection === false ? { selection: false } : {}),
    timeoutMs: 25_000,
  })
  tools.register({
    name: 'arke_search',
    description: 'Search the whole computer using the Arke index (same syntax as its This PC search: words plus ext:pdf, size:>10mb, dm:today filters). Returns hits with path, is_dir, size. Requires a running Arke with a built index; replies unavailable otherwise. Read-only.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'search query, non-empty' }, limit: { type: 'integer', minimum: 1, maximum: 1000 } }, required: ['query'], additionalProperties: false },
    output: objOut,
    execute: async (args: any) => {
      const query = String(args?.query ?? '')
      if (!query.trim()) throw new Error('query must be non-empty')
      return await deps.call('search', { query, limit: args?.limit ?? 50, scope: 'computer' })
    },
    timeoutMs: 30_000,
  })
  tools.register({
    name: 'arke_open',
    description: 'Open a folder, drive, share or file path in Arke (a file opens its folder with the file selected). Brings the Arke window to front; starts Arke if needed. Does not change files.',
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'full path' }, new_tab: { type: 'boolean' }, select: { type: 'array', items: { type: 'string' }, description: 'item names to select' } }, required: ['path'], additionalProperties: false },
    output: objOut,
    execute: async (args: any) => {
      const path = String(args?.path ?? '')
      if (!path.trim()) throw new Error('path must be non-empty')
      return await deps.call('open', { path, ...(args?.new_tab ? { new_tab: true } : {}), ...(Array.isArray(args?.select) ? { select: args.select } : {}) })
    },
    timeoutMs: 25_000,
  })
  tools.register({
    name: 'arke_commands',
    description: 'List the command-palette command ids and names Arke accepts for arke_run. File-changing commands are never listed (Arke forbids them).',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: objOut,
    execute: async () => await deps.call('commands'),
    timeoutMs: 25_000,
  })
  tools.register({
    name: 'arke_run',
    description: 'Run an Arke command-palette command by id in the active pane (ids from arke_commands). Arke rejects file-changing commands with not_allowed. Some commands bring the window to front.',
    parameters: { type: 'object', properties: { id: { type: 'string', description: 'command id from arke_commands' } }, required: ['id'], additionalProperties: false },
    output: objOut,
    execute: async (args: any) => {
      const id = String(args?.id ?? '')
      if (!id.trim()) throw new Error('id must be non-empty')
      return await deps.call('run', { id })
    },
    timeoutMs: 25_000,
  })
  tools.register({
    name: 'arke_provision',
    description: 'Download and place the official Arke portable executable (SHA-256 verified) if not installed yet. Normally happens automatically at plugin activation; use this to retry after a failure.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: objOut,
    execute: async () => ({ ok: true, path: await deps.provision() }),
    timeoutMs: 300_000,
  })
}

