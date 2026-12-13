/** Generates market/index.json (format 1) pinned to the current HEAD commit.
 * Run after committing code changes; commit the regenerated index separately. */
import { readFileSync, writeFileSync } from 'node:fs'
import { execSync } from 'node:child_process'

const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const commit = execSync('git rev-parse HEAD').toString().trim()
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('HEAD is not a 40-hex commit: ' + commit)

// Prefer the npm source once the exact version is live on the registry;
// fall back to the pinned git commit while publication is pending.
let source = { type: 'git', url: 'https://github.com/WilShi/dsh-argus', commit }
try {
  const reg = execSync('npm view ' + pkg.name + '@' + pkg.version + ' version', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  if (reg === pkg.version) source = { type: 'npm' }
} catch { /* not published yet */ }

const index = {
  format: 1,
  title: { en: 'Argus for DSH', zh: 'Argus for DSH' },
  description: {
    en: 'Self-published index for the dsh-argus plugin (Argus Windows task manager integration).',
    zh: 'dsh-argus 插件（Argus Windows 任务管理器集成）的自发布索引。',
  },
  plugins: [
    {
      name: pkg.name,
      title: { en: 'Argus for DSH', zh: 'Argus for DSH' },
      description: {
        en: pkg.description,
        zh: '把 Argus（Rust 编写的 Windows 任务管理器）接入 DSH：侧栏实时系统面板、Agent 诊断（官方 MCP）、确认闸门操作。',
      },
      icon: 'icons/argus.svg',
      author: 'WilShi',
      homepage: 'https://github.com/WilShi/dsh-argus',
      repository: { url: 'https://github.com/WilShi/dsh-argus' },
      metadata: {
        keywords: ['windows', 'task-manager', 'system-monitor', 'argus', 'mcp', 'dsh-plugin'],
      },
      'dist-tags': { latest: pkg.version },
      versions: [
        {
          version: pkg.version,
          publishTimestamp: Math.floor(Date.now() / 1000),
          source,
          engines: { dsh: pkg.engines.dsh },
        },
      ],
    },
  ],
}
writeFileSync('market/index.json', JSON.stringify(index, null, 2) + '\n')
console.log('market/index.json written; pinned commit', commit)
