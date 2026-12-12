/** Argus for DSH — Client face. Registers the Argus tab type in the right
 * sidebar, its guide entry, locales, and the panel body/title slots. */
import type { Context } from '@deepseek-ai/cordis'
import { ArgusPanel, ArgusTabTitle, ArgusIcon } from './ArgusPanel.tsx'
import { zh, en } from './locales.ts'
import panelCss from './panel.css'

export const name = 'dsh-argus-client'
export const inject = ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs']

const ID = 'dsh-argus'
const NS = 'argus'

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
}
