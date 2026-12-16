/** dsh-syspulse — Host face. Fully self-implemented cross-platform system engine
 * (Rust sidecar, stdio JSON-RPC). No third-party engines, no mock mode:
 * the real engine runs on macOS / Windows / Linux alike. */
import type { Context } from '@deepseek-ai/cordis'
import { PulseBridge } from './pulse-bridge.ts'
import { NonceStore, validatePid, validatePriority, type OpKind, type PriorityClass } from './operations.ts'
import { createApiHandler } from './api.ts'
import { registerPulseTools } from './tools.ts'
import { createOpsService } from './ops-service.ts'
import { createFsService } from './fs-service.ts'
import { createSysService } from './sys-service.ts'

export const name = 'dsh-syspulse'
export const inject = ['tools', 'webServer']

export interface PulseConfig {
  enginePath?: string
}

export function apply(ctx: Context, config: PulseConfig = {}) {
  const nonces = new NonceStore()
  const bridge = new PulseBridge({ enginePath: config.enginePath })
  const started = bridge.start()
  let hello: any = null
  if (started) void bridge.call('hello').then((h: any) => { hello = h }).catch(() => undefined)

  const getStatus = async () => ({
    engine: { path: bridge.enginePath, running: started, version: hello?.version ?? null, platform: hello?.platform ?? process.platform, arch: hello?.arch ?? process.arch },
  })

  const ops = createOpsService({ bridge, nonces })
  const fs = createFsService({ bridge, nonces })
  const sys = createSysService({ bridge, nonces })

  registerPulseTools(ctx, { bridge, ops, fs, getStatus })

  let routeDispose: (() => void) | null = null
  const syncRoutes = (inner: any): void => {
    const ws = inner?.webServer
    if (!ws) return
    if (routeDispose) { routeDispose(); routeDispose = null }
    const handler = createApiHandler({ bridge, ops, fs, sys, getStatus })
    const reg = ws.register({ kind: 'prefix', path: '/pulse-plugin', handler, auth: 'required' })
    routeDispose = () => { reg?.dispose?.() }
  }
  syncRoutes(ctx)
  ctx.inject(['webServer'], inner => { syncRoutes(inner) })
  ctx.effect(() => () => { routeDispose?.() }, 'pulse: route lifecycle')

  ctx.effect(() => () => { bridge.stop() }, 'pulse: engine lifecycle')
  return { bridge, getStatus }
}
