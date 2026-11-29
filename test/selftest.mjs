/** Integration self-test: builds a fake DSH home + profile and exercises scan/clean/restore. */
import { mkdirSync, writeFileSync, existsSync, readFileSync, rmSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { collect } from '../lib/scan.js'
import { applySelection } from '../lib/clean.js'
import { listTrash, restore, emptyTrash, stash } from '../lib/trash.js'

const root = join(tmpdir(), `residue-selftest-${Date.now()}`)
const home = join(root, 'home')
const profile = join(root, 'home', 'profiles', 'desktop')
const failures = []
const check = (name, condition, detail = '') => {
  if (condition) console.log(`  ok   ${name}`)
  else {
    console.log(`  FAIL ${name} ${detail}`)
    failures.push(name)
  }
}
const write = (path, text) => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text, 'utf8')
}

// ---- fixtures -------------------------------------------------------------
mkdirSync(join(home, 'fish-soul'), { recursive: true })
write(join(home, 'fish-soul', 'soul.db'), 'x'.repeat(2048))
mkdirSync(join(home, 'cache', 'gone-plugin'), { recursive: true })
write(join(home, 'cache', 'gone-plugin', 'blob.bin'), 'y'.repeat(64))
write(join(home, 'apps', 'gone-plugin', 'main.js'), '//')
write(join(home, 'apps', 'live', 'main.js'), '//')
write(join(home, 'settings.yaml'), 'live:\n  theme: dark\ngone-plugin:\n  theme: light\n')
mkdirSync(join(home, 'sessions', 'keep'), { recursive: true })
write(join(home, 'sessions', 'keep', 'log.jsonl'), '{}')
mkdirSync(join(home, 'dsh-runtimes'), { recursive: true })
write(join(home, 'dsh-runtimes', 'runtime.json'), '{}')
mkdirSync(join(home, '.agent-presets', 'orphan-preset'), { recursive: true })
write(join(home, '.agent-presets', 'orphan-preset', 'preset.yml'), 'name: orphan\n')
const oldLog = join(home, 'profiles', 'desktop', '.plugin-manager', 'logs', 'operation-OLD')
write(join(oldLog, 'pnpm.log'), 'dependencies:\n+ gone-plugin 1.0.0\n')
const past = new Date(Date.now() - 96 * 3600 * 1000)
utimesSync(join(oldLog, 'pnpm.log'), past, past)
utimesSync(oldLog, past, past)
mkdirSync(join(profile, '.dsh-market'), { recursive: true })
write(join(profile, '.dsh-market', 'state.json'), JSON.stringify({
  disabled: ['gone-plugin'],
  groups: { mix: ['gone-plugin'] },
  installTimes: { 'gone-plugin': { installedAt: '2026-01-01T00:00:00Z' }, live: {} },
}))
write(join(profile, 'package.json'), JSON.stringify({
  name: 'dsh-profile-desktop',
  dependencies: { live: '1.0.0', 'missing-plugin': '2.0.0' },
  dsh: { profile: { bundles: ['live', 'gone-bundle'] } },
}))
write(join(profile, 'cordis.patch.yml'), [
  '# user patch layer',
  '- id: live',
  '  config:',
  '    models:',
  '      - id: group/model-a',
  '        name: A',
  '      - id: group/model-b',
  '- id: gone-row',
  '  disabled: true',
  '',
].join('\n'))
write(join(profile, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      live: 1.0.0\n")
write(join(profile, 'compatibility.json'), JSON.stringify({ 'gone-plugin@1.0.0': ['0.2.2-rc.5'], 'live@1.0.0': ['0.2.2-rc.5'] }))
write(join(profile, 'pnpm-workspace.yaml'), [
  'packages:',
  '  - .',
  'allowBuilds:',
  '  live: true',
  '  gone-plugin: true',
  'minimumReleaseAgeExclude:',
  '  - gone-plugin@1.0.0',
  '  - live@1.0.0',
  'patchedDependencies:',
  '  gone-plugin@1.0.0: patches/gone-plugin.patch',
  '',
].join('\n'))
mkdirSync(join(profile, 'node_modules', '@gone'), { recursive: true })
mkdirSync(join(profile, 'node_modules', '.pnpm', 'gone-plugin@1.0.0', 'node_modules', 'gone-plugin'), { recursive: true })
write(join(profile, 'node_modules', '.pnpm', 'gone-plugin@1.0.0', 'node_modules', 'gone-plugin', 'index.js'), '//')
mkdirSync(join(profile, 'node_modules', 'live'), { recursive: true })
write(join(profile, 'node_modules', 'live', 'package.json'), JSON.stringify({ name: 'live', version: '1.0.0' }))
mkdirSync(join(profile, 'gone-plugin-updates'), { recursive: true })
write(join(profile, 'gone-plugin-updates', 'status.json'), '{}')
write(join(profile, 'node_modules', '.bin', 'gone.CMD'), '@SETLOCAL\n"%~dp0\\node.exe"  "%~dp0\\..\\gone-plugin\\bin\\gone.js" %*\n')
write(join(profile, 'node_modules', '.bin', 'gone.ps1'), '& "node$exe"  "$basedir/../gone-plugin/bin/gone.js" $args\n')
write(join(profile, 'node_modules', '.bin', 'gone'), '#!/bin/sh\nexec node "$basedir/../gone-plugin/bin/gone.js"\n')
write(join(profile, 'node_modules', '.bin', 'live.CMD'), '"%~dp0\\node.exe"  "%~dp0\\..\\live\\bin\\live.js" %*\n')
write(join(profile, 'node_modules', '.bin', 'solo.ps1'), '& "node$exe"  "$basedir/../solo-plugin/bin/solo.js" $args\n')

console.log(`fixture: ${root}`)

// ---- scan -----------------------------------------------------------------
const report = collect({ home, profileDir: profile, liveIds: new Set(['live']) })
const ids = new Set(report.items.map(item => item.id))
console.log('scan summary:', JSON.stringify(report.summary))
check('finds orphan home dir', ids.has('home-dir:fish-soul'))
check('finds orphan bucket dir', ids.has('subdir:cache:gone-plugin'))
check('finds orphan app dir', ids.has('subdir:apps:gone-plugin'))
check('keeps an installed app dir', !ids.has('subdir:apps:live'))
check('finds a stale settings namespace', ids.has('settings:gone-plugin'))
check('keeps a live settings namespace', !ids.has('settings:live'))
check('finds orphan preset', ids.has('preset:orphan-preset'))
check('finds profile dir', ids.has('profile-dir:gone-plugin-updates'))
check('finds stale patch row', ids.has('patch:gone-row'))
check('keeps live patch row out', !ids.has('patch:live'))
check('ignores nested model ids', !ids.has('patch:group/model-a') && !ids.has('patch:group/model-b'))
check('finds state entries', ids.has('state:installTimes:gone-plugin') && ids.has('state:disabled:gone-plugin'))
check('finds group member', ids.has('state:groups:mix'))
check('finds compat exemption', ids.has('compat:gone-plugin@1.0.0'))
check('finds empty scope', ids.has('nm-scope:@gone'))
check('finds store entry', ids.has('pnpm:gone-plugin@1.0.0'))
check('finds manager logs', [...ids].some(id => id.startsWith('manager-logs:operation')))
check('reports allowBuilds', ids.has('workspace:allowBuilds:gone-plugin'))
check('reports release-age exclude', ids.has('workspace:minimumReleaseAgeExclude:gone-plugin@1.0.0'))
check('reports stale patch dependency', ids.has('workspace:patchedDependencies:gone-plugin@1.0.0'))
check('keeps live workspace entries', !ids.has('workspace:allowBuilds:live') && !ids.has('workspace:minimumReleaseAgeExclude:live@1.0.0'))
check('finds stale bundle row', ids.has('bundle:gone-bundle'))
check('keeps live bundle row', !ids.has('bundle:live'))
check('finds dangling bin shim', ids.has('bin:gone'))
check('finds ps1-only bin shim', ids.has('bin:solo'))
check('keeps live bin shim', !ids.has('bin:live'))
check('finds a declared but absent plugin', ids.has('nm-absent:missing-plugin'))

// Without the loader's row ids, live overrides must not be guessed as stale.
const blind = collect({ home, profileDir: profile, liveIds: new Set() })
const blindIds = new Set(blind.items.map(item => item.id))
check('without live ids no patch row is reported', ![...blindIds].some(id => id.startsWith('patch:')))
check('without live ids a warning explains why', (blind.warnings ?? []).some(text => text.includes('补丁行')))
check('protects sessions', ![...ids].some(id => id.includes('sessions')))
check('protects dsh-runtimes', ![...ids].some(id => id.includes('dsh-runtimes')))
check('protects installed package', !ids.has('nm:live'))
check('does not report cwd artifacts', ![...ids].some(id => id.includes('_selftest')))

// ---- clean ----------------------------------------------------------------
const chosen = [...ids].filter(id => !id.startsWith('temp:'))
const result = applySelection({ home, profileDir: profile, items: report.items, ids: chosen, confirm: true })
console.log('clean:', JSON.stringify({ ok: result.ok, trashId: result.trashId, stored: result.stored, failed: result.failed }))
check('clean reports success', result.ok === true, JSON.stringify(result.failed))
check('home dir moved', !existsSync(join(home, 'fish-soul')) && existsSync(join(home, 'cache')))
check('sessions untouched', existsSync(join(home, 'sessions', 'keep', 'log.jsonl')))
check('patch row removed', !readFileSync(join(profile, 'cordis.patch.yml'), 'utf8').includes('gone-row'))
check('patch keeps live row', readFileSync(join(profile, 'cordis.patch.yml'), 'utf8').includes('- id: live'))
check('state entry removed', !readFileSync(join(profile, '.dsh-market', 'state.json'), 'utf8').includes('gone-plugin'))
check('state keeps live data', readFileSync(join(profile, '.dsh-market', 'state.json'), 'utf8').includes('"live"'))
check('compat exemption removed', JSON.parse(readFileSync(join(profile, 'compatibility.json'), 'utf8'))['gone-plugin@1.0.0'] === undefined)
check('trash listed', listTrash(home).length === 1)
check('bin shim removed', !existsSync(join(profile, 'node_modules', '.bin', 'gone.CMD')) && existsSync(join(profile, 'node_modules', '.bin', 'live.CMD')))
const workspaceAfter = readFileSync(join(profile, 'pnpm-workspace.yaml'), 'utf8')
check('workspace stale entries removed', !workspaceAfter.includes('gone-plugin'))
check('workspace keeps live entries', workspaceAfter.includes('live: true') && workspaceAfter.includes('- live@1.0.0'))
check('stale bundle row removed', !readFileSync(join(profile, 'package.json'), 'utf8').includes('gone-bundle'))
check('live bundle row kept', JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8')).dsh.profile.bundles.includes('live'))

// ---- restore --------------------------------------------------------------
const restored = restore(home, result.trashId)
console.log('restore:', JSON.stringify({ restored: restored.restored.length, failed: restored.failed.length }))
check('restore ok', restored.ok === true && restored.failed.length === 0, JSON.stringify(restored.failed))
check('home dir back', existsSync(join(home, 'fish-soul', 'soul.db')))
check('patch row back', readFileSync(join(profile, 'cordis.patch.yml'), 'utf8').includes('gone-row'))
check('state entry back', readFileSync(join(profile, '.dsh-market', 'state.json'), 'utf8').includes('gone-plugin'))
check('workspace restored', readFileSync(join(profile, 'pnpm-workspace.yaml'), 'utf8').includes('gone-plugin: true'))
check('bin shim restored', existsSync(join(profile, 'node_modules', '.bin', 'gone.CMD')))
check('bundle row restored', readFileSync(join(profile, 'package.json'), 'utf8').includes('gone-bundle'))
check('empty trash', emptyTrash(home, null) === 1)

// ---- deployment limits ----------------------------------------------------
const capped = applySelection({
  home, profileDir: profile, items: report.items, ids: chosen.slice(0, 2), confirm: true, maxItems: 1,
})
check('respects a stricter item cap', capped.ok === false && /最多清理 1 项/.test(capped.error ?? ''), capped.error)

write(join(home, 'trash-a.txt'), 'a')
write(join(home, 'trash-b.txt'), 'b')
stash(home, { entries: [{ original: join(home, 'trash-a.txt'), label: 'a', mode: 'move' }], reason: 'keep test', keep: 1 })
stash(home, { entries: [{ original: join(home, 'trash-b.txt'), label: 'b', mode: 'move' }], reason: 'keep test', keep: 1 })
check('keeps only the newest bundle', listTrash(home).length === 1, String(listTrash(home).length))

if (!process.env.KEEP_FIXTURE) rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1