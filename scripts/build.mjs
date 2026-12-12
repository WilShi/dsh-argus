/** Builds the dual-face bundle:
 * - lib/index.js: Host face (ESM, node, @deepseek-ai/* external)
 * - lib/mock-argus-mcp.mjs: dev mock engine (copied)
 * - lib/client.js: Client face in the DSH module-loader contract:
 *   window.__ModuleLoader__.load({id, factory: require => {...}, meta})
 *   Platform modules (react, react/jsx-runtime) resolve through require. */
import { build } from 'esbuild'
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
  logLevel: 'info',
})

await copyFile(join(root, 'src/host/mock-argus-mcp.mjs'), join(root, 'lib/mock-argus-mcp.mjs'))

const result = await build({
  entryPoints: [join(root, 'src/client/index.ts')],
  bundle: true, platform: 'browser', format: 'cjs', target: 'es2022',
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime'],
  loader: { '.css': 'text' },
  define: { 'process.env.NODE_ENV': '"production"' },
  write: false, logLevel: 'info',
})
const body = result.outputFiles[0].text
const wrapped = '\nwindow.__ModuleLoader__.load({id:' + JSON.stringify(pkg.name) +
  ',factory:require=>{var module={exports:{}};var exports=module.exports;' +
  'Object.defineProperty(exports,Symbol.toStringTag,{value:"Module"});' +
  body + '\nreturn module.exports;},meta:{}});\n'
await writeFile(join(root, 'lib/client.js'), wrapped)
console.log('client bundle bytes:', wrapped.length)
