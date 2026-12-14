/** dsh-syspulse — Client face. Registers the Pulse monitor tab type in the right
 * sidebar, its guide entry, a left-nav global panel, locales and panel slots.
 * The Pulse files panel arrives in 0.8. */
import type { Context } from '@deepseek-ai/cordis'
import { defineStore } from '@deepseek-ai/dsh-client-store'
import { ArgusPanel, ArgusTabTitle, ArgusIcon, ArgusGlobalPage } from './ArgusPanel.tsx'
import { FilesPanel, FilesIcon } from './FilesPanel.tsx'
import { zh, en } from './locales.ts'
import panelCss from './panel.css'
import spaceGrotesk from '../../assets/fonts/SpaceGrotesk.woff2'
import jetbrainsMono from '../../assets/fonts/JetBrainsMono.woff2'

const FONT_FACE = '@font-face{font-family:"Space Grotesk";font-style:normal;font-weight:300 700;font-display:swap;src:url(' + spaceGrotesk + ') format("woff2")}' +
  '@font-face{font-family:"JetBrains Mono";font-style:normal;font-weight:100 800;font-display:swap;src:url(' + jetbrainsMono + ') format("woff2")}'

export const name = 'dsh-syspulse-client'
export const inject = ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs', 'layout', 'shortcuts']

const ID = 'dsh-syspulse'
const NS = 'pulse'
const PANEL_ID = ID as never

let cssInstalled = false
function installCss(): void {
  if (cssInstalled || typeof document === 'undefined') return
  const tagId = ID + '/panel.css'
  if (document.querySelector('style[data-plugin-css=' + JSON.stringify(tagId) + ']')) { cssInstalled = true; return }
  const tag = document.createElement('style')
  tag.dataset.plugin = ID
  tag.dataset.pluginCss = tagId
  tag.textContent = FONT_FACE + panelCss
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
  ctx.effect(() => locale.register(NS, { zh, en }), 'dsh-syspulse.copy')
  ctx.effect(() => tabs.register({
    id: ID, kind: 'pulse', multiple: false, priority: 'builtin',
    title: () => t('title'),
    guide: [{ id: 'open', order: 40, title: () => t('title'), description: () => t('guideDesc'), icon: ArgusIcon }],
  }), 'dsh-syspulse.type')
  const injectProps = (sessionId: unknown) => ({ sessionId, t })
  ctx.effect(() => slots.inject('sidebar.right.pane.tab', () => slots.register(
    { name: 'sidebar.right.pane.tab', key: ID, locale: NS, inject: injectProps }, ArgusPanel,
  )), 'dsh-syspulse.body')
  ctx.effect(() => slots.inject('sidebar.right.pane.tab.title', () => slots.register(
    { name: 'sidebar.right.pane.tab.title', key: ID, locale: NS, inject: injectProps }, ArgusTabTitle,
  )), 'dsh-syspulse.title')

  const layout = (ctx as any).layout
  const shortcuts = (ctx as any).shortcuts
  ctx.effect(() => slots.inject('sidebar.panellist', () => slots.register({
    name: 'sidebar.panellist', id: PANEL_ID, order: 20, label: () => t('title'), locale: NS,
  }, ArgusIcon)), 'dsh-syspulse.navrow')
  ctx.effect(() => slots.inject('main', () => slots.register({
    name: 'main', key: PANEL_ID, locale: NS,
    store: defineStore({ init: () => ({}), actions: {} }),
    inject: () => ({ t }),
  }, ArgusGlobalPage)), 'dsh-syspulse.mainpanel')
  const FILES_ID = ID + '-files'
  ctx.effect(() => tabs.register({
    id: FILES_ID, kind: 'pulse-files', multiple: false, priority: 'builtin',
    title: () => t('fsTitle'),
    guide: [{ id: 'open-files', order: 41, title: () => t('fsTitle'), description: () => t('fsGuideDesc'), icon: FilesIcon }],
  }), 'dsh-syspulse.files.type')
  ctx.effect(() => slots.inject('sidebar.right.pane.tab', () => slots.register(
    { name: 'sidebar.right.pane.tab', key: FILES_ID, locale: NS, inject: injectProps }, FilesPanel,
  )), 'dsh-syspulse.files.body')
  ctx.effect(() => slots.inject('sidebar.panellist', () => slots.register({
    name: 'sidebar.panellist', id: FILES_ID as never, order: 21, label: () => t('fsTitle'), locale: NS,
  }, FilesIcon)), 'dsh-syspulse.files.navrow')
  ctx.effect(() => slots.inject('main', () => slots.register({
    name: 'main', key: FILES_ID as never, locale: NS,
    store: defineStore({ init: () => ({}), actions: {} }),
    inject: () => ({ t }),
  }, FilesPanel)), 'dsh-syspulse.files.mainpanel')
  if (shortcuts) {
    ctx.effect(() => shortcuts.register({
      id: 'pulse.files', label: () => t('fsTitle'),
      aliases: ['files', 'explorer', '文件', '资源管理器'],
      defaults: {},
      regions: ['page'], modals: [],
      resolve: () => ({ status: 'handled', run: () => { layout?.selectPanel(FILES_ID) } }),
    }), 'dsh-syspulse.files.shortcut')
    ctx.effect(() => shortcuts.register({
      id: 'pulse.open', label: () => t('openArgus'),
      aliases: ['pulse', 'system monitor', 'task manager', '系统监控', '任务管理器'],
      defaults: {},
      regions: ['page'], modals: [],
      resolve: () => ({ status: 'handled', run: () => { layout?.selectPanel(PANEL_ID) } }),
    }), 'dsh-syspulse.shortcut')
  }
}
