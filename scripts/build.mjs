/** Builds the dual-face bundle + stages the per-OS engine binary:
 * - lib/index.js: Host face (ESM, node, @deepseek-ai/* external)
 * - lib/client.js: Client face in the DSH module-loader contract
 * - vendor-bin/pulse-engine-<os>-<arch>/: stripped Rust engine for this OS
 * Engine binaries for other OSes are staged by CI (cargo per-runner). */
import { build } from 'esbuild'
import { readFile, writeFile, mkdir, copyFile, rename } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
await mkdir(join(root, 'lib'), { recursive: true })

await build({
  entryPoints: [join(root, 'src/host/index.ts')],
  outfile: join(root, 'lib/index.js'),
  bundle: true, platform: 'node', format: 'esm', target: 'node22',
  external: ['@deepseek-ai/*', 'adm-zip', 'mammoth', 'xlsx'],
  define: { __PLUGIN_VERSION__: JSON.stringify(pkg.version) },
  logLevel: 'info',
})

// Stage the engine binary built for this OS (cargo build --release first).
const os = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux'
const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
const exe = os === 'windows' ? 'pulse-engine.exe' : 'pulse-engine'
const built = join(root, 'engine', 'target', 'release', exe)
if (existsSync(built)) {
  const destDir = join(root, 'vendor-bin', `pulse-engine-${os}-${arch}`)
  await mkdir(destDir, { recursive: true })
  // Atomic replace: overwriting a running executable's inode makes macOS
  // SIGKILL it (code-signature cache); rename gives a fresh inode.
  await copyFile(built, join(destDir, exe + '.tmp'))
  await rename(join(destDir, exe + '.tmp'), join(destDir, exe))
  console.log('engine staged:', `pulse-engine-${os}-${arch}`)
} else {
  console.log('engine binary not built yet (run pnpm build:engine); skipping stage')
}

const pdfWorkerText = {
  name: 'pdf-worker-text',
  setup(b) {
    b.onLoad({ filter: /pdf\.worker\.min\.mjs$/ }, async (args) => ({
      contents: 'export default ' + JSON.stringify(await readFile(args.path, 'utf8')),
      loader: 'js',
    }))
  },
}

const result = await build({
  plugins: [pdfWorkerText],
  entryPoints: [join(root, 'src/client/index.ts')],
  bundle: true, platform: 'browser', format: 'cjs', target: 'es2022',
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', '@deepseek-ai/dsh-client-store'],
  loader: { '.css': 'text', '.woff2': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"', __PLUGIN_VERSION__: JSON.stringify(pkg.version) },
  write: false, logLevel: 'info',
})
const body = result.outputFiles[0].text
const wrapped = '\nwindow.__ModuleLoader__.load({id:' + JSON.stringify(pkg.name) +
  ',factory:require=>{var module={exports:{}};var exports=module.exports;' +
  'Object.defineProperty(exports,Symbol.toStringTag,{value:"Module"});' +
  body + '\nreturn module.exports;},meta:()=>({})});\n'
await writeFile(join(root, 'lib/client.js'), wrapped)
console.log('client bundle bytes:', wrapped.length)
