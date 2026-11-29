/**
 * The cleaner's own storage: every deletion lands here first.
 *
 * One trash bundle per clean run holds the moved paths (and copies of files that
 * were rewritten) together with a manifest that can put each of them back, so an
 * accidental delete stays recoverable without a backup system. Bundles live under
 * `DSH_HOME/plugin-residue/trash/<id>`.
 */
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { movePath, readJsonSafe, removePath, safeReadDir, statSafe } from './paths.js'

/** Absolute trash root for one home directory. */
export function trashRoot(home) {
  return join(home, 'plugin-residue', 'trash')
}

/**
 * A sortable, filesystem-safe bundle id.
 * @returns Identifier such as `20261129T173355-4f2a`.
 */
function bundleId() {
  const now = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '')
  return `${now}-${Math.random().toString(16).slice(2, 6)}`
}

/** How many bundles the trash keeps before the oldest are dropped. */
export const KEEP_BUNDLES = 20

/**
 * Message text for an unknown error.
 * @param error Caught value.
 * @returns Display string.
 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Size of one path without following a link.
 * @param path Absolute path.
 * @returns Byte count, or 0 for a directory.
 */
function sizeOf(path) {
  const info = statSafe(path)
  if (info === undefined || info.isDirectory()) return 0
  return info.size
}

/**
 * Store a set of paths into one new trash bundle.
 *
 * `mode: 'move'` removes the path from its place (a deletion). `mode: 'copy'` keeps
 * the original in place and records the previous bytes (a rewrite backup).
 * @param home Absolute DSH home.
 * @param options Bundle contents.
 * @param options.entries `{ original, label, mode }` in the order they are stored.
 * @param options.reason Why the run happened, kept in the manifest.
 * @param options.keep How many bundles to retain afterwards.
 * @returns Bundle id, stored count, failures, total bytes and pruned bundles.
 */
export function stash(home, { entries, reason, keep = KEEP_BUNDLES }) {
  const id = bundleId()
  const dir = join(trashRoot(home), id)
  mkdirSync(join(dir, 'payload'), { recursive: true })
  const stored = []
  const failed = []
  let bytes = 0
  for (const [index, entry] of entries.entries()) {
    const name = `${String(index).padStart(3, '0')}-${(entry.label ?? 'item').replace(/[^\w.-]+/g, '_').slice(0, 60)}`
    const destination = join(dir, 'payload', name)
    try {
      const size = sizeOf(entry.original)
      if (entry.mode === 'copy') {
        copyFileSync(entry.original, destination)
      } else {
        movePath(entry.original, destination)
      }
      bytes += size
      stored.push({
        original: entry.original,
        stored: destination,
        label: entry.label ?? null,
        mode: entry.mode === 'copy' ? 'copy' : 'move',
      })
    } catch (error) {
      failed.push({ original: entry.original, error: messageOf(error) })
    }
  }
  const manifest = {
    id,
    createdAt: new Date().toISOString(),
    reason,
    bytes,
    entries: stored,
    failed,
  }
  writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  // The trash is a safety net, not an archive: keep the newest runs only.
  const pruned = pruneTrash(home, keep)
  return { id, dir, bytes, stored: stored.length, failed, manifest, pruned }
}

/**
 * Every trash bundle still on disk, newest first.
 * @param home Absolute DSH home.
 * @returns Bundle summaries.
 */
export function listTrash(home) {
  const root = trashRoot(home)
  const bundles = []
  for (const entry of safeReadDir(root)) {
    if (!entry.isDirectory()) continue
    const manifest = readJsonSafe(join(root, entry.name, 'manifest.json'))
    if (manifest === undefined) continue
    bundles.push({
      id: typeof manifest.id === 'string' ? manifest.id : entry.name,
      createdAt: typeof manifest.createdAt === 'string' ? manifest.createdAt : '',
      reason: typeof manifest.reason === 'string' ? manifest.reason : '',
      entries: Array.isArray(manifest.entries) ? manifest.entries.length : 0,
      bytes: Number(manifest.bytes) || 0,
      restoredAt: typeof manifest.restoredAt === 'string' ? manifest.restoredAt : null,
    })
  }
  return bundles.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/**
 * Put one bundle's entries back where they came from.
 *
 * A moved path returns by move; a rewritten file's recorded bytes are copied back
 * over the current file, which undoes the rewrite.
 * @param home Absolute DSH home.
 * @param id Bundle id.
 * @returns Restored paths and failures.
 */
export function restore(home, id) {
  const dir = join(trashRoot(home), id)
  const manifestFile = join(dir, 'manifest.json')
  const manifest = readJsonSafe(manifestFile)
  if (manifest === undefined || !Array.isArray(manifest.entries)) {
    return { ok: false, error: '找不到这次清理的记录', restored: [], failed: [] }
  }
  const restored = []
  const failed = []
  for (const entry of manifest.entries) {
    if (typeof entry?.original !== 'string' || typeof entry?.stored !== 'string') continue
    try {
      if (statSafe(entry.stored) === undefined) throw new Error('备份已不在')
      if (entry.mode === 'copy') copyFileSync(entry.stored, entry.original)
      else movePath(entry.stored, entry.original)
      restored.push(entry.original)
    } catch (error) {
      failed.push({ original: entry.original, error: messageOf(error) })
    }
  }
  const remaining = manifest.entries.filter(entry => failed.some(item => item.original === entry.original))
  writeFileSync(manifestFile, `${JSON.stringify({
    ...manifest,
    restoredAt: new Date().toISOString(),
    entries: remaining,
  }, null, 2)}\n`, 'utf8')
  return { ok: true, restored, failed }
}

/**
 * Drop the oldest bundles once the trash holds more than `keep`.
 * @param home Absolute DSH home.
 * @param keep How many of the newest bundles to retain.
 * @returns Bundle ids that were deleted.
 */
export function pruneTrash(home, keep = KEEP_BUNDLES) {
  const removed = []
  for (const bundle of listTrash(home).slice(Math.max(keep, 1))) {
    const dir = join(trashRoot(home), bundle.id)
    removePath(dir)
    if (statSafe(dir) === undefined) removed.push(bundle.id)
  }
  return removed
}

/**
 * Delete bundles permanently.
 * @param home Absolute DSH home.
 * @param ids Bundle ids, or `null` for every bundle.
 * @returns Number of bundles removed.
 */
export function emptyTrash(home, ids) {
  const root = trashRoot(home)
  const targets = ids === null
    ? safeReadDir(root).filter(entry => entry.isDirectory()).map(entry => entry.name)
    : ids
  let removed = 0
  for (const id of targets) {
    if (typeof id !== 'string' || id === '' || id.includes('..')) continue
    removePath(join(root, id))
    if (statSafe(join(root, id)) === undefined) removed += 1
  }
  return removed
}