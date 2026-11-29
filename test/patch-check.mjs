/** Verify the patch parser against a real profile patch file when one is present. */
import { existsSync, readFileSync } from 'node:fs'
import { readPatchItems } from '../lib/scan.js'

const candidates = [
  process.env.DSH_PROFILE_DIR === undefined ? null : `${process.env.DSH_PROFILE_DIR}/cordis.patch.yml`,
  process.env.DSH_HOME === undefined ? null : `${process.env.DSH_HOME}/profiles/desktop/cordis.patch.yml`,
  'C:\\Users\\15282\\.dsh\\profiles\\desktop\\cordis.patch.yml',
].filter(path => typeof path === 'string' && existsSync(path))

if (candidates.length === 0) {
  console.log('no profile patch on this machine: skipped')
  process.exit(0)
}

const text = readFileSync(candidates[0], 'utf8')
const { items } = readPatchItems(text)
const rows = items.filter(item => !item.insert && item.id !== null).map(item => item.id)
console.log('file:', candidates[0])
console.log('items:', items.length, 'with id:', rows.length)
console.log(rows.join('\n'))
const nested = rows.filter(id => id.includes('/'))
console.log('\nids containing "/" (nested model ids would be a bug):', nested.length ? nested.join(', ') : 'none')
process.exitCode = nested.length === 0 ? 0 : 1