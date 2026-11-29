/**
 * Packaging guard: the manifest, the bundle patch, the exports and the locale
 * documents must agree. Runs without DSH, so a broken publish is caught in CI.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
const check = (name, condition, detail = '') => {
  if (!condition) failures.push(`${name}${detail === '' ? '' : ` (${detail})`}`)
  else console.log(`  ok   ${name}`)
}
const read = path => readFileSync(join(root, path), 'utf8')
const manifest = JSON.parse(read('package.json'))

check('name is a plain package name', /^[a-z0-9][a-z0-9-]*$/.test(manifest.name), manifest.name)
check('version is semver', /^\d+\.\d+\.\d+$/.test(manifest.version), manifest.version)
check('declares a bundle patch', typeof manifest.dsh?.bundle?.patch === 'string')

const patchFile = manifest.dsh?.bundle?.patch ?? ''
check('the patch file exists', patchFile !== '' && existsSync(join(root, patchFile)), patchFile)
const patch = patchFile === '' ? '' : read(patchFile)
check('the patch inserts this package', patch.includes(manifest.name), patch.trim())

check('declares a client half', manifest.dsh?.client?.platform === 'web')
check('main export exists', typeof manifest.exports?.['.'] === 'string' && existsSync(join(root, manifest.exports['.'])))
check('client export exists', typeof manifest.exports?.['./client'] === 'string' && existsSync(join(root, manifest.exports['./client'])))
check('icon exists', typeof manifest.icon === 'string' && existsSync(join(root, manifest.icon)), String(manifest.icon))

for (const locale of ['zh', 'en']) {
  const data = JSON.parse(read(`locale/${locale}.json`))
  check(`${locale}: meta.title`, typeof data.meta?.title === 'string' && data.meta.title !== '')
  check(`${locale}: meta.description`, typeof data.meta?.description === 'string' && data.meta.description !== '')
  const detail = data.meta?.detail
  check(`${locale}: detail document exists`, typeof detail === 'string' && existsSync(join(root, detail)), String(detail))
}

const files = manifest.files ?? []
for (const required of ['index.js', 'client.js', 'lib', 'cordis.patch.yml']) {
  check(`files covers ${required}`, files.includes(required))
}
check('no engines range', manifest.engines === undefined, 'a prerelease DSH must not be locked out')
check('repository points at GitHub', /^git\+https:\/\/github\.com\/[^/]+\/[^/]+\.git$/.test(manifest.repository?.url ?? ''))

console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
