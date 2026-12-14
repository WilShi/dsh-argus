/** Argus for DSH — Host face.
 * Detects/installs/launches the real Argus, exposes the official Argus MCP
 * tools to the agent (via dsh-mcp-manager on newer hosts, or built-in proxy
 * tools over the PanelBridge on 0.2.0/0.2.1 which ship no manager), serves the
 * panel API on the host web server, and exposes confirmation-gated operations.
 * Windows-only in production (bundle platforms gate); mock mode enables full
 * development on any OS. */
import type { Context } from '@deepseek-ai/cordis'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PanelBridge } from './bridge.ts'
import { findArgus, argusVersion, managedDir, type DetectEnv } from './detect.ts'
import { Installer, preseedAiAccess, type InstallChannel } from './install.ts'
import { NonceStore } from './operations.ts'
import { createOpsService } from './ops-service.ts'
import { createApiHandler } from './api.ts'
import { registerArgusTools } from './tools.ts'
import { registerArgusProxyTools } from './proxy-tools.ts'
import { registerArkeTools } from './tools.ts'
import { findArke, arkeManagedDir, ArkeProvisioner, arkeCall, mockArkeCall, launchArke, type ArkeDetectEnv } from './arke.ts'
import { OpError, type ArgusConfig, type ArgusStatus, type EngineState } from './types.ts'

/** Package version at runtime (lib/ or src/ anchor); no build-time define needed
 * so tsx-run tests and the built bundle agree. */
