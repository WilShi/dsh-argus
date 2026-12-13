/** Argus for DSH — Client face. Registers the Argus tab type in the right
 * sidebar, its guide entry, locales, and the panel body/title slots. */
import type { Context } from '@deepseek-ai/cordis'
import { defineStore } from '@deepseek-ai/dsh-client-store'
import { ArgusPanel, ArgusTabTitle, ArgusIcon, ArgusGlobalPage } from './ArgusPanel.tsx'
import { ArkePanel, ArkeTabTitle, ArkeIcon, ArkeGlobalPage } from './ArkePanel.tsx'
import { zh, en } from './locales.ts'
import panelCss from './panel.css'

export const name = 'dsh-argus-client'
export const inject = ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs', 'layout', 'shortcuts']

const ID = 'dsh-argus'
const NS = 'argus'
/** Left-nav global panel id (MainPanelId brand). */
const PANEL_ID = ID as never

let cssInstalled = false
function installCss(): void {
  if (cssInstalled || typeof document === 'undefined') return
  const tagId = ID + '/panel.css'
  if (document.querySelector('style[data-plugin-css=' + JSON.stringify(tagId) + ']')) { cssInstalled = true; return }
  const tag = document.createElement('style')
  tag.dataset.plugin = ID
  tag.dataset.pluginCss = tagId
  tag.textContent = panelCss
  document.head.appendChild(tag)
  cssInstalled = true
}

export function apply(ctx: Context): void {
  installCss()
  const locale = ctx.locale
  const slots = ctx.slots
  const tabs = ctx.sidebarRightTabs
  if (!locale || !slots || !tabs) return
  const t = locale.bind(NS)
  ctx.effect(() => locale.register(NS, { zh, en }), 'dsh-argus.copy')
  ctx.effect(() => tabs.register({
    id: ID, kind: 'argus', multiple: false, priority: 'builtin',
    title: () => t('title'),
    guide: [{ id: 'open', order: 40, title: () => t('title'), description: () => t('guideDesc'), icon: ArgusIcon }],
  }), 'dsh-argus.type')
  const injectProps = (sessionId: unknown) => ({ sessionId, t })
  ctx.effect(() => slots.inject('sidebar.right.pane.tab', () => slots.register(
    { name: 'sidebar.right.pane.tab', key: ID, locale: NS, inject: injectProps }, ArgusPanel,
  )), 'dsh-argus.body')
  ctx.effect(() => slots.inject('sidebar.right.pane.tab.title', () => slots.register(
    { name: 'sidebar.right.pane.tab.title', key: ID, locale: NS, inject: injectProps }, ArgusTabTitle,
  )), 'dsh-argus.title')

  // Left navigation row (below the product panels) opening a global panel:
  // the system monitor belongs to the machine, not to one session.
  const layout = (ctx as any).layout
  const shortcuts = (ctx as any).shortcuts
  ctx.effect(() => slots.inject('sidebar.panellist', () => slots.register({
    name: 'sidebar.panellist', id: PANEL_ID, order: 20, label: () => t('title'), locale: NS,
  }, ArgusIcon)), 'dsh-argus.navrow')
  ctx.effect(() => slots.inject('main', () => slots.register({
    name: 'main', key: PANEL_ID, locale: NS,
    store: defineStore({ init: () => ({}), actions: {} }),
    inject: () => ({ t }),
  }, ArgusGlobalPage)), 'dsh-argus.mainpanel')
  // Arke: second left-nav row + global panel + right-sidebar tab.
  const ARKE_ID = 'dsh-arke'
  ctx.effect(() => slots.inject('sidebar.panellist', () => slots.register({
    name: 'sidebar.panellist', id: ARKE_ID as never, order: 21, label: () => t('arkeTitle'), locale: NS,
  }, ArkeIcon)), 'dsh-arke.navrow')
  ctx.effect(() => slots.inject('main', () => slots.register({
    name: 'main', key: ARKE_ID as never, locale: NS,
    store: defineStore({ init: () => ({}), actions: {} }),
    inject: () => ({ t }),
  }, ArkeGlobalPage)), 'dsh-arke.mainpanel')
  ctx.effect(() => tabs.register({
    id: ARKE_ID, kind: 'arke', multiple: false, priority: 'builtin',
    title: () => t('arkeTitle'),
    guide: [{ id: 'open', order: 41, title: () => t('arkeTitle'), description: () => t('arkeGuideDesc'), icon: ArkeIcon }],
  }), 'dsh-arke.type')
  const arkeInject = (sessionId: unknown) => ({ sessionId, t })
  ctx.effect(() => slots.inject('sidebar.right.pane.tab', () => slots.register(
    { name: 'sidebar.right.pane.tab', key: ARKE_ID, locale: NS, inject: arkeInject }, ArkePanel,
  )), 'dsh-arke.body')
  ctx.effect(() => slots.inject('sidebar.right.pane.tab.title', () => slots.register(
    { name: 'sidebar.right.pane.tab.title', key: ARKE_ID, locale: NS, inject: arkeInject }, ArkeTabTitle,
  )), 'dsh-arke.title')

  if (shortcuts) {
    ctx.effect(() => shortcuts.register({
      id: 'argus.open', label: () => t('openArgus'),
      aliases: ['argus', 'task manager', 'system monitor', '任务管理器', '系统监控'],
      defaults: {},
      regions: ['page'], modals: [],
      resolve: () => ({ status: 'handled', run: () => { layout?.selectPanel(PANEL_ID) } }),
    }), 'dsh-argus.shortcut')
  }
}
