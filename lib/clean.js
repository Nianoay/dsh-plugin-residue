/**
 * Applying a residue report.
 *
 * Two kinds of change exist: moving a leftover into the trash bundle, and rewriting
 * one line (or one key) out of a bookkeeping file after its previous bytes are
 * stored beside it. Every touched file is backed up before it changes, so the
 * restore action can undo a run in one step.
 */
import { writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { isManagedPath, pluginOperationRunning, readPatchItems, workspaceEntrySpec } from './scan.js'
import { stash } from './trash.js'
import { readJsonSafe, readTextSafe, statSafe } from './paths.js'

/** Largest bookkeeping file the rewriter will touch. */
const MAX_REWRITE_BYTES = 4 * 1024 * 1024

/** Most items one run may change, so a stray "select all" cannot sweep the machine. */
export const MAX_ITEMS = 300

/**
 * Remove the named row overrides from a profile patch file.
 * @param file Absolute patch path.
 * @param rowIds Row ids to drop.
 * @returns Changed flag and the ids actually removed.
 */
function rewritePatch(file, rowIds) {
  const original = readTextSafe(file, MAX_REWRITE_BYTES)
  if (original === '') return { changed: false, removed: [] }
  const { lines, items } = readPatchItems(original)
  const drop = new Set()
  const removed = []
  for (const item of items) {
    if (item.insert || item.id === null || !rowIds.has(item.id)) continue
    removed.push(item.id)
    const end = item.start + item.lines.length - 1
    for (let index = item.start; index <= end; index += 1) drop.add(index)
  }
  if (removed.length === 0) return { changed: false, removed }
  const kept = lines.filter((_, index) => !drop.has(index))
  const stillHasItems = kept.some(line => /^- /.test(line))
  const text = stillHasItems ? kept.join('\n') : '[]\n'
  writeFileSync(file, text.endsWith('\n') ? text : `${text}\n`, 'utf8')
  return { changed: true, removed }
}

/**
 * Drop stale keys from the market's state file.
 * @param file Absolute `state.json`.
 * @param operations Entry and group-member removals.
 * @returns Changed flag and a short description of what was dropped.
 */
function rewriteMarketState(file, operations) {
  const state = readJsonSafe(file)
  if (state === undefined || state === null || typeof state !== 'object') {
    return { changed: false, dropped: [] }
  }
  const dropped = []
  for (const operation of operations) {
    if (operation.kind === 'entry' && operation.field == null) {
      // A root-level key map (the version-exemption file) instead of one named field.
      if (Object.hasOwn(state, operation.key)) {
        delete state[operation.key]
        dropped.push(`root:${operation.key}`)
      }
      continue
    }
    const container = state[operation.field]
    if (operation.kind === 'entry') {
      if (Array.isArray(container)) {
        const index = container.indexOf(operation.key)
        if (index >= 0) {
          container.splice(index, 1)
          dropped.push(`${operation.field}:${operation.key}`)
        }
      } else if (container !== null && typeof container === 'object' && Object.hasOwn(container, operation.key)) {
        delete container[operation.key]
        dropped.push(`${operation.field}:${operation.key}`)
      }
      continue
    }
    const groups = state.groups
    if (groups === null || typeof groups !== 'object' || !Array.isArray(groups[operation.key])) continue
    const filtered = groups[operation.key].filter(member => !operation.members.includes(member))
    if (filtered.length === groups[operation.key].length) continue
    dropped.push(`groups:${operation.key}`)
    if (filtered.length === 0) delete groups[operation.key]
    else groups[operation.key] = filtered
  }
  if (dropped.length === 0) return { changed: false, dropped }
  writeFileSync(file, `${JSON.stringify(state)}\n`, 'utf8')
  return { changed: true, dropped }
}

/**
 * Remove entries from the package manager's per-package sections.
 * @param file Absolute `pnpm-workspace.yaml`.
 * @param removals Map of section name to the entry texts that must go.
 * @returns Changed flag and the `section:spec` keys actually removed.
 */
function rewriteWorkspace(file, removals) {
  const original = readTextSafe(file, MAX_REWRITE_BYTES)
  if (original === '') return { changed: false, removed: [] }
  const kept = []
  const removed = []
  let section = null
  for (const line of original.split(/\r?\n/)) {
    const header = /^([A-Za-z][\w-]*):\s*$/.exec(line)
    if (header !== null) {
      section = header[1]
      kept.push(line)
      continue
    }
    if (/^\S/.test(line)) {
      section = null
      kept.push(line)
      continue
    }
    const wanted = section === null ? undefined : removals.get(section)
    if (wanted !== undefined) {
      const spec = workspaceEntrySpec(section, line)
      if (spec !== null && wanted.has(spec)) {
        removed.push(`${section}:${spec}`)
        continue
      }
    }
    kept.push(line)
  }
  if (removed.length === 0) return { changed: false, removed }
  const text = kept.join('\n')
  writeFileSync(file, text.endsWith('\n') ? text : `${text}\n`, 'utf8')
  return { changed: true, removed }
}

/**
 * Drop bundle names from the profile manifest.
 * @param file Absolute profile `package.json`.
 * @param names Bundle names to remove.
 * @returns Changed flag and the names actually removed.
 */
function rewriteManifest(file, names) {
  const manifest = readJsonSafe(file)
  const bundles = manifest?.dsh?.profile?.bundles
  if (!Array.isArray(bundles)) return { changed: false, removed: [] }
  const removed = bundles.filter(entry => names.has(entry))
  if (removed.length === 0) return { changed: false, removed }
  manifest.dsh.profile.bundles = bundles.filter(entry => !names.has(entry))
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return { changed: true, removed }
}

/**
 * Apply the selected report items.
 * @param options Run inputs.
 * @param options.home Absolute DSH home.
 * @param options.profileDir Absolute profile directory, or null.
 * @param options.items The report the selection came from.
 * @param options.ids Item ids the caller selected.
 * @param options.confirm Must be `true`: the caller restated the intent.
 * @param options.maxItems Most items one run may change.
 * @param options.keep How many trash bundles to retain afterwards.
 * @returns Trash bundle id, per-item results and the files rewritten.
 */
export function applySelection({ home, profileDir, items, ids, confirm, maxItems = MAX_ITEMS, keep }) {
  if (confirm !== true) {
    return { ok: false, error: '清理需要显式确认：请先核对选中的项目，再带上 confirm: true 提交。' }
  }
  const wanted = new Set(Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : [])
  const selected = items.filter(item => wanted.has(item.id))
  if (selected.length === 0) {
    return { ok: false, error: '没有选中任何可清理的项目。' }
  }
  if (selected.length > maxItems) {
    return { ok: false, error: `一次最多清理 ${maxItems} 项：请分批进行，或先按类别核对一遍。` }
  }

  const moving = []
  const patchRows = new Map()
  const stateOperations = []
  const workspaceRemovals = new Map()
  const manifestBundles = new Map()
  const skipped = []
  const results = []

  for (const item of selected) {
    if (item.action === 'trash') {
      if (!isManagedPath(home, profileDir, item.path)) {
        skipped.push({ id: item.id, error: '路径不在 DSH 主目录或 profile 内，已拒绝' })
        continue
      }
      moving.push({ id: item.id, original: item.path, label: item.label, mode: 'move' })
      continue
    }
    if (item.action === 'trash-many') {
      const paths = Array.isArray(item.meta?.paths) ? item.meta.paths : []
      if (paths.length === 0) {
        skipped.push({ id: item.id, error: '没有可移动的目录' })
        continue
      }
      for (const path of paths) {
        if (!isManagedPath(home, profileDir, path)) {
          skipped.push({ id: item.id, error: `${path} 不在受管范围内，已拒绝` })
          continue
        }
        moving.push({ id: item.id, original: path, label: basename(path), mode: 'move' })
      }
      continue
    }
    if (item.action === 'patch-row') {
      const rowId = item.meta?.rowId
      if (typeof rowId !== 'string' || typeof item.path !== 'string') {
        skipped.push({ id: item.id, error: '缺少行信息' })
        continue
      }
      if (!isManagedPath(home, profileDir, item.path)) {
        skipped.push({ id: item.id, error: '补丁文件不在受管范围内，已拒绝' })
        continue
      }
      if (!patchRows.has(item.path)) patchRows.set(item.path, new Set())
      patchRows.get(item.path).add(rowId)
      continue
    }
    if (item.action === 'market-state' || item.action === 'market-state-members') {
      if (typeof item.path !== 'string' || !isManagedPath(home, profileDir, item.path)) {
        skipped.push({ id: item.id, error: '状态文件不在受管范围内，已拒绝' })
        continue
      }
      stateOperations.push({
        id: item.id,
        file: item.path,
        kind: item.action === 'market-state' ? 'entry' : 'members',
        field: item.meta?.field,
        key: item.meta?.key,
        members: Array.isArray(item.meta?.members) ? item.meta.members : [],
      })
      continue
    }
    if (item.action === 'workspace-line') {
      const section = item.meta?.section
      const spec = item.meta?.spec
      if (typeof section !== 'string' || typeof spec !== 'string' || typeof item.path !== 'string') {
        skipped.push({ id: item.id, error: '缺少配置项信息' })
        continue
      }
      if (!isManagedPath(home, profileDir, item.path)) {
        skipped.push({ id: item.id, error: '配置文件不在受管范围内，已拒绝' })
        continue
      }
      if (!workspaceRemovals.has(item.path)) workspaceRemovals.set(item.path, new Map())
      const bySection = workspaceRemovals.get(item.path)
      if (!bySection.has(section)) bySection.set(section, new Set())
      bySection.get(section).add(spec)
      continue
    }
    if (item.action === 'manifest-bundle') {
      const name = item.meta?.name
      if (typeof name !== 'string' || typeof item.path !== 'string') {
        skipped.push({ id: item.id, error: '缺少 bundle 名称' })
        continue
      }
      if (!isManagedPath(home, profileDir, item.path)) {
        skipped.push({ id: item.id, error: '清单文件不在受管范围内，已拒绝' })
        continue
      }
      if (!manifestBundles.has(item.path)) manifestBundles.set(item.path, new Set())
      manifestBundles.get(item.path).add(name)
      continue
    }
    skipped.push({ id: item.id, error: '这一项需要手工处理（插件不会替你改这一处）' })
  }

  // Every file about to be rewritten keeps its previous bytes inside the bundle.
  const rewrites = new Map()
  for (const file of patchRows.keys()) rewrites.set(file, 'patch')
  for (const file of workspaceRemovals.keys()) rewrites.set(file, 'workspace')
  for (const file of manifestBundles.keys()) rewrites.set(file, 'manifest')
  for (const operation of stateOperations) {
    if (!rewrites.has(operation.file)) rewrites.set(operation.file, 'state')
  }

  const entries = [
    ...moving.map(item => ({ original: item.original, label: item.label, mode: 'move' })),
    ...[...rewrites.keys()]
      .filter(file => statSafe(file) !== undefined)
      .map(file => ({ original: file, label: `backup-${basename(file)}`, mode: 'copy' })),
  ]

  if (entries.length === 0) {
    return {
      ok: false,
      error: '选中的项目没有产生任何改动。',
      results: [...skipped.map(item => ({ id: item.id, status: 'skipped', detail: item.error }))],
    }
  }

  const bundleReason = `清理 ${selected.length} 项：${selected.slice(0, 4).map(item => item.label).join('、')}${selected.length > 4 ? ' 等' : ''}`
  const bundle = stash(home, { entries, reason: bundleReason, ...keep === undefined ? {} : { keep } })
  const failedByPath = new Map(bundle.failed.map(item => [item.original, item.error]))

  const rewritten = []
  for (const [file, kind] of rewrites) {
    if (kind === 'patch') {
      const result = rewritePatch(file, patchRows.get(file))
      rewritten.push({ file, kind, changed: result.changed, removed: result.removed })
      for (const id of result.removed) {
        const item = selected.find(candidate => candidate.meta?.rowId === id && candidate.path === file)
        if (item !== undefined) results.push({ id: item.id, status: 'cleaned', detail: `已从补丁中删除 ${id}` })
      }
      for (const item of selected) {
        if (item.path !== file || item.action !== 'patch-row') continue
        if (!results.some(result => result.id === item.id)) {
          results.push({ id: item.id, status: 'skipped', detail: '已不存在于补丁文件' })
        }
      }
      continue
    }
    if (kind === 'workspace') {
      const result = rewriteWorkspace(file, workspaceRemovals.get(file))
      rewritten.push({ file, kind, changed: result.changed, removed: result.removed })
      for (const item of selected) {
        if (item.path !== file || item.action !== 'workspace-line') continue
        const key = `${item.meta?.section}:${item.meta?.spec}`
        const hit = result.removed.includes(key)
        results.push({
          id: item.id,
          status: hit ? 'cleaned' : 'skipped',
          detail: hit ? `已从 pnpm-workspace.yaml 删除 ${key}` : '这一行已经不在文件里',
        })
      }
      continue
    }
    if (kind === 'manifest') {
      const result = rewriteManifest(file, manifestBundles.get(file))
      rewritten.push({ file, kind, changed: result.changed, removed: result.removed })
      for (const item of selected) {
        if (item.path !== file || item.action !== 'manifest-bundle') continue
        const hit = result.removed.includes(item.meta?.name)
        results.push({
          id: item.id,
          status: hit ? 'cleaned' : 'skipped',
          detail: hit ? `已从 dsh.profile.bundles 删除 ${item.meta?.name}` : '这一项已经不在清单里',
        })
      }
      continue
    }
    const result = rewriteMarketState(file, stateOperations.filter(operation => operation.file === file))
    rewritten.push({ file, kind, changed: result.changed, removed: result.dropped })
    for (const operation of stateOperations.filter(candidate => candidate.file === file)) {
      const hit = result.dropped.some(entry => entry.endsWith(`:${operation.key}`))
      if (hit) results.push({ id: operation.id, status: 'cleaned', detail: `已从市场状态删除 ${operation.key}` })
    }
  }

  const movedOk = []
  for (const item of moving) {
    const error = failedByPath.get(item.original)
    if (error === undefined) {
      movedOk.push(item.original)
      if (!results.some(result => result.id === item.id)) {
        results.push({ id: item.id, status: 'cleaned', detail: `已移入回收站：${item.original}` })
      }
    } else {
      results.push({ id: item.id, status: 'failed', detail: error })
    }
  }

  for (const item of skipped) results.push({ id: item.id, status: 'skipped', detail: item.error })

  const failedCount = results.filter(result => result.status === 'failed').length
  return {
    ok: failedCount === 0 && results.some(result => result.status === 'cleaned'),
    trashId: bundle.id,
    bytes: bundle.bytes,
    stored: bundle.stored,
    pruned: Array.isArray(bundle.pruned) ? bundle.pruned.length : 0,
    moved: movedOk.length,
    rewritten,
    results,
    failed: results.filter(result => result.status === 'failed'),
    error: failedCount > 0 ? `${failedCount} 项未能移动（可能被占用的文件），其余已完成。` : undefined,
  }
}