/** Argus for DSH — Host face.
 * Detects/installs/launches the real Argus, registers its official MCP server
 * for the agent, serves the panel API on the host web server, and exposes
 * confirmation-gated operations. Windows-only in production (bundle platforms
 * gate); mock mode enables full development on any OS. */
import type { Context } from '@deepseek-ai/cordis'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PanelBridge } from './bridge.ts'
import { findArgus, argusVersion, managedDir, type DetectEnv } from './detect.ts'
import { Installer } from './install.ts'
import { NonceStore } from './operations.ts'
import { createOpsService } from './ops-service.ts'
import { createApiHandler } from './api.ts'
import { registerArgusTools } from './tools.ts'
import { OpError, type ArgusConfig, type ArgusStatus, type EngineState } from './types.ts'

export const name = 'dsh-argus'
export const inject = ['tools']

const MOCK_SERVER = fileURLToPath(new URL('./mock-argus-mcp.mjs', import.meta.url))

export function apply(ctx: Context, config: ArgusConfig = {}): void {
  const platform = process.platform
  const mock = config.mock === true
  const autoLaunch = config.autoLaunch !== false
  const env = process.env as DetectEnv

  let argusPath: string | null = mock
    ? join(managedDir(env), 'argus.exe')
    : findArgus(platform, env, config.argusPath)
  let version: string | null = mock ? '0.0.0-mock' : null

  const bridge = new PanelBridge(
    mock ? process.execPath : (argusPath ?? 'argus.exe'),
    mock ? [MOCK_SERVER] : ['--mcp'],
  )
  const nonces = new NonceStore()
  const mcpState: { registered: boolean; reason?: string } = { registered: false }
  let mcpDispose: (() => void) | null = null
  let mcpCtx: Context | null = null

  const syncMcp = (): void => {
    if (mcpDispose) { mcpDispose(); mcpDispose = null }
    mcpState.registered = false
    mcpState.reason = undefined
    const inner = mcpCtx
    if (!inner?.mcpManager) { mcpState.reason = 'mcp-manager unavailable'; return }
    if (mock) { mcpState.reason = 'mock mode'; return }
    if (platform !== 'win32') { mcpState.reason = 'windows-only'; return }
    if (!argusPath) { mcpState.reason = 'not-installed'; return }
    try {
      mcpDispose = inner.mcpManager.register('argus', {
        transport: 'stdio',
        command: argusPath,
        args: ['--mcp'],
        startupTimeoutMs: 20_000,
        toolCallTimeoutMs: 65_000,
      })
      mcpState.registered = true
    } catch (err) {
      mcpState.reason = err instanceof Error ? err.message : String(err)
    }
  }

  const installer = new Installer({
    platform, mock, env,
    onInstalled: () => {
      argusPath = mock ? join(managedDir(env), 'argus.exe') : findArgus(platform, env, config.argusPath)
      if (!mock && argusPath) {
        bridge.setCommand(argusPath, ['--mcp'])
        void argusVersion(argusPath).then(v => { version = v })
      }
      probeCache = null
      syncMcp()
    },
  })

  const launch = async (hidden: boolean): Promise<void> => {
    if (mock) return
    if (platform !== 'win32') throw new OpError('unsupported-platform', 'launch requires Windows')
    if (!argusPath) throw new OpError('not-installed', 'Argus is not installed; run argus_setup install first')
    const child = spawn(argusPath, hidden ? ['--hidden'] : [], { detached: true, stdio: 'ignore', windowsHide: hidden })
    child.unref()
  }

  let probeCache: { at: number; value: { state: EngineState; detail?: string } } | null = null
  const getStatus = async (): Promise<ArgusStatus> => {
    let engine: { state: EngineState; detail?: string }
    if (!mock && platform !== 'win32') engine = { state: 'unsupported' }
    else if (!argusPath) engine = { state: 'not-installed' }
    else {
      if (!probeCache || Date.now() - probeCache.at > 3000) {
        probeCache = { at: Date.now(), value: await bridge.probe() }
      }
      engine = probeCache.value
    }
    return {
      platform, mock,
      installed: argusPath ? { path: argusPath, version, managed: argusPath.startsWith(managedDir(env)) } : null,
      engine,
      mcp: { registered: mcpState.registered, reason: mcpState.reason },
      autoLaunch,
      install: installer.progress,
      operationsAvailable: mock || platform === 'win32',
    }
  }

  const ops = createOpsService({ platform, mock, bridge, nonces, argusPath: () => argusPath })
  const guide = () => ({
    serverName: 'argus',
    command: argusPath,
    args: ['--mcp'],
    mcpConfig: argusPath ? { mcpServers: { argus: { command: argusPath, args: ['--mcp'] } } } : null,
    steps: ['install', 'enable-ai-access', 'launch'],
    aiAccessPath: 'Argus Settings > AI access > Allow AI client access',
    privacyNote: 'Argus data queried by the agent is sent to the model service. Argus anonymizes user folders, but process and path names still reveal installed software.',
  })

  registerArgusTools(ctx, {
    getStatus,
    install: ch => installer.run(ch),
    launch,
    guide,
    propose: ops.propose,
    confirm: ops.confirm,
  })

  let routeDispose: (() => void) | null = null
  const syncRoutes = (inner: Context): void => {
    const ws = inner.webServer
    if (!ws) return
    if (routeDispose) { routeDispose(); routeDispose = null }
    const handler = createApiHandler({
      platform, mock, getStatus, bridge, installer, launch,
      install: ch => installer.run(ch),
      ops,
    })
    routeDispose = ws.register({ kind: 'prefix', path: '/argus-plugin', handler, auth: 'required' })
  }

  // Register immediately when the services already exist; ctx.inject covers
  // services that appear (or are replaced) later. Both paths are idempotent.
  if (ctx.mcpManager) { mcpCtx = ctx; syncMcp() }
  ctx.inject(['mcpManager'], inner => { mcpCtx = inner; syncMcp() })
  if (ctx.webServer) syncRoutes(ctx)
  ctx.inject(['webServer'], inner => { syncRoutes(inner) })

  ctx.effect(() => {
    if (!mock && argusPath) void argusVersion(argusPath).then(v => { version = v })
    if (platform === 'win32' && !mock && argusPath && autoLaunch) {
      void launch(true).catch(() => undefined)
    }
    return () => {
      bridge.stop()
      if (mcpDispose) { mcpDispose(); mcpDispose = null }
      if (routeDispose) { routeDispose(); routeDispose = null }
    }
  }, 'dsh-argus.lifecycle')
}
