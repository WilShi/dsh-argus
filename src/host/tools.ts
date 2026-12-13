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
