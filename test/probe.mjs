/** Local dry-run harness: prints the residue report without touching anything. */
import { collect } from '../lib/scan.js'
import { resolveHome, resolveProfileDir, formatBytes } from '../lib/paths.js'

const home = resolveHome()
const profileDir = resolveProfileDir(home)
const report = collect({ home, profileDir, liveIds: new Set() })

console.log('home     :', home)
console.log('profile  :', profileDir)
console.log('summary  :', JSON.stringify(report.summary))
console.log('installed:', report.installed.join(', '))
if (report.notes.length > 0) console.log('notes    :', report.notes.join(' | '))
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