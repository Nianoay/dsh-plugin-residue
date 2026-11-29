/**
 * Host-half test: mounts the plugin on a fake Cordis context and drives the real
 * tool definition and HTTP handlers against a throwaway home and profile.
 */
import { mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const root = join(tmpdir(), `residue-host-${Date.now()}`)
const home = join(root, 'home')
const profile = join(home, 'profiles', 'desktop')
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

write(join(home, 'gone-dir', 'data.bin'), 'x'.repeat(128))
write(join(profile, 'package.json'), JSON.stringify({
  dependencies: { live: '1.0.0' },
  dsh: { profile: { bundles: ['live', 'gone-bundle'] } },
}))
write(join(profile, '.dsh-market', 'state.json'), JSON.stringify({ installTimes: { 'gone-dir': {} } }))
write(join(profile, 'cordis.patch.yml'), '- id: live\n  disabled: false\n')
write(join(profile, 'pnpm-workspace.yaml'), 'allowBuilds:\n  live: true\n  gone-dir: true\n')
mkdirSync(join(profile, 'node_modules', 'live'), { recursive: true })
write(join(profile, 'node_modules', 'live', 'package.json'), '{"name":"live","version":"1.0.0"}')

process.env.DSH_HOME = home
process.env.DSH_PROFILE_DIR = profile

const { apply } = await import('../index.js')

const routes = new Map()
const captured = {}
const activeTools = new Set()
const listeners = new Map()
const ctx = {
  on(event, handler) {
    listeners.set(event, handler)
    return () => listeners.delete(event)
  },
  get(name) {
    if (name === 'webServer') {
      return {
        register: (route) => {
          // The real server refuses a second registration for one path.
          if (routes.has(route.path)) throw new Error(`duplicate exact route "${route.path}"`)
          routes.set(route.path, route.handler)
          return () => routes.delete(route.path)
        },
      }
    }
    if (name === 'tools') {
      return {
        register: (definition) => {
          if (activeTools.has(definition.name)) throw new Error(`tool "${definition.name}" already registered`)
          activeTools.add(definition.name)
          captured.tools = [...(captured.tools ?? []), definition]
          return () => activeTools.delete(definition.name)
        },
      }
    }
    if (name === 'loader') return { entries: () => [{ options: { id: 'live', name: 'live' } }] }
    return undefined
  },
}
const dispose = apply(ctx)

check('registers the agent tool', captured.tools?.length === 1 && captured.tools[0].name === 'plugin_residue')
check('declares output render', typeof captured.tools?.[0]?.output?.render === 'function')
check('registers five routes', routes.size === 5, [...routes.keys()].join(', '))

const makeRes = () => ({ statusCode: 0, body: '', writeHead(code) { this.statusCode = code }, end(text) { this.body = text ?? '' } })
const makeReq = (method, body, headers = { host: '127.0.0.1:39721' }) => {
  const handlers = new Map()
  const req = {
    method,
    headers,
    on(event, callback) {
      handlers.set(event, callback)
      return req
    },
    destroy() {},
  }
  queueMicrotask(() => {
    if (body !== undefined) handlers.get('data')?.(Buffer.from(JSON.stringify(body)))
    handlers.get('end')?.()
  })
  return req
}

// GET /dsh-residue/scan
let res = makeRes()
await routes.get('/dsh-residue/api/scan')(makeReq('GET'), res)
const scanBody = JSON.parse(res.body)
check('scan route answers 200', res.statusCode === 200 && scanBody.ok === true)
check('scan finds the orphan directory', (scanBody.report.items ?? []).some(item => item.id === 'home-dir:gone-dir'))
check('scan lists an empty trash', Array.isArray(scanBody.trash) && scanBody.trash.length === 0)

// POST /dsh-residue/clean without confirmation
res = makeRes()
await routes.get('/dsh-residue/api/clean')(makeReq('POST', { ids: ['home-dir:gone-dir'] }), res)
check('clean refuses without confirm', res.statusCode === 400 && JSON.parse(res.body).ok === false)

// POST /dsh-residue/clean with confirmation
res = makeRes()
await routes.get('/dsh-residue/api/clean')(makeReq('POST', { ids: ['home-dir:gone-dir'], confirm: true }), res)
const cleanBody = JSON.parse(res.body)
check('clean answers 200', res.statusCode === 200 && cleanBody.ok === true, res.body.slice(0, 200))
check('clean moved the directory', !existsSync(join(home, 'gone-dir')))
check('clean reported a trash id', typeof cleanBody.trashId === 'string' && cleanBody.trashId !== '')
check('clean listed the new bundle', (cleanBody.trash ?? []).length === 1)

// POST /dsh-residue/clean from a foreign origin
res = makeRes()
await routes.get('/dsh-residue/api/clean')(makeReq('POST', { ids: [], confirm: true }, { host: '127.0.0.1:39721', origin: 'http://evil.example' }), res)
check('clean refuses a foreign origin', res.statusCode === 403)

// The two kinds that rewrite a bookkeeping file instead of moving something.
check('scan finds the workspace entry', (scanBody.report.items ?? []).some(item => item.id === 'workspace:allowBuilds:gone-dir'))
check('scan finds the stale bundle row', (scanBody.report.items ?? []).some(item => item.id === 'bundle:gone-bundle'))
res = makeRes()
await routes.get('/dsh-residue/api/clean')(makeReq('POST', {
  ids: ['workspace:allowBuilds:gone-dir', 'bundle:gone-bundle'],
  confirm: true,
}), res)
const rewriteBody = JSON.parse(res.body)
check('clean rewrites workspace and manifest', (rewriteBody.results ?? []).filter(result => result.status === 'cleaned').length === 2, res.body.slice(0, 320))
check('workspace entry removed', !readFileSync(join(profile, 'pnpm-workspace.yaml'), 'utf8').includes('gone-dir'))
check('workspace keeps the live entry', readFileSync(join(profile, 'pnpm-workspace.yaml'), 'utf8').includes('live: true'))
check('bundle row removed from the manifest', !readFileSync(join(profile, 'package.json'), 'utf8').includes('gone-bundle'))
check('manifest still composes live', JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8')).dsh.profile.bundles.includes('live'))

// POST /dsh-residue/restore
res = makeRes()
await routes.get('/dsh-residue/api/restore')(makeReq('POST', { trashId: cleanBody.trashId }), res)
check('restore answers 200', res.statusCode === 200, res.body.slice(0, 200))
check('restore put the directory back', existsSync(join(home, 'gone-dir', 'data.bin')))

// The agent tool drives the same operations
const tool = captured.tools[0]
const scanResult = await tool.execute({ action: 'scan' }, {})
check('tool scan returns items', scanResult.ok === true && Array.isArray(scanResult.items))
const toolText = tool.output.render({ action: 'scan' }, scanResult)
check('tool render returns text', Array.isArray(toolText) && toolText[0]?.type === 'text' && toolText[0].text.length > 0)
const cleanResult = await tool.execute({ action: 'clean', autoSafe: true, confirm: true }, {})
check('tool clean with autoSafe works', cleanResult.ok === true, JSON.stringify(cleanResult.error))
const badAction = await tool.execute({ action: 'nope' }, {})
check('tool rejects an unknown action', badAction.ok === false)

// The stream carries plugin-manager changes to an open page.
const sseRes = {
  statusCode: 0,
  headers: {},
  chunks: [],
  writeHead(code, headers) {
    this.statusCode = code
    this.headers = headers
  },
  write(chunk) {
    this.chunks.push(String(chunk))
    return true
  },
  end() {},
  on() {},
}
await routes.get('/dsh-residue/api/stream')({ method: 'GET', headers: { host: '127.0.0.1:39721' }, on() {} }, sseRes)
check('stream answers text/event-stream', sseRes.statusCode === 200 && String(sseRes.headers['content-type']).includes('text/event-stream'))
check('stream greets the page', sseRes.chunks.some(chunk => chunk.includes('event: hello')))
listeners.get('plugin-manager/changed')?.({ kind: 'install' })
check('stream forwards a plugin change', sseRes.chunks.some(chunk => chunk.includes('event: change')))
const changeFrame = sseRes.chunks.filter(chunk => chunk.includes('event: change')).pop() ?? ''
check('stream reports whether an operation is running', changeFrame.includes('"busy":'), changeFrame)

// Cordis re-runs `apply` on a fresh context when a service it injects is re-provided.
// That must not collide with the routes and the tool this process already owns.
const second = apply(ctx)
check('re-activation does not collide', typeof second === 'function')
res = makeRes()
await routes.get('/dsh-residue/api/scan')(makeReq('GET'), res)
check('re-activation still serves the route', res.statusCode === 200 && JSON.parse(res.body).ok === true)

dispose()
check('first dispose keeps what the second activation owns', routes.size === 5, `routes=${routes.size} tools=${activeTools.size}`)
second()
check('second dispose unregisters routes', routes.size === 0)
check('second dispose unregisters the tool', activeTools.size === 0)

rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1