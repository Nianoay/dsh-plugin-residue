/** Read-only scan of this machine, for eyeballing the heuristics against real data. */
import { existsSync } from 'node:fs'
import { collect } from '../lib/scan.js'
import { resolveHome, resolveProfileDir, formatBytes } from '../lib/paths.js'

const home = resolveHome()
const profileDir = resolveProfileDir(home)
if (!existsSync(home)) {
  console.log(`no DSH home at ${home}: skipped`)
  process.exit(0)
}
const report = collect({ home, profileDir, liveIds: new Set() })

console.log('home     :', home)
console.log('profile  :', profileDir)
console.log('summary  :', JSON.stringify(report.summary))
console.log('installed:', report.installed.join(', '))
for (const note of [...report.notes, ...(report.warnings ?? [])]) console.log('note     :', note)
console.log('---')
for (const item of report.items) {
  console.log([
    item.category.padEnd(13),
    String(item.risk).padEnd(6),
    item.autoSafe ? 'safe' : '    ',
    formatBytes(item.bytes).padStart(9),
    (item.owner ?? '-').padEnd(28),
    item.label,
  ].join(' '))
  console.log('      →', item.evidence)
}