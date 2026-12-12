/** Minimal client-service type shims. Type-only: the bundle requires just
 * react and react/jsx-runtime from the platform module table. */
import type { Context } from '@deepseek-ai/cordis'

export interface LocaleService {
  register(ns: string, dicts: Record<string, Record<string, string>>): () => void
  bind(ns: string): (key: string) => string
}
export interface SlotsService {
  inject(name: string, fn: () => unknown): () => void
  register(meta: Record<string, unknown>, component?: unknown): () => void
}
export interface SidebarRightTabsService { register(def: Record<string, unknown>): () => void }
export interface SidebarRightService {
  openTabIn(sessionId: unknown, kind: string, opts?: Record<string, unknown>): unknown
  openTabFromTarget(kind: string, target: unknown): unknown
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    locale?: LocaleService
    slots?: SlotsService
    sidebarRightTabs?: SidebarRightTabsService
    sidebarRight?: SidebarRightService
  }
}
