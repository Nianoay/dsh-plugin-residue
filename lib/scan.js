/**
 * Read-only inventory of what removed plugins leave behind.
 *
 * Every item comes from evidence on disk: the profile manifest (what is installed),
 * pnpm's lockfile (what is still resolvable), the loader's composed rows (what is
 * still declared) and the harness's own install bookkeeping (what was installed
 * before). Nothing here mutates state.
 */
import { join } from 'node:path'
import {
  formatBytes, isInside, measureTree, nameToken, PROTECTED_HOME_ENTRIES,
  PROTECTED_HOME_PREFIXES, readJsonSafe, readTextSafe, safeReadDir, statSafe,
} from './paths.js'

/** Directories under DSH_HOME that hold one plugin's storage, by bucket. */
const SUBDIR_BUCKETS = ['apps', 'cache', 'integrations', 'logs', 'storages']

/** Entries inside a bucket that belong to the harness rather than to one plugin. */
const BUCKET_PROTECTED = {
  apps: new Set([]),
  cache: new Set(['attachments']),
  logs: new Set([]),
  storages: new Set(['session_projcache', 'workspace.json']),
  integrations: new Set([]),
}

/** Directories beside the profile manifest that are never plugin data. */
const PROFILE_PROTECTED = new Set([
  'node_modules', '.dsh-market', '.plugin-manager', 'src', 'lib', 'dist', 'docs', 'test', 'tests', 'scripts',
])

/** File-name shapes that are migration or backup leftovers rather than live state. */
const TEMP_FILE = /\.(imported|kept|old|bak|tmp|orig|rej)$|\.bak-\d+$|~$/i

/** How many bytes of installed package sources the ownership probe may read. */
const OWNERSHIP_BUDGET = 4 * 1024 * 1024

/**
 * Whether a value is a plain object.
 * @param value Candidate.
 * @returns true for `{}`-shaped values.
 */
function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Read the manifest fields the scanner needs.
 *
 * The installed set is the union of every dependency field the package manager
 * honours, because a plugin may legitimately live in any of them.
 * @param profileDir Absolute profile directory.
 * @returns Dependencies and selected bundles.
 */
function readProfile(profileDir) {
  const manifest = readJsonSafe(join(profileDir, 'package.json'))
  const dependencies = {}
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    if (isObject(manifest?.[field])) Object.assign(dependencies, manifest[field])
  }
  const bundles = Array.isArray(manifest?.dsh?.profile?.bundles)
    ? manifest.dsh.profile.bundles.filter(entry => typeof entry === 'string')
    : []
  return { dependencies, bundles }
}

/**
 * Every package name the harness remembers installing: the market's own record and
 * the package manager logs kept per operation.
 * @param profileDir Absolute profile directory.
 * @returns Map of comparable token to the package name and its evidence.
 */
function readInstallHistory(profileDir) {
  const history = new Map()
  const record = (name, source) => {
    if (typeof name !== 'string' || name === '') return
    const token = nameToken(name)
    if (token === '' || history.has(token)) return
    history.set(token, { name, source })
  }
  const state = readJsonSafe(join(profileDir, '.dsh-market', 'state.json'))
  if (isObject(state?.installTimes)) {
    for (const name of Object.keys(state.installTimes)) {
      record(name, '市场的安装记录（.dsh-market/state.json）')
    }
  }
  const logRoot = join(profileDir, '.plugin-manager', 'logs')
  for (const entry of safeReadDir(logRoot)) {
    if (!entry.isDirectory()) continue
    const text = readTextSafe(join(logRoot, entry.name, 'pnpm.log'), 256 * 1024)
    for (const line of text.split(/\r?\n/)) {
      const match = /^\s*[+-]\s+(\S+)\s+\d/.exec(line)
      if (match !== null) record(match[1], '插件管理器的安装日志（.plugin-manager/logs）')
    }
  }
  return history
}

/**
 * Read the row ids and module names a patch file inserts.
 * @param patchFile Absolute path to a `cordis.patch.yml`.
 * @returns Inserted ids, inserted module names and the raw text.
 */
