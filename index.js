/**
 * Host half of the plugin-residue bundle.
 *
 * Two callers drive one implementation: the agent tool `plugin_residue` and the
 * settings panel, which reaches the same functions over three same-origin routes.
 * Scanning is read-only; cleaning moves what it removes into a trash bundle under
 * `DSH_HOME/plugin-residue`, so every run can be undone.
 */
import { collect, pluginOperationRunning } from './lib/scan.js'
import { applySelection } from './lib/clean.js'
import { emptyTrash, listTrash, restore } from './lib/trash.js'
import { resolveHome, resolveProfileDir } from './lib/paths.js'

export const name = 'plugin-residue'

/**
 * Wait for the HTTP carrier before applying.
 *
 * Without this the plugin applies during boot while `webServer` is still being
 * provided, registers nothing, and the settings page then talks to a 404. The tool
 * registry is read with `ctx.get` instead, so a host without it still gets routes.
 */
export const inject = ['webServer']

/**
 * Route prefix owned by this plugin.
 *
 * Namespaced under `api` so a route registered by an earlier build of this module
 * (whose handler a reload cannot replace in-process) never shadows the current one.
 */
const BASE = '/dsh-residue/api'

/** Largest JSON body the cleaner accepts. */
const MAX_BODY = 512 * 1024

/**
 * Open `text/event-stream` responses.
 *
 * The plugin manager announces every completed operation on
 * `plugin-manager/changed`; forwarding that to the page lets the panel rescan by
 * itself instead of asking the user to press a button after an uninstall.
 */
const STREAMS = new Set()

/** Most concurrent streams one host should hold open for one page. */
const MAX_STREAMS = 8

/**
 * Routes and tools this process already owns.
 *
 * Two failure modes need this. Cordis re-runs `apply` on a fresh context when a
 * service it injects is re-provided, and the web server refuses a second
 * registration for one path. A *module reload* is worse: the new instance starts
 * with an empty map while the server still holds the old instance's handler, so
 * the panel would keep talking to old code. Keeping the table on `globalThis` and
 * reading it inside the registered wrapper means the oldest surviving registration
 * always serves the newest handler.
 */
const ROUTES_KEY = Symbol.for('dsh-plugin-residue.routes')
const TOOLS_KEY = Symbol.for('dsh-plugin-residue.tools')

/**
 * The process-wide map stored under one symbol.
 * @param key Symbol key.
 * @returns The shared map.
 */
function sharedMap(key) {
  const scope = globalThis
  if (scope[key] === undefined) scope[key] = new Map()
  return scope[key]
}

const ROUTES = sharedMap(ROUTES_KEY)
const TOOLS = sharedMap(TOOLS_KEY)

/**
 * Register one exact route, or re-point the one this process already holds.
 * @param webServer Web server service.
 * @param route Route definition.
 * @param owner Identity of the activation asking for it.
 * @returns Cleanup that only acts while this activation still owns the route.
 */
function mountRoute(webServer, route, owner) {
  const existing = ROUTES.get(route.path)
  if (existing !== undefined) {
    existing.route = route
    existing.owner = owner
    return () => {
      if (ROUTES.get(route.path) !== existing || existing.owner !== owner) return
      ROUTES.delete(route.path)
      existing.dispose()
    }
  }
  const record = { route, owner, dispose: () => {} }
  ROUTES.set(route.path, record)
  try {
    record.dispose = webServer.register({
      ...route,
      handler: (req, res) => {
        const live = ROUTES.get(route.path)
        if (live === undefined) {
          res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' })
          res.end('plugin-residue: no handler')
          return
        }
        return live.route.handler(req, res)
      },
    })
  } catch {
    // An earlier instance of this module owns the path. It reads the same shared
    // table, so it already serves this activation's handler; nothing else to do.
  }
  return () => {
    // A later activation may have taken the route over; only its own cleanup may drop it.
    if (ROUTES.get(route.path) !== record || record.owner !== owner) return
    ROUTES.delete(route.path)
    record.dispose()
  }
}

