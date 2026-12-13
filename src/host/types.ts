/** Local service shims and shared types. Runtime imports stay zero: every DSH
 * service is reached through ctx, so the plugin works across host versions. */
import type { Context } from '@deepseek-ai/cordis'

export interface ArgusConfig {
  /** Explicit path to argus.exe (portable copy). Empty = auto-detect. */
  argusPath?: string
  /** Launch Argus into the tray when the plugin activates (Windows only). */
  autoLaunch?: boolean
  /** Developer mode: simulated engine + mock MCP server. */
  mock?: boolean
  /** Dev/test only: allow the mcp-client fallback path on any platform. */
  forceMcpClient?: boolean
  /** Explicit path to arke.exe. Empty = auto-detect. */
  arkePath?: string
}

export interface ToolRunContext { signal: AbortSignal }
export interface ContentBlock { type: 'text'; text: string }

/** Raw JSON-Schema tool definition accepted by ctx.tools.register(). */
export interface RawToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
  output: {
    schema: Record<string, unknown>
    render: (args: unknown, value: any) => ContentBlock[]
  }
  execute: (args: any, exec: ToolRunContext) => Promise<unknown>
  timeoutMs?: number
}

export interface ToolsService { register(def: RawToolDefinition): unknown }

export interface McpManagerService {
  register(name: string, entry: Record<string, unknown>): () => void
  list?: () => any[]
  probe?: (name: string) => Promise<any>
  restart?: (name: string) => Promise<any>
}

export interface WebRoute {
  kind: 'exact' | 'prefix'
  path: string
  handler: (req: any, res: any) => void | Promise<void>
  auth?: string
}
export interface WebServerService { register(route: WebRoute): () => void; port?: number }

declare module '@deepseek-ai/cordis' {
  interface Context {
    tools?: ToolsService
    mcpManager?: McpManagerService
    webServer?: WebServerService
  }
}

export type EngineState =
  | 'ok' | 'not-running' | 'access-off' | 'busy' | 'identity'
  | 'version-mismatch' | 'warming-up' | 'unknown' | 'unsupported' | 'not-installed'

export interface InstallProgress {
  phase: 'idle' | 'fetching-release' | 'downloading' | 'verifying' | 'placing' | 'running-installer' | 'done' | 'error'
  detail?: string
  error?: string
}

export interface ArgusStatus {
  platform: string
  mock: boolean
  installed: { path: string; version: string | null; managed: boolean } | null
  engine: { state: EngineState; detail?: string }
  mcp: { registered: boolean; reason?: string; via?: 'manager' | 'proxy' }
  autoLaunch: boolean
  install: InstallProgress
  operationsAvailable: boolean
  notices: string[]
  engineSource: 'bundled' | 'official' | 'user' | 'none'
  arke: { installed: string | null; progress: InstallProgress; source: 'bundled' | 'official' | null }
  hostVersion: string
}

export class OpError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'OpError' }
}
