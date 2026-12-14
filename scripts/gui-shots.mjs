/** Real-engine GUI screenshots on Windows CI (no mock): boots against the
 * locally installed plugin, captures Argus overview/processes and Arke
 * explorer with a real folder + preview. Outputs shots/*.png. */
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const toolsDir = process.env.GUI_TOOLS
if (!toolsDir) throw new Error('GUI_TOOLS env required')
const { chromium } = await import(pathToFileURL(join(toolsDir, 'node_modules', 'playwright', 'index.mjs')).href)

const log = readFileSync('dsh-gui.log', 'utf8')
const m = log.match(/token=([A-Za-z0-9_-]+)/)
if (!m) throw new Error('no token in dsh-gui.log')
mkdirSync('shots', { recursive: true })
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
await page.goto('http://127.0.0.1:63990/?token=' + m[1])
await page.waitForTimeout(4000)
const close = page.getByRole('button', { name: '关闭', exact: true })
if (await close.count()) await close.first().click()
await page.getByRole('button', { name: 'Argus', exact: true }).first().click()
await page.waitForTimeout(3000)
await page.screenshot({ path: 'shots/real-argus.png' })
await page.getByRole('button', { name: '进程', exact: true }).click()
await page.waitForTimeout(2500)
await page.screenshot({ path: 'shots/real-processes.png' })
await page.getByRole('button', { name: 'Arke', exact: true }).first().click()
await page.waitForTimeout(1500)
const addr = page.getByPlaceholder(/输入目录路径|Folder path/)
await addr.fill('C:\\Windows')
await page.getByRole('button', { name: /进入|Go/ }).click()
await page.waitForTimeout(2500)
const ini = page.getByRole('button', { name: /win\.ini/ }).first()
if (await ini.count()) { await ini.click(); await page.waitForTimeout(1200) }
await page.screenshot({ path: 'shots/real-arke.png' })
await browser.close()
console.log('shots written')
