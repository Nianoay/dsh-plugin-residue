/** Verify the patch parser against the real profile patch file. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readPatchItems } from '../lib/scan.js'

const file = 'C:\\Users\\15282\\.dsh\\profiles\\desktop\\cordis.patch.yml'
const text = readFileSync(file, 'utf8')
const { items } = readPatchItems(text)
const rows = items.filter(item => !item.insert && item.id !== null).map(item => item.id)
console.log('items:', items.length, 'with id:', rows.length)
console.log(rows.join('\n'))
const nested = rows.filter(id => id.includes('/'))
console.log('\nids containing "/" (nested model ids would be a bug):', nested.length ? nested.join(', ') : 'none')