/**
 * Register the agent tool, replacing any registration this process already holds.
 * @param tools Tool registry.
 * @param definition Tool definition.
 * @param owner Identity of the activation asking for it.
 * @returns Cleanup that only acts while this activation still owns the tool.
 */
function mountTool(tools, definition, owner) {
  const existing = TOOLS.get(definition.name)
  if (existing !== undefined) {
    try {
      existing.dispose()
    } catch {
      /* the previous registration is already gone */
    }
    TOOLS.delete(definition.name)
  }
  const record = { owner, dispose: tools.register(definition) }
  TOOLS.set(definition.name, record)
  return () => {
    if (TOOLS.get(definition.name) !== record) return
    TOOLS.delete(definition.name)
    record.dispose()
  }
}

/**
 * Row ids the running loader composes, which is the authority on whether a profile
 * patch override still points at something.
 * @param ctx Plugin context.
 * @returns Set of entry ids, with include prefixes stripped as well.
 */
function liveRowIds(ctx) {
  const ids = new Set()
  try {
    const loader = ctx.get('loader')
    const entries = typeof loader?.entries === 'function' ? loader.entries() : []
    for (const entry of entries) {
      const id = entry?.options?.id
      if (typeof id !== 'string' || id === '') continue
      ids.add(id)
      const bare = id.split(':').pop()
      if (typeof bare === 'string' && bare !== '') ids.add(bare)
    }
  } catch {
    /* a loader that is still starting has no entries yet */
  }
  return ids
}

/**
 * Write one JSON response.
 * @param res Node response.
 * @param status HTTP status.
 * @param value Serializable body.
 */
function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

/**
 * Read a bounded JSON request body.
 * @param req Node request.
 * @returns Parsed body, or null when it is not JSON.
 */
function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    let size = 0
    let done = false
    const finish = (value) => {
      if (done) return
      done = true
      resolve(value)
    }
    req.on('data', (chunk) => {
      if (done) return
      size += chunk.length
      if (size > MAX_BODY) {
        finish(null)
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (chunks.length === 0) {
        finish(null)
        return
      }
      try {
        finish(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        finish(null)
      }
    })
    req.on('error', () => finish(null))
  })
}

/**
 * Whether a request comes from the page this server serves.
 * @param req Node request.
 * @returns true when the Origin header is absent or names this host.
 */
function sameOrigin(req) {
  const origin = req.headers.origin
  if (typeof origin !== 'string' || origin === '') return true
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}

/** Defaults a deployment can override in the bundle row's `config`. */
const DEFAULT_KEEP_TRASH = 20
const DEFAULT_MAX_ITEMS = 300

/**
 * Read the deployment's overrides from the row config.
 *
 * The plugin declares no Config schema on purpose — that would need a schema
 * library a profile-installed plugin cannot resolve — so the values are parsed
 * defensively and clamped instead of validated.
 * @param config Row config from the profile patch, if any.
 * @returns Bounded numbers the cleaner uses.
 */
function readSettings(config) {
  const pick = (value, fallback, min, max) => {
    const number = Number(value)
    if (!Number.isFinite(number)) return fallback
    return Math.min(Math.max(Math.trunc(number), min), max)
  }
  return {
    keepTrash: pick(config?.keepTrash, DEFAULT_KEEP_TRASH, 1, 200),
    maxItems: pick(config?.maxItems, DEFAULT_MAX_ITEMS, 1, 1000),
  }
}

/**
 * Register the plugin on the host.
 * @param ctx Plugin context.
 * @param config Row config: `keepTrash` and `maxItems` overrides.
 */
export function apply(ctx, config) {
  const home = resolveHome()
  const profileDir = resolveProfileDir(home)
  const settings = readSettings(config)
  const disposers = []

  const scan = () => collect({ home, profileDir, liveIds: liveRowIds(ctx) })

  /** A scan that fails must still leave the panel usable. */
  const safeScan = () => {
    try {
      return scan()
    } catch (error) {
      return {
        generatedAt: new Date().toISOString(),
        home,
        profile: profileDir,
        installed: [],
        bundleCount: 0,
        items: [],
        notes: [],
        warnings: [`扫描整体失败：${messageOf(error)}`],
        summary: {
          count: 0, bytes: 0, displayBytes: '0 B', autoSafeCount: 0, autoSafeBytes: 0, unknownCount: 0,
        },
      }
    }
  }

  const clean = (ids, confirm) => {
    if (pluginOperationRunning(profileDir)) {
      return {
        ok: false,
        error: '插件管理器正在安装/卸载插件，等它结束后再清理：现在删日志会丢掉那次操作的输出。',
      }
    }
    const report = safeScan()
    const result = applySelection({
      home,
      profileDir,
      items: report.items,
      ids,
      confirm,
      maxItems: settings.maxItems,
      keep: settings.keepTrash,
    })
    return { ...result, remaining: result.ok === false ? undefined : safeScan().summary }
  }

  const owner = {}
  const webServer = ctx.get('webServer')
  if (webServer !== undefined && typeof webServer.register === 'function') {
    const register = route => mountRoute(webServer, route, owner)
    disposers.push(register({
      kind: 'exact',
      path: `${BASE}/scan`,
      handler: (req, res) => {
        if (req.method !== 'GET') {
          res.writeHead(405, { allow: 'GET' })
          res.end()
          return
        }
        try {
          sendJson(res, 200, { ok: true, report: safeScan(), trash: listTrash(home) })
        } catch (error) {
          sendJson(res, 500, { ok: false, error: messageOf(error) })
        }
      },
    }))

    disposers.push(register({
      kind: 'exact',
      path: `${BASE}/clean`,
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          res.writeHead(405, { allow: 'POST' })
          res.end()
          return
        }
        if (!sameOrigin(req)) {
          sendJson(res, 403, { ok: false, error: 'untrusted origin' })
          return
        }
        const body = await readJsonBody(req)
        const ids = Array.isArray(body?.ids) ? body.ids.filter(id => typeof id === 'string') : []
        try {
          const result = clean(ids, body?.confirm === true)
          sendJson(res, result.ok === false ? 400 : 200, { ...result, trash: listTrash(home) })
        } catch (error) {
          sendJson(res, 500, { ok: false, error: messageOf(error) })
        }
      },
    }))

    disposers.push(register({
      kind: 'exact',
      path: `${BASE}/restore`,
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          res.writeHead(405, { allow: 'POST' })
          res.end()
          return
        }
        if (!sameOrigin(req)) {
          sendJson(res, 403, { ok: false, error: 'untrusted origin' })
          return
        }
        const body = await readJsonBody(req)
        const trashId = typeof body?.trashId === 'string' ? body.trashId : ''
        if (trashId === '') {
          sendJson(res, 400, { ok: false, error: '缺少 trashId' })
          return
        }
        try {
          const result = restore(home, trashId)
          sendJson(res, result.ok ? 200 : 400, { ...result, trash: listTrash(home) })
        } catch (error) {
          sendJson(res, 500, { ok: false, error: messageOf(error) })
        }
      },
    }))

    disposers.push(register({
      kind: 'exact',
      path: `${BASE}/stream`,
      handler: (req, res) => {
        if (req.method !== 'GET') {
          res.writeHead(405, { allow: 'GET' })
          res.end()
          return
        }
        if (STREAMS.size >= MAX_STREAMS) {
          sendJson(res, 503, { ok: false, error: 'too many open streams' })
          return
        }
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-store',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        })
        res.write('event: hello\ndata: {"ok":true}\n\n')
        const client = {
          res,
          ping: setInterval(() => {
            try {
              res.write(': ping\n\n')
            } catch {
              /* the peer went away; 'close' cleans the rest up */
            }
          }, 25_000),
        }
        STREAMS.add(client)
        const close = () => {
          clearInterval(client.ping)
          STREAMS.delete(client)
        }
        req.on('close', close)
        res.on('close', close)
      },
    }))

    disposers.push(register({
      kind: 'exact',
      path: `${BASE}/trash/empty`,
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          res.writeHead(405, { allow: 'POST' })
          res.end()
          return
        }
        if (!sameOrigin(req)) {
          sendJson(res, 403, { ok: false, error: 'untrusted origin' })
          return
        }
        const body = await readJsonBody(req)
        const ids = Array.isArray(body?.trashIds) ? body.trashIds.filter(id => typeof id === 'string') : null
        try {
          const removed = emptyTrash(home, ids)
          sendJson(res, 200, { ok: true, removed, trash: listTrash(home) })
        } catch (error) {
          sendJson(res, 500, { ok: false, error: messageOf(error) })
        }
      },
    }))
  }

  /**
   * Tell every open page that the plugin set changed.
   * @param change Payload the plugin manager emitted.
   */
  const announce = (change) => {
    const busy = pluginOperationRunning(profileDir)
    const line = `event: change\ndata: ${JSON.stringify({
      at: Date.now(),
      kind: typeof change === 'object' && change !== null ? change.kind ?? change.type ?? null : null,
      busy,
    })}\n\n`
    for (const client of [...STREAMS]) {
      try {
        client.res.write(line)
      } catch {
        clearInterval(client.ping)
        STREAMS.delete(client)
      }
    }
  }
  if (typeof ctx.on === 'function') {
    // `changed` announces the result, `operation` and `install-state` let the page
    // show "an install is running" while it happens.
    for (const event of ['plugin-manager/changed', 'plugin-manager/operation', 'plugin-manager/install-state']) {
      try {
        disposers.push(ctx.on(event, announce))
      } catch {
        /* a host that does not provide this event keeps the manual rescan button */
      }
    }
  }
  const tools = ctx.get('tools')
  if (tools !== undefined && typeof tools.register === 'function') {
    try {
      disposers.push(mountTool(tools, residueTool(safeScan, clean), owner))
    } catch {
      /* a tool registry that rejects the definition must not take the panel with it */
    }
  }

  return () => {
    // Close any page still holding a stream open, so unloading cannot leave
    // timers pinging a dead listener.
    for (const client of [...STREAMS]) {
      clearInterval(client.ping)
      STREAMS.delete(client)
      try {
        client.res.end()
      } catch {
        /* the peer already closed */
      }
    }
    for (const dispose of disposers.reverse()) {
      try {
        dispose()
      } catch {
        /* already disposed with the context */
      }
    }
  }
}

