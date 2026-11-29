/** Parse-only syntax check for the browser bundle (it references `window`). */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const file = join(import.meta.dirname ?? '.', '..', 'client.js')
const source = readFileSync(file, 'utf8')
try {
  // Compiling without calling proves the bundle parses as one function body.
  new Function(source)
  console.log('client.js parses OK,', source.length, 'bytes')
} catch (error) {
  console.error('client.js failed to parse:', error.message)
  process.exitCode = 1
}