function readPatchInserts(patchFile) {
  const ids = []
  const names = []
  const text = readTextSafe(patchFile, 1024 * 1024)
  if (text === '') return { ids, names, text }
  let inInsert = false
  for (const raw of text.split(/\r?\n/)) {
    if (/^\s*insert:\s*$/.test(raw)) {
      inInsert = true
      continue
    }
    if (/^\S/.test(raw) && !/^-/.test(raw)) inInsert = false
    if (!inInsert) continue
    const id = /^\s*-?\s*id:\s*(\S+)/.exec(raw)
    if (id !== null) ids.push(id[1].replace(/["']/g, '').replace(/\s+#.*$/, ''))
    const name = /^\s*-?\s*name:\s*(.+?)\s*$/.exec(raw)
    if (name !== null) names.push(name[1].replace(/\s+#.*$/, '').replace(/^["']|["']$/g, ''))
  }
  return { ids, names, text }
}

/**
 * Read the fields one top-level patch item sets.
 *
 * Only the item's own first line (`- id: x`, `- insert:`) and indented keys at
 * exactly two spaces belong to it; anything deeper is configuration for the row,
 * where keys such as `id` describe models rather than loader rows.
 * @param lines The item's source lines.
 * @returns Row id, module name and whether it is an insert block.
 */
function itemFields(lines) {
  const fields = { id: null, name: null, insert: false }
  const first = (lines[0] ?? '').replace(/^-\s*/, '')
  if (/^insert:\s*$/.test(first)) fields.insert = true
  const inlineId = /^id:\s*(\S+)/.exec(first)
  if (inlineId !== null) fields.id = inlineId[1].replace(/\s+#.*$/, '')
  const inlineName = /^name:\s*(.+?)\s*$/.exec(first)
  if (inlineName !== null) fields.name = inlineName[1].replace(/\s+#.*$/, '').replace(/^["']|["']$/g, '')
  for (const line of lines.slice(1)) {
    if (/^ {2}insert:\s*$/.test(line)) fields.insert = true
    const id = /^ {2}id:\s*(\S+)/.exec(line)
    if (id !== null) fields.id = id[1].replace(/\s+#.*$/, '')
    const name = /^ {2}name:\s*(.+?)\s*$/.exec(line)
    if (name !== null) fields.name = name[1].replace(/\s+#.*$/, '').replace(/^["']|["']$/g, '')
  }
  return fields
}

/**
 * Split the profile patch file into its top-level sequence items, keeping every line
 * so a later rewrite can remove exactly one item without reformatting the rest.
 * @param text Whole patch file.
 * @returns Items with their source lines and the fields the cleaner compares.
 */
export function readPatchItems(text) {
  const items = []
  let current = null
  const lines = text.split(/\r?\n/)
  for (const [index, line] of lines.entries()) {
    if (/^- \S/.test(line) || line === '-') {
      current = { start: index, lines: [line], id: null, name: null, insert: false }
      items.push(current)
      continue
    }
    if (current !== null) current.lines.push(line)
  }
  for (const item of items) {
    const fields = itemFields(item.lines)
    item.id = fields.id
    item.name = fields.name
    item.insert = fields.insert
  }
  return { items, lines }
}

/**
 * Whether a patch row's module specifier resolves from inside the profile.
 * @param profileDir Absolute profile directory.
 * @param spec Import specifier from a patch row.
 * @returns true when the module looks present on disk.
 */
function moduleResolvable(profileDir, spec) {
  if (typeof spec !== 'string' || spec === '') return false
  if (spec.startsWith('.') || spec.startsWith('/') || /^[A-Za-z]:[\\/]/.test(spec)) {
    return statSafe(spec.startsWith('.') ? join(profileDir, spec) : spec) !== undefined
  }
  return statSafe(join(profileDir, 'node_modules', spec, 'package.json')) !== undefined
    || statSafe(join(profileDir, 'node_modules', spec)) !== undefined
}

/**
 * Concatenated text of every installed plugin, used only to decide whether a home
 * directory belongs to a package that is still installed.
 *
 * The manifests and bundle patches of every package are read first, because a
 * plugin declares its storage there; source files follow, bounded, so one huge
 * plugin cannot starve the others.
 * @param nodeModules Absolute profile `node_modules`.
 * @param names Installed package names.
 * @returns Lowercased haystack.
 */
function buildOwnershipHaystack(nodeModules, names) {
  let budget = OWNERSHIP_BUDGET
  const parts = []
  for (const name of names) {
    for (const file of ['package.json', 'cordis.patch.yml']) {
      const text = readTextSafe(join(nodeModules, name, file), 256 * 1024)
      if (text !== '') parts.push(text)
    }
    const presets = safeReadDir(join(nodeModules, name, 'presets'))
    if (presets.length > 0) parts.push(presets.map(entry => entry.name).join('\n'))
  }
  for (const name of names.slice(0, 40)) {
    if (budget <= 0) break
    const stack = [{ dir: join(nodeModules, name), depth: 0 }]
    while (stack.length > 0 && budget > 0) {
      const { dir, depth } = stack.pop()
      if (depth > 3) continue
      for (const entry of safeReadDir(dir)) {
        if (entry.name === 'node_modules' || entry.name === 'docs' || entry.name === 'test' || entry.name === 'tests') continue
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          stack.push({ dir: full, depth: depth + 1 })
          continue
        }
        if (!/\.(js|mjs|cjs|json|yml|yaml|md)$/i.test(entry.name)) continue
        const info = statSafe(full)
        if (info === undefined || info.size > 400 * 1024 || info.size > budget) continue
        budget -= info.size
        parts.push(readTextSafe(full, info.size))
      }
    }
  }
  return parts.join('\n').toLowerCase()
}

/**
 * Attribute one leftover entry to a package.
 * @param name Directory or entry name.
 * @param installed Installed package names.
 * @param history Install history keyed by token.
 * @param haystack Ownership text of the installed packages, or null when unbuilt.
 * @param loose Also accept a remembered package name contained in this one, which is
 * how files such as `tavern-installation.json` are tied back to a removed plugin.
 * @returns Owner name, the installed package that owns it, a skip flag, the evidence
 * sentence and the risk level.
 */
function attribute(name, installed, history, haystack, loose = false) {
  const token = nameToken(name)
  if (token === '') return { owner: null, installed: null, evidence: '目录名无法用于归属判断', risk: 'high' }
  const exact = installed.find(candidate => candidate.toLowerCase() === name.toLowerCase() || nameToken(candidate) === token)
  if (exact !== undefined) return { owner: exact, installed: exact, evidence: '同名插件仍在安装列表中', risk: 'low' }
  if (haystack !== null && haystack !== '' && haystack.includes(name.toLowerCase())) {
    return { owner: null, installed: null, skip: true, evidence: '已安装插件的源码里出现了这个名字', risk: 'low' }
  }
  // A directory named after an installed package with a suffix, such as `-host`.
  const prefix = installed.find((candidate) => {
    const candidateToken = nameToken(candidate)
    if (candidateToken.length < 4) return false
    const shorter = Math.min(candidateToken.length, token.length)
    return shorter >= 4 && (candidateToken.startsWith(token) || token.startsWith(candidateToken))
      && Math.abs(candidateToken.length - token.length) <= 8
  })
  if (prefix !== undefined) return { owner: prefix, installed: prefix, evidence: `目录名是已安装插件 ${prefix} 的扩展名`, risk: 'low' }
  const remembered = history.get(token)
  if (remembered !== undefined) {
    return { owner: remembered.name, installed: null, evidence: `${remembered.source}记录过 ${remembered.name}，当前未安装`, risk: 'low' }
  }
  if (loose) {
    for (const [historyToken, entry] of history) {
      if (historyToken.length < 4 || !token.includes(historyToken)) continue
      return {
        owner: entry.name,
        installed: null,
        evidence: `名字里含有 ${entry.name}，${entry.source}记录过它，当前未安装`,
        risk: 'low',
      }
    }
  }
  return { owner: null, installed: null, evidence: '没有任何插件声明这个名字', risk: 'high' }
}

/**
 * Build the full residue report.
 * @param options Scan inputs.
 * @param options.home Absolute DSH home.
 * @param options.profileDir Absolute profile directory, or null when unresolved.
 * @param options.liveIds Row ids the running loader composes.
 * @returns Items, summary and notes.
 */
export function collect({ home, profileDir, liveIds }) {
  const items = []
  const notes = []
  const warnings = []
  const seen = new Set()
  /** One collector must not take the whole report down with it. */
  const safely = (label, work) => {
    try {
      work()
    } catch (error) {
      warnings.push(`${label}扫描失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const push = (item) => {
    if (seen.has(item.id)) return
    seen.add(item.id)
    items.push(item)
  }
  if (profileDir === null) notes.push('未能定位当前 profile 目录：只扫描了 DSH 主目录。')
  const knowsLiveIds = liveIds instanceof Set && liveIds.size > 0
  if (profileDir !== null && !knowsLiveIds) {
    warnings.push('没有拿到正在运行的插件行列表：这次跳过补丁行检查，避免把还在用的配置误判成残留。')
  }
  const { dependencies, bundles } = profileDir === null ? { dependencies: {}, bundles: [] } : readProfile(profileDir)
  const installed = Object.keys(dependencies)
  const installedLower = new Set(installed.map(entry => entry.toLowerCase()))
  const history = profileDir === null ? new Map() : readInstallHistory(profileDir)
  const nodeModules = profileDir === null ? null : join(profileDir, 'node_modules')
  const lockText = profileDir === null ? '' : readTextSafe(join(profileDir, 'pnpm-lock.yaml'), 4 * 1024 * 1024)
  if (profileDir !== null && installed.length === 0) {
    warnings.push('profile 的 package.json 没读出任何依赖：无法判断哪些包还算「已安装」，孤儿判断只能看目录名。')
  }

  let haystack = null
  const ownership = (name, loose = false) => {
    if (haystack === null) haystack = buildOwnershipHaystack(nodeModules, installed)
    return attribute(name, installed, history, haystack, loose)
  }
  /** Residue loops share one filter: skip what an installed package owns. */
  const owned = owner => owner.skip === true || owner.installed !== null

  /* 1. Directory-shaped leftovers directly under DSH_HOME. */
  for (const entry of safeReadDir(home)) {
    if (!entry.isDirectory()) continue
    if (PROTECTED_HOME_ENTRIES.has(entry.name)) continue
    if (PROTECTED_HOME_PREFIXES.some(prefix => entry.name.startsWith(prefix))) continue
    const owner = ownership(entry.name)
    if (owned(owner)) continue
    const full = join(home, entry.name)
    const size = measureTree(full)
    push({
      id: `home-dir:${entry.name}`,
      category: 'home-dir',
      group: '数据目录',
      label: entry.name,
      path: full,
      target: full,
      owner: owner.owner,
      evidence: owner.evidence,
      bytes: size.bytes,
      files: size.files,
      risk: owner.risk,
      autoSafe: owner.risk === 'low' && owner.owner !== null,
      action: 'trash',
      note: size.truncated ? '目录过大，大小按前 2 万个条目估算' : '',
    })
  }

  /* 2. Per-plugin buckets: cache / logs / storages / integrations. */
  for (const bucket of SUBDIR_BUCKETS) {
    const bucketDir = join(home, bucket)
    if (statSafe(bucketDir) === undefined) continue
    for (const entry of safeReadDir(bucketDir)) {
      if (BUCKET_PROTECTED[bucket].has(entry.name)) continue
      const full = join(bucketDir, entry.name)
      const info = statSafe(full)
      if (info === undefined) continue
      const owner = ownership(entry.name, true)
      if (owned(owner)) continue
      const size = info.isDirectory() ? measureTree(full) : { bytes: info.size, files: 1, truncated: false }
      push({
        id: `subdir:${bucket}:${entry.name}`,
        category: 'home-subdir',
        group: '数据目录',
        label: `${bucket}/${entry.name}`,
        path: full,
        target: full,
        owner: owner.owner,
        evidence: owner.evidence,
        bytes: size.bytes,
        files: size.files,
        risk: owner.risk,
        autoSafe: owner.risk === 'low' && owner.owner !== null,
        action: 'trash',
        note: '',
      })
    }
  }

  /* 3. Agent presets a removed plugin dropped into the home directory. */
  const presetRoot = join(home, '.agent-presets')
  for (const entry of safeReadDir(presetRoot)) {
    if (!entry.isDirectory()) continue
    const full = join(presetRoot, entry.name)
    const owner = presetOwner(entry.name, full, nodeModules, installed)
    if (owner.installed !== null) continue
    const size = measureTree(full)
    push({
      id: `preset:${entry.name}`,
      category: 'preset',
      group: '预设',
      label: entry.name,
      path: full,
      target: full,
      owner: owner.owner,
      evidence: owner.evidence,
      bytes: size.bytes,
      files: size.files,
      risk: owner.risk,
      autoSafe: owner.risk === 'low' && owner.owner !== null,
      action: 'trash',
      note: '预设被删除后，使用它的会话会退回默认预设',
    })
  }

  /* 4. Directories a plugin created beside the profile manifest. */
  if (profileDir !== null) {
    for (const entry of safeReadDir(profileDir)) {
      if (!entry.isDirectory()) continue
      if (entry.name.startsWith('.') || PROFILE_PROTECTED.has(entry.name)) continue
      const owner = ownership(entry.name, true)
      if (owned(owner)) continue
      const full = join(profileDir, entry.name)
      const size = measureTree(full)
      push({
        id: `profile-dir:${entry.name}`,
        category: 'profile-dir',
        group: '数据目录',
        label: `profile/${entry.name}`,
        path: full,
        target: full,
        owner: owner.owner,
        evidence: owner.evidence,
        bytes: size.bytes,
        files: size.files,
        risk: owner.risk,
        autoSafe: owner.risk === 'low' && owner.owner !== null,
        action: 'trash',
        note: '',
      })
    }
  }

  /* 5. Row declarations still present in the profile patch. */
  if (profileDir !== null) {
    const patchFile = join(profileDir, 'cordis.patch.yml')
    const patchText = readTextSafe(patchFile, 2 * 1024 * 1024)
    if (patchText !== '') {
      const { items: patchItems } = readPatchItems(patchText)
      const declared = new Set(liveIds)
      for (const name of installed) {
        for (const id of readPatchInserts(join(nodeModules, name, 'cordis.patch.yml')).ids) declared.add(id)
      }
      const ownInserts = readPatchInserts(patchFile)
      for (const id of ownInserts.ids) declared.add(id)
      const unresolved = new Set(ownInserts.names.filter(name => !moduleResolvable(profileDir, name)))
      for (const name of unresolved) {
        push({
          id: `patch-insert:${name}`,
          category: 'patch-insert',
          group: '补丁行',
          label: name,
          path: patchFile,
          target: `cordis.patch.yml 的 insert 行：${name}`,
          owner: null,
          evidence: '这一行 insert 的模块在 node_modules 里找不到，下次启动会停在它上面',
          bytes: 0,
          files: 0,
          risk: 'high',
          autoSafe: false,
          action: 'manual',
          note: '请手工编辑 profile 的 cordis.patch.yml，删掉这条 insert',
        })
      }
      // Without the composed row ids, every live override would look stale — a
      // wrong answer that invites deleting real configuration. Report instead.
      if (knowsLiveIds) {
        for (const item of patchItems) {
          if (item.insert || item.id === null) continue
          if (declared.has(item.id)) continue
          const bare = item.id.split(':').pop() ?? item.id
          if (declared.has(bare)) continue
          push({
            id: `patch:${item.id}`,
            category: 'patch-row',
            group: '补丁行',
            label: item.id,
            path: patchFile,
            target: `cordis.patch.yml 的 id ${item.id}`,
            owner: null,
            evidence: '这一行覆盖的插件行已经不存在：插件卸载了，或者那一行被移除了',
            bytes: Buffer.byteLength(item.lines.join('\n')),
            files: 0,
            risk: 'medium',
            autoSafe: true,
            action: 'patch-row',
            meta: { rowId: item.id, startLine: item.start, lineCount: item.lines.length },
            note: '删除后 profile 补丁与当前插件组成一致',
          })
        }
      }
    }
  }

  /* 6. Market bookkeeping that still names removed packages. */
  if (profileDir !== null) {
    safely('市场记录', () => collectMarketState(profileDir, installedLower, push))
    safely('权限与豁免', () => collectProfileFiles(profileDir, installedLower, lockText, push))
  }
  safely('设置命名空间', () => collectSettingsNamespaces(home, installedLower, history, push))

  /* 7. Orphaned packages, empty scopes, store entries and `.bin` shims. */
  if (nodeModules !== null) {
    safely('依赖目录', () => collectNodeModules(nodeModules, dependencies, installed, lockText, push))
    safely('命令捷径', () => collectBinShims(nodeModules, push))
  }
  if (profileDir !== null) {
    safely('启动配置', () => collectBundles(profileDir, nodeModules, bundles, push))
    safely('安装日志', () => collectManagerLogs(join(profileDir, '.plugin-manager', 'logs'), pluginOperationRunning(profileDir), push))
  }

  /* 8. Migration and backup leftovers. */
  safely('迁移残留', () => collectTempFiles(home, profileDir, push))

  const bytes = items.reduce((sum, item) => sum + (item.bytes ?? 0), 0)
  const autoSafe = items.filter(item => item.autoSafe)
  return {
    generatedAt: new Date().toISOString(),
    home,
    profile: profileDir,
    installed: installed.slice().sort((a, b) => a.localeCompare(b)),
    bundleCount: bundles.length,
    items: items.sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0)),
    notes,
    warnings,
    summary: {
      count: items.length,
      bytes,
      displayBytes: formatBytes(bytes),
      autoSafeCount: autoSafe.length,
      autoSafeBytes: autoSafe.reduce((sum, item) => sum + (item.bytes ?? 0), 0),
      unknownCount: items.filter(item => item.owner === null && item.action !== 'manual').length,
    },
  }
}

/**
 * Attribute one agent preset directory.
 * @param name Preset directory name.
 * @param full Absolute preset directory.
 * @param nodeModules Absolute profile `node_modules`, or null.
 * @param installed Installed package names.
 * @returns Owner, evidence and risk.
 */
function presetOwner(name, full, nodeModules, installed) {
  if (nodeModules !== null) {
    for (const pkg of installed) {
      if (statSafe(join(nodeModules, pkg, 'presets', name)) !== undefined) {
        return { owner: pkg, installed: pkg, evidence: `${pkg} 自带 presets/${name}`, risk: 'low' }
      }
    }
  }
  const text = readTextSafe(join(full, 'preset.yml'), 64 * 1024)
    + readTextSafe(join(full, 'manifest.json'), 64 * 1024)
  const named = installed.find(pkg => text.includes(pkg))
  if (named !== undefined) return { owner: named, installed: named, evidence: `预设文件里写到了 ${named}`, risk: 'low' }
  const token = nameToken(name)
  const byName = installed.find(pkg => nameToken(pkg) === token)
  if (byName !== undefined) return { owner: byName, installed: byName, evidence: '预设名与已安装插件同名', risk: 'low' }
  return { owner: null, installed: null, evidence: '没有任何已安装插件声明这个预设', risk: 'medium' }
}

/**
 * Market state keys that name packages the profile no longer has.
 * @param profileDir Absolute profile directory.
 * @param installedLower Installed names, lowercased.
 * @param push Item sink.
 */
function collectMarketState(profileDir, installedLower, push) {
  const file = join(profileDir, '.dsh-market', 'state.json')
  const state = readJsonSafe(file)
  if (!isObject(state)) return
  const missing = name => typeof name === 'string' && name !== '' && !installedLower.has(name.toLowerCase())
  const add = (field, name, extraNote) => {
    push({
      id: `state:${field}:${name}`,
      category: 'market-state',
      group: '市场记录',
      label: `${field} · ${name}`,
      path: file,
      target: `.dsh-market/state.json 的 ${field}[${name}]`,
      owner: name,
      evidence: '市场状态里仍有这个包，但它已不在 profile 依赖里',
      bytes: 0,
      files: 0,
      risk: 'low',
      autoSafe: true,
      action: 'market-state',
      meta: { field, key: name },
      note: extraNote,
    })
  }
  for (const field of ['installTimes', 'notes', 'brokenPlugins']) {
    if (!isObject(state[field])) continue
    for (const name of Object.keys(state[field])) {
      if (missing(name)) add(field, name, field === 'installTimes' ? '安装时间的记忆只对仍在装的插件有意义' : '')
    }
  }
  for (const field of ['disabled', 'blocked', 'updateExempt']) {
    if (!Array.isArray(state[field])) continue
    for (const name of state[field]) if (missing(name)) add(field, name, '')
  }
  if (!isObject(state.groups)) return
  for (const [group, members] of Object.entries(state.groups)) {
    if (!Array.isArray(members)) continue
    const stale = members.filter(name => missing(name))
    if (stale.length === 0) continue
    push({
      id: `state:groups:${group}`,
      category: 'market-state',
      group: '市场记录',
      label: `groups · ${group}`,
      path: file,
      target: `.dsh-market/state.json 的 groups[${group}]`,
      owner: null,
      evidence: `分组里还有已卸载的成员：${stale.join('、')}`,
      bytes: 0,
      files: 0,
      risk: 'medium',
      autoSafe: false,
      action: 'market-state-members',
      meta: { field: 'groups', key: group, members: stale },
      note: '只会移除已卸载的成员，空掉的分组一并删除',
    })
  }
}

/**
 * Profile-level files that remember a package the profile no longer has.
 * @param profileDir Absolute profile directory.
 * @param installedLower Installed names, lowercased.
 * @param lockText Lockfile text.
 * @param push Item sink.
 */
function collectProfileFiles(profileDir, installedLower, lockText, push) {
  const compatFile = join(profileDir, 'compatibility.json')
  const compat = readJsonSafe(compatFile)
  if (isObject(compat)) {
    for (const key of Object.keys(compat)) {
      const at = key.lastIndexOf('@')
      const name = at > 0 ? key.slice(0, at) : key
      if (name === '' || installedLower.has(name.toLowerCase())) continue
      push({
        id: `compat:${key}`,
        category: 'profile-file',
        group: '权限与豁免',
        label: `兼容豁免 · ${key}`,
        path: compatFile,
        target: `compatibility.json 的 ${key}`,
        owner: name,
        evidence: '为这个包版本记录的兼容豁免，包已经不在 profile 里',
        bytes: 0,
        files: 0,
        risk: 'low',
        autoSafe: true,
        action: 'market-state',
        meta: { field: null, key },
        note: '重新安装该版本时会再次征求你的同意',
      })
    }
  }

  const workspaceFile = join(profileDir, 'pnpm-workspace.yaml')
  const workspace = readTextSafe(workspaceFile, 512 * 1024)
  if (workspace !== '') {
    for (const stale of staleWorkspaceEntries(workspace, installedLower, lockText)) {
      push({
        id: `workspace:${stale.section}:${stale.spec}`,
        category: 'profile-file',
        group: '权限与豁免',
        label: `${stale.section} · ${stale.spec}`,
        path: workspaceFile,
        target: `pnpm-workspace.yaml 的 ${stale.section}`,
        owner: stale.name,
        evidence: stale.evidence,
        bytes: 0,
        files: 0,
        risk: stale.risk,
        autoSafe: true,
        action: 'workspace-line',
        meta: { section: stale.section, spec: stale.spec },
        note: stale.note,
      })
    }
  }

  const marketCache = join(profileDir, '.plugin-market', 'repositories')
  if (statSafe(marketCache) === undefined) return
  const size = measureTree(marketCache)
  push({
    id: 'market-cache',
    category: 'cache',
    group: '缓存',
    label: '.plugin-market/repositories',
    path: marketCache,
    target: marketCache,
    owner: null,
    evidence: '插件市场缓存的仓库克隆，下次浏览时会重新下载',
    bytes: size.bytes,
    files: size.files,
    risk: 'low',
    autoSafe: size.bytes > 0,
    action: 'trash',
    note: '',
  })
}

/** Sections of `pnpm-workspace.yaml` that keep one entry per package. */
const WORKSPACE_SECTIONS = {
  allowBuilds: { kind: 'map', risk: 'low', note: '放行名单只对仍在安装的包有意义' },
  minimumReleaseAgeExclude: { kind: 'list', risk: 'low', note: '等待期豁免指向的版本已经装不上了' },
  patchedDependencies: {
    kind: 'map',
    risk: 'medium',
    note: '这一条会让下一次安装以 ERR_PNPM_UNUSED_PATCH 失败',
  },
  onlyBuiltDependencies: { kind: 'list', risk: 'low', note: '' },
}

/**
 * The package a `pnpm-workspace.yaml` entry names, by its section's shape.
 * @param section Section name.
 * @param line One line inside that section.
 * @returns The entry text, or null when it does not describe a package.
 */
export function workspaceEntrySpec(section, line) {
  const config = WORKSPACE_SECTIONS[section]
  if (config === undefined) return null
  if (config.kind === 'map') {
    const match = /^\s{2}(["']?)([^"':#]+?)\1\s*:/.exec(line)
    return match === null ? null : match[2].trim()
  }
  const match = /^\s{2,}- (["']?)(.+?)\1\s*$/.exec(line)
  return match === null ? null : match[2].trim()
}

/**
 * Entries of `pnpm-workspace.yaml` that name a package the profile no longer has.
 * @param workspace Whole file.
 * @param installedLower Installed names, lowercased.
 * @param lockText Lockfile text, which still proves a transitive package live.
 * @returns Stale entries with the section they belong to.
 */
function staleWorkspaceEntries(workspace, installedLower, lockText) {
  const stale = []
  let section = null
  for (const line of workspace.split(/\r?\n/)) {
    const header = /^([A-Za-z][\w-]*):\s*$/.exec(line)
    if (header !== null) {
      section = Object.hasOwn(WORKSPACE_SECTIONS, header[1]) ? header[1] : null
      continue
    }
    if (/^\S/.test(line)) {
      section = null
      continue
    }
    if (section === null) continue
    const spec = workspaceEntrySpec(section, line)
    if (spec === null || spec === '' || spec === 'true' || spec === 'false') continue
    const at = spec.lastIndexOf('@')
    const name = at > 1 ? spec.slice(0, at) : spec
    if (name === '' || installedLower.has(name.toLowerCase())) continue
    if (WORKSPACE_SECTIONS[section].kind === 'map' && lockText.includes(name)) continue
    stale.push({
      section,
      spec,
      name,
      risk: WORKSPACE_SECTIONS[section].risk,
      note: WORKSPACE_SECTIONS[section].note,
      evidence: `${section} 里还留着 ${spec}，这个包已经不在 profile 依赖里`,
    })
  }
  return stale
}

/**
 * Orphaned packages, empty scope directories and unused store entries.
 * @param nodeModules Absolute profile `node_modules`.
 * @param dependencies Declared dependency map.
 * @param installed Installed package names.
 * @param lockText Lockfile text.
 * @param push Item sink.
 */
function collectNodeModules(nodeModules, dependencies, installed, lockText, push) {
  const declared = new Set(installed.map(name => name.toLowerCase()))
  const candidates = []
  for (const entry of safeReadDir(nodeModules)) {
    if (entry.name.startsWith('.')) continue
    if (entry.name.startsWith('@')) {
      const children = safeReadDir(join(nodeModules, entry.name))
      if (children.length === 0) {
        if (entry.name === '@deepseek-ai') continue
        const full = join(nodeModules, entry.name)
        push({
          id: `nm-scope:${entry.name}`,
          category: 'node-modules',
          group: '依赖目录',
          label: entry.name,
          path: full,
          target: full,
          owner: entry.name,
          evidence: '空的作用域目录：里面的包都卸载了，目录本身留了下来',
          bytes: 0,
          files: 0,
          risk: 'low',
          autoSafe: true,
          action: 'trash',
          note: '',
        })
        continue
      }
      for (const scoped of children) {
        candidates.push({ name: `${entry.name}/${scoped.name}`, full: join(nodeModules, entry.name, scoped.name), link: scoped.isSymbolicLink() })
      }
      continue
    }
    candidates.push({ name: entry.name, full: join(nodeModules, entry.name), link: entry.isSymbolicLink() })
  }

  for (const candidate of candidates) {
    const manifest = readJsonSafe(join(candidate.full, 'package.json'))
    if (declared.has(candidate.name.toLowerCase())) {
      if (manifest === undefined) {
        push(
          candidate.link
            ? {
              id: `nm-dangling:${candidate.name}`,
              category: 'node-modules',
              group: '依赖目录',
              label: candidate.name,
              path: candidate.full,
              target: candidate.full,
              owner: candidate.name,
              evidence: 'package.json 仍在引用它，但链接目标已经不存在',
              bytes: 0,
              files: 0,
              risk: 'medium',
              autoSafe: false,
              action: 'trash',
              note: '重新安装该插件，或从 profile 依赖里移除它',
            }
            : {
              id: `nm-broken:${candidate.name}`,
              category: 'node-modules',
              group: '依赖目录',
              label: candidate.name,
              path: candidate.full,
              target: candidate.full,
              owner: candidate.name,
              evidence: 'profile 依赖里有它，但目录里没有可读的 package.json：这次安装不完整',
              bytes: 0,
              files: 0,
              risk: 'high',
              autoSafe: false,
              action: 'manual',
              note: '重新安装这个插件（插件管理器 → 安装），不要手工删目录',
            },
        )
      }
      continue
    }
    if (candidate.name.startsWith('@deepseek-ai/')) continue
    if (lockText.includes(candidate.name)) continue
    const size = candidate.link ? { bytes: 0, files: 0 } : measureTree(candidate.full)
    const version = typeof manifest?.version === 'string' ? ` ${manifest.version}` : ''
    push({
      id: `nm:${candidate.name}`,
      category: 'node-modules',
      group: '依赖目录',
      label: `${candidate.name}${version}`,
      path: candidate.full,
      target: candidate.full,
      owner: candidate.name,
      evidence: '既不在 profile 依赖里，也不在 pnpm-lock.yaml 里',
      bytes: size.bytes,
      files: size.files,
      risk: 'medium',
      autoSafe: false,
      action: 'trash',
      note: candidate.link ? `这是一个本地链接（junction），解析到 ${dependencies[candidate.name] ?? '外部目录'}` : '',
    })
  }

  // A declared dependency with no directory at all: that plugin cannot load.
  for (const name of installed) {
    if (name.startsWith('@deepseek-ai/')) continue
    if (statSafe(join(nodeModules, name)) !== undefined) continue
    push({
      id: `nm-absent:${name}`,
      category: 'node-modules',
      group: '依赖目录',
      label: name,
      path: join(nodeModules, name),
      target: `package.json 依赖 ${name}`,
      owner: name,
      evidence: 'profile 依赖里有它，node_modules 里没有：这个插件这次启动不起来',
      bytes: 0,
      files: 0,
      risk: 'high',
      autoSafe: false,
      action: 'manual',
      note: '用插件管理器重新安装它；直接删依赖会留下同样的空缺',
    })
  }

  const store = join(nodeModules, '.pnpm')
  if (statSafe(store) === undefined) return
  for (const entry of safeReadDir(store)) {
    if (!entry.isDirectory()) continue
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const at = entry.name.lastIndexOf('@')
    if (at <= 0) continue
    const name = entry.name.slice(0, at).replace(/\+/g, '/')
    if (name === '' || lockText.includes(name)) continue
    const full = join(store, entry.name)
    const size = measureTree(full, { entries: 4000, depth: 6 })
    push({
      id: `pnpm:${entry.name}`,
      category: 'pnpm-store',
      group: '依赖目录',
      label: entry.name,
      path: full,
      target: full,
      owner: name,
      evidence: 'pnpm 的虚拟存储里还有这个包，pnpm-lock.yaml 已经不再引用它',
      bytes: size.bytes,
      files: size.files,
      risk: 'low',
      autoSafe: true,
      action: 'trash',
      note: 'pnpm 自己不会回收被放弃的存储条目',
    })
  }
}

/**
 * `node_modules/.bin` shims whose package is gone.
 *
 * pnpm writes three files per command and does not always take them away; the
 * leftover command then fails with an ENOENT nobody can explain.
 * @param nodeModules Absolute profile `node_modules`.
 * @param push Item sink.
 */
function collectBinShims(nodeModules, push) {
  const bin = join(nodeModules, '.bin')
  if (statSafe(bin) === undefined) return
  const groups = new Map()
  for (const entry of safeReadDir(bin)) {
    const base = entry.name.replace(/\.(?:cmd|ps1|bat|sh)$/i, '')
    const files = groups.get(base) ?? []
    files.push(entry.name)
    groups.set(base, files)
  }
  for (const [base, files] of groups) {
    const text = files
      .filter(name => /\.(?:cmd|ps1)$/i.test(name))
      .map(name => readTextSafe(join(bin, name), 16 * 1024))
      .join('\n')
    // Both shim flavours name the package as the first hopped directory.
    const match = /(?:%~dp0\\(?:\.\.[\\/])+|basedir\/(?:\.\.[\\/])+)([^\s"/\\]+)(?:[\\/]([^\s"/\\]+))?/.exec(text)
    if (match === null) continue
    const pkg = match[1].startsWith('@') && match[2] !== undefined ? `${match[1]}/${match[2]}` : match[1]
    if (pkg === '' || statSafe(join(nodeModules, pkg, 'package.json')) !== undefined) continue
    let bytes = 0
    for (const name of files) {
      const info = statSafe(join(bin, name))
      if (info !== undefined) bytes += info.size
    }
    push({
      id: `bin:${base}`,
      category: 'bin-shim',
      group: '依赖目录',
      label: base,
      path: join(bin, files[0]),
      target: `.bin/${base}*`,
      owner: pkg,
      evidence: `命令 ${base} 指向 ${pkg}，这个包已经不在 node_modules 里`,
      bytes,
      files: files.length,
      risk: 'low',
      autoSafe: true,
      action: 'trash-many',
      meta: { paths: files.map(name => join(bin, name)) },
      note: '删掉后这条命令不再出现在 PATH 上；重新安装那个插件会重建它',
    })
  }
}

/**
 * Bundle rows that name a package the profile cannot resolve.
 *
 * `dsh.profile.bundles` is composed before anything else, so one stale name stops
 * the next start entirely — the most serious residue there is.
 * @param profileDir Absolute profile directory.
 * @param nodeModules Absolute profile `node_modules`, or null.
 * @param bundles Declared bundle names.
 * @param push Item sink.
 */
function collectBundles(profileDir, nodeModules, bundles, push) {
  const file = join(profileDir, 'package.json')
  for (const name of bundles) {
    if (typeof name !== 'string' || name === '') continue
    // Official bundles resolve from the installation, not from the profile.
    if (name.startsWith('@deepseek-ai/')) continue
    if (nodeModules !== null && statSafe(join(nodeModules, name, 'package.json')) !== undefined) continue
    push({
      id: `bundle:${name}`,
      category: 'bundle-row',
      group: '启动配置',
      label: name,
      path: file,
      target: `package.json 的 dsh.profile.bundles → ${name}`,
      owner: name,
      evidence: '这一项声明了 bundle，但 node_modules 里找不到它：下次启动会停在它上面',
      bytes: 0,
      files: 0,
      risk: 'high',
      autoSafe: false,
      action: 'manifest-bundle',
      meta: { name },
      note: '删掉后 DSH 才能启动；重新安装这个插件会自己加回来',
    })
  }
}

/**
 * Whether a plugin package operation is running right now.
 *
 * The plugin manager writes `.plugin-manager/run.json` for the lifetime of a pnpm
 * run; deleting its logs from under it loses that run's diagnostics.
 * @param profileDir Absolute profile directory, or null.
 * @returns true while an operation holds the profile.
 */
export function pluginOperationRunning(profileDir) {
  if (profileDir === null) return false
  const run = readJsonSafe(join(profileDir, '.plugin-manager', 'run.json'))
  const pid = run?.pid
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * Setting namespaces in `settings.yaml` that only a removed package used.
 *
 * The file's top-level keys are namespaces a plugin registered. An entry is
 * reported only when an install record proves the owning package existed and the
 * profile no longer has it — a namespace nobody remembers is not evidence.
 * @param home Absolute DSH home.
 * @param installedLower Installed names, lowercased.
 * @param history Install history keyed by token.
 * @param push Item sink.
 */
function collectSettingsNamespaces(home, installedLower, history, push) {
  const file = join(home, 'settings.yaml')
  const text = readTextSafe(file, 4 * 1024 * 1024)
  if (text === '') return
  const installedTokens = new Set([...installedLower].map(name => nameToken(name)))
  const seen = new Set()
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Za-z0-9_.@-]+):(?:\s*$|\s+\S)/.exec(line)
    if (match === null) continue
    const key = match[1]
    if (seen.has(key)) continue
    seen.add(key)
    const token = nameToken(key)
    if (token === '' || installedLower.has(key.toLowerCase()) || installedTokens.has(token)) continue
    const remembered = history.get(token)
    if (remembered === undefined) continue
    push({
      id: `settings:${key}`,
      category: 'settings-namespace',
      group: '配置残留',
      label: `settings.yaml · ${key}`,
      path: file,
      target: `settings.yaml 的 ${key} 命名空间`,
      owner: remembered.name,
      evidence: `${remembered.source}记录过 ${remembered.name}，这一段设置已经没有插件在用`,
      bytes: 0,
      files: 0,
      risk: 'medium',
      autoSafe: false,
      action: 'manual',
      note: 'settings.yaml 由你手工维护，插件不替你改；确认没用后删掉这一段即可',
    })
  }
}

/**
 * Operation logs older than a day.
 * @param logRoot Absolute `.plugin-manager/logs`.
 * @param busy Whether a plugin operation currently holds the profile.
 * @param push Item sink.
 */
function collectManagerLogs(logRoot, busy, push) {
  if (statSafe(logRoot) === undefined) return
  const cutoff = Date.now() - 24 * 60 * 60 * 1000
  for (const kind of ['operation', 'github-connection']) {
    const dirs = []
    let bytes = 0
    let files = 0
    for (const entry of safeReadDir(logRoot)) {
      if (!entry.isDirectory() || !entry.name.startsWith(`${kind}-`)) continue
      const full = join(logRoot, entry.name)
      const info = statSafe(full)
      if (info === undefined || info.mtimeMs > cutoff) continue
      const size = measureTree(full, { entries: 50, depth: 2 })
      bytes += size.bytes
      files += size.files
      dirs.push(full)
    }
    if (dirs.length === 0) continue
    push({
      id: `manager-logs:${kind}`,
      category: 'manager-logs',
      group: '安装日志',
      label: `${kind} 日志 × ${dirs.length}`,
      path: logRoot,
      target: `.plugin-manager/logs/${kind}-*`,
      owner: null,
      evidence: '每次安装或卸载都会写一份日志，插件管理器从不清理',
      bytes,
      files,
      risk: 'low',
      autoSafe: !busy,
      action: 'trash-many',
      meta: { paths: dirs },
      note: busy
        ? '当前有插件操作正在运行，等它结束后再清理'
        : '保留最近 24 小时的日志，方便排查还没有结束的操作',
    })
  }
}

/**
 * Migration and backup leftovers in the home and profile roots.
 * @param home Absolute DSH home.
 * @param profileDir Absolute profile directory, or null.
 * @param push Item sink.
 */
function collectTempFiles(home, profileDir, push) {
  const roots = [home]
  if (profileDir !== null) roots.push(profileDir)
  for (const root of roots) {
    for (const entry of safeReadDir(root)) {
      if (!entry.isFile() || !TEMP_FILE.test(entry.name)) continue
      const full = join(root, entry.name)
      const info = statSafe(full)
      if (info === undefined) continue
      push({
        id: `temp:${full}`,
        category: 'temp-file',
        group: '迁移残留',
        label: entry.name,
        path: full,
        target: full,
        owner: null,
        evidence: '迁移、备份或向导留下的文件，卸载插件不会带着它们走',
        bytes: info.size,
        files: 1,
        risk: 'medium',
        autoSafe: false,
        action: 'trash',
        note: '可能是你自己的备份，删除前请确认内容',
      })
    }
  }
}

/**
 * Whether a path may be touched by the cleaner at all.
 * @param home Absolute DSH home.
 * @param profileDir Absolute profile directory, or null.
 * @param path Candidate path.
 * @returns true when the path is inside the home or the profile.
 */
export function isManagedPath(home, profileDir, path) {
  if (isInside(home, path)) return true
  return profileDir !== null && isInside(profileDir, path)
}