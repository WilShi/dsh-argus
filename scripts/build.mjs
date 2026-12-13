/** Builds the dual-face bundle:
 * - lib/index.js: Host face (ESM, node, @deepseek-ai/* external)
 * - lib/mock-argus-mcp.mjs: dev mock engine (copied)
 * - lib/client.js: Client face in the DSH module-loader contract:
 *   window.__ModuleLoader__.load({id, factory: require => {...}, meta})
 *   Platform modules (react, react/jsx-runtime) resolve through require. */
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
await mkdir(join(root, 'lib'), { recursive: true })

await build({
  entryPoints: [join(root, 'src/host/index.ts')],
  outfile: join(root, 'lib/index.js'),
  bundle: true, platform: 'node', format: 'esm', target: 'node22',
  external: ['@deepseek-ai/*'],
  define: { __PLUGIN_VERSION__: JSON.stringify(pkg.version) },
  logLevel: 'info',
})

await copyFile(join(root, 'src/host/mock-argus-mcp.mjs'), join(root, 'lib/mock-argus-mcp.mjs'))

// Vendored engine integrity: re-verify the official checksum on every build.
const vendorDir = join(root, 'vendor/argus')
const sumsText = await readFile(join(vendorDir, 'SHA256SUMS.txt'), 'utf8')
const expectedSum = sumsText.split(/\r?\n/)
  .map(l => /^\s*([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(l))
  .filter(Boolean)
  .find(m => /_x64\.exe$/.test(m[2]))?.[1]
const vendored = join(vendorDir, 'argus-x64.exe')
const actualSum = createHash('sha256').update(await readFile(vendored)).digest('hex')
if (!expectedSum || actualSum !== expectedSum) throw new Error('vendored engine checksum mismatch')
console.log('vendored engine checksum OK')

// Vendored Arke integrity (same policy).
const arkeDir = join(root, 'vendor/arke')
const arkeSums = (await readFile(join(arkeDir, 'SHA256SUMS.txt'), 'utf8')).trim().split(/\s+/)[0].toLowerCase()
const arkeActual = createHash('sha256').update(await readFile(join(arkeDir, 'arke-x64.exe'))).digest('hex')
if (arkeActual !== arkeSums) throw new Error('vendored Arke checksum mismatch')
console.log('vendored Arke checksum OK')

const result = await build({
  entryPoints: [join(root, 'src/client/index.ts')],
  bundle: true, platform: 'browser', format: 'cjs', target: 'es2022',
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', '@deepseek-ai/dsh-client-store'],
  loader: { '.css': 'text' },
  define: { 'process.env.NODE_ENV': '"production"', __PLUGIN_VERSION__: JSON.stringify(pkg.version) },
  write: false, logLevel: 'info',
})
const body = result.outputFiles[0].text
const wrapped = '\nwindow.__ModuleLoader__.load({id:' + JSON.stringify(pkg.name) +
  ',factory:require=>{var module={exports:{}};var exports=module.exports;' +
  'Object.defineProperty(exports,Symbol.toStringTag,{value:"Module"});' +
  body + '\nreturn module.exports;},meta:{}});\n'
await writeFile(join(root, 'lib/client.js'), wrapped)
console.log('client bundle bytes:', wrapped.length)