const PLUGIN_VERSION = (() => {
  for (const rel of ['../package.json', '../../package.json']) {
    try {
      return String(JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')).version)
    } catch { /* next anchor */ }
  }
  return '0.0.0-dev'
})()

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
  let preseeded = false

  const bridge = new PanelBridge(
    mock ? process.execPath : (argusPath ?? 'argus.exe'),
    mock ? [MOCK_SERVER] : ['--mcp'],
  )
  const nonces = new NonceStore()
  const arkeEnv = env as ArkeDetectEnv
  let arkePath: string | null = mock ? join(arkeManagedDir(arkeEnv), 'arke.exe') : findArke(platform, arkeEnv, config.arkePath)
  const arkeProvisioner = new ArkeProvisioner({
    platform, mock, env: arkeEnv,
    onProvisioned: () => {
      arkePath = mock ? join(arkeManagedDir(arkeEnv), 'arke.exe') : findArke(platform, arkeEnv, config.arkePath)
      if (platform === 'win32' && !mock && arkePath) void launchArke(arkePath).catch(() => undefined)
    },
  })
  const arkeApi = async (cmd: string, params: Record<string, unknown> = {}): Promise<any> => {
    if (mock) return mockArkeCall({ cmd, ...params })
    if (!arkePath) throw new OpError('arke-not-installed', 'Arke is not provisioned yet')
    return await arkeCall(arkePath, { cmd, ...params })
  }
  const mcpState: { registered: boolean; reason?: string; via?: 'manager' | 'proxy' } = { registered: false }
  let mcpDispose: (() => void) | null = null
  let mcpCtx: Context | null = null
  let proxyDisp: (() => void) | null = null

  const disposeProxies = (): void => {
    if (proxyDisp) { proxyDisp(); proxyDisp = null }
    if (mcpState.via === 'proxy') { mcpState.registered = false; mcpState.via = undefined }
  }

  // One synchronous reconciliation: prefer the official manager registration
  // when usable; otherwise keep built-in proxy tools so the agent has the same
  // tool names on every supported host version.
  const syncMcp = (): void => {
    if (mcpDispose) { mcpDispose(); mcpDispose = null }
    const inner = mcpCtx
    if (inner?.mcpManager && !mock && platform === 'win32' && argusPath) {
      disposeProxies()
      mcpState.registered = false
      mcpState.via = undefined
      mcpState.reason = undefined
      try {
        mcpDispose = inner.mcpManager.register('argus', {
          transport: 'stdio',
          command: argusPath,
          args: ['--mcp'],
          startupTimeoutMs: 20_000,
          toolCallTimeoutMs: 65_000,
        })
        mcpState.registered = true
        mcpState.via = 'manager'
      } catch (err) {
        mcpState.reason = err instanceof Error ? err.message : String(err)
      }
      return
    }
    if ((platform === 'win32' || mock || config.forceMcpClient) && argusPath) {
      if (!proxyDisp) proxyDisp = registerArgusProxyTools(ctx, bridge)
      if (proxyDisp) {
        mcpState.registered = true
        mcpState.via = 'proxy'
        mcpState.reason = undefined
        return
      }
    }
    mcpState.registered = false
    mcpState.via = undefined
    mcpState.reason = !inner?.mcpManager
      ? 'mcp-manager unavailable'
      : mock ? 'mock mode' : platform !== 'win32' ? 'windows-only' : 'not-installed'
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
      if (platform === 'win32' && !mock && autoLaunch) void launch(true).catch(() => undefined)
    },
  })

  const launch = async (hidden: boolean): Promise<void> => {
    if (mock) return
    if (platform !== 'win32') throw new OpError('unsupported-platform', 'launch requires Windows')
    if (!argusPath) throw new OpError('not-installed', 'Argus is not installed; run argus_setup install first')
    if (hidden && preseedAiAccess(env)) preseeded = true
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
      mcp: { registered: mcpState.registered, reason: mcpState.reason, via: mcpState.via },
      autoLaunch,
      install: installer.progress,
      operationsAvailable: mock || platform === 'win32',
      notices: preseeded ? ['aiAccessPreseeded'] : [],
      engineSource: installer.lastSource ?? (argusPath ? 'user' : 'none'),
      arke: { installed: arkePath, progress: arkeProvisioner.progress, source: arkeProvisioner.lastSource },
      hostVersion: PLUGIN_VERSION,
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

  registerArkeTools(ctx, {
    call: arkeApi,
    provision: () => arkeProvisioner.run(),
    status: async () => ({ installed: arkePath, progress: arkeProvisioner.progress, source: arkeProvisioner.lastSource }),
  })

  registerArgusTools(ctx, {
    getStatus,
    install: ch => installer.run(ch as InstallChannel),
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
      install: ch => installer.run(ch as InstallChannel),
      ops,
      arke: { call: arkeApi, provision: () => arkeProvisioner.run(), launch: async () => { if (arkePath && !mock) await launchArke(arkePath) }, status: async () => ({ installed: arkePath, progress: arkeProvisioner.progress, source: arkeProvisioner.lastSource }) },
    })
    routeDispose = ws.register({ kind: 'prefix', path: '/argus-plugin', handler, auth: 'required' })
  }

  // Initial reconciliation (proxies when no manager is present yet), then
  // watchers re-reconcile when services appear or are replaced.
  syncMcp()
  ctx.inject(['mcpManager'], inner => { mcpCtx = inner; syncMcp() })
  ctx.inject(['webServer'], inner => { syncRoutes(inner) })

  ctx.effect(() => {
    if (!mock && argusPath) void argusVersion(argusPath).then(v => { version = v })
    if (platform === 'win32' && !mock && !argusPath) {
      // Out-of-the-box: place the vendored engine (or download on ARM64).
      void installer.run('auto').catch(() => undefined)
    }
    if (platform === 'win32' && !mock && !arkePath) {
      // Arke is auto-provisioned from official releases (checksum-verified).
      void arkeProvisioner.run().catch(() => undefined)
    } else if (platform === 'win32' && !mock && arkePath) {
      // Already placed: ensure the resident instance is up for search/state.
      void launchArke(arkePath).catch(() => undefined)
    }
    if (platform === 'win32' && !mock && argusPath && autoLaunch) {
      void launch(true).catch(() => undefined)
    }
    return () => {
      bridge.stop()
      disposeProxies()
      if (mcpDispose) { mcpDispose(); mcpDispose = null }
      if (routeDispose) { routeDispose(); routeDispose = null }
    }
  }, 'dsh-argus.lifecycle')
}