/**
 * Message text for an unknown error.
 * @param error Caught value.
 * @returns Display string.
 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The model-facing tool: one operation with an `action` parameter.
 * @param scan Read-only report builder.
 * @param clean Applies a selection.
 * @returns Raw tool definition accepted by `ctx.tools.register`.
 */
function residueTool(scan, clean) {
  return {
    name: 'plugin_residue',
    description:
      'Find and remove what uninstalled DSH plugins left behind: orphaned data directories under DSH_HOME, '
      + 'stale market bookkeeping, dead profile patch rows, bundle rows that no longer resolve, '
      + 'pnpm-workspace.yaml entries for gone packages, dangling node_modules/.bin shims, orphaned '
      + 'dependency directories, pnpm store entries and old plugin-manager logs. `scan` is read-only; '
      + '`clean` moves the selected items into DSH_HOME/plugin-residue/trash first, and `restore` puts a '
      + 'run back. Cleaning never touches sessions, attachments, storages or anything outside DSH_HOME '
      + 'and the profile.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['scan', 'clean', 'restore', 'empty_trash'],
          description: 'scan: read-only report. clean: move the selected item ids to the trash. restore: undo one earlier clean run. empty_trash: delete trash bundles permanently.',
        },
        ids: {
          type: 'array',
          items: { type: 'string' },
          description: 'clean only: item ids from a scan. Omit with `autoSafe: true` to take every item the scan marked as safe.',
        },
        autoSafe: {
          type: 'boolean',
          description: 'clean only: use every item the report marked autoSafe instead of listing ids.',
        },
        confirm: {
          type: 'boolean',
          description: 'clean only: must be true. Restate that the user asked for this deletion.',
        },
        trashId: {
          type: 'string',
          description: 'restore only: the trash bundle id a clean run returned.',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          ok: { type: 'boolean' },
          summary: { type: 'object', additionalProperties: true },
          items: { type: 'array', items: { type: 'object', additionalProperties: true } },
          results: { type: 'array', items: { type: 'object', additionalProperties: true } },
          trashId: { type: 'string' },
          error: { type: 'string' },
        },
      },
      render: (args, value) => [{ type: 'text', text: renderToolResult(value) }],
    },
    execute: async (args) => {
      const action = typeof args?.action === 'string' ? args.action : 'scan'
      if (action === 'scan') {
        const report = scan()
        return {
          ok: true,
          home: report.home,
          profile: report.profile,
          summary: report.summary,
          notes: report.notes,
          warnings: report.warnings ?? [],
          items: report.items.map(item => ({
            id: item.id,
            category: item.category,
            label: item.label,
            owner: item.owner,
            risk: item.risk,
            autoSafe: item.autoSafe,
            bytes: item.bytes,
            evidence: item.evidence,
            target: item.target,
          })),
          trash: listTrash(report.home).slice(0, 10),
        }
      }
      if (action === 'clean') {
        const report = scan()
        const ids = Array.isArray(args?.ids) && args.ids.length > 0
          ? args.ids.filter(id => typeof id === 'string')
          : args?.autoSafe === true ? report.items.filter(item => item.autoSafe).map(item => item.id) : []
        if (ids.length === 0) {
          return { ok: false, error: '没有要清理的项目：请传 ids，或用 autoSafe: true 选择报告里标记为安全的项目。' }
        }
        try {
          return clean(ids, args?.confirm === true)
        } catch (error) {
          return { ok: false, error: messageOf(error) }
        }
      }
      if (action === 'restore') {
        const trashId = typeof args?.trashId === 'string' ? args.trashId : ''
        if (trashId === '') return { ok: false, error: 'restore 需要 trashId：先 scan，传回上一次 clean 返回的 trashId。' }
        return restore(resolveHome(), trashId)
      }
      if (action === 'empty_trash') {
        const removed = emptyTrash(resolveHome(), null)
        return { ok: true, removed }
      }
      return { ok: false, error: `未知的 action：${action}` }
    },
  }
}

/**
 * Render a tool result as one text block.
 * @param value Tool value.
 * @returns Display text.
 */
function renderToolResult(value) {
  if (value === null || typeof value !== 'object') return String(value)
  if (value.error !== undefined && value.ok !== true) return String(value.error)
  if (Array.isArray(value.results)) {
    const lines = value.results.map(result => `- ${result.status === 'cleaned' ? '已清理' : result.status === 'skipped' ? '跳过' : '失败'}: ${result.detail ?? result.id}`)
    return [`回收站：${value.trashId ?? '-'}`, ...lines].join('\n')
  }
  if (Array.isArray(value.items)) {
    const { summary } = value
    const head = `发现 ${summary?.count ?? value.items.length} 项残留，共 ${summary?.displayBytes ?? '?'}；其中 ${summary?.autoSafeCount ?? 0} 项可安全清理。`
    const rows = value.items.slice(0, 40).map(item => `- [${item.category}] ${item.label} (${item.owner ?? '归属未知'}) — ${item.evidence}`)
    const warnings = Array.isArray(value.warnings) && value.warnings.length > 0
      ? [`注意：${value.warnings.join('；')}`]
      : []
    return [head, ...warnings, ...rows].join('\n')
  }
  return JSON.stringify(value)
}