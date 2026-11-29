/**
 * Path resolution and bounded filesystem helpers for the residue scanner.
 *
 * Everything here is dependency-free on purpose: an installed host plugin resolves
 * imports from the profile's own `node_modules`, where none of the DSH packages are
 * available, so only `node:` builtins may be used.
 */
import {
  closeSync, existsSync, lstatSync, openSync, readdirSync, readFileSync, readSync, statSync,
} from 'node:fs'
import { mkdirSync, renameSync, rmSync, symlinkSync, cpSync } from 'node:fs'
import { readlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'

/** Top-level entries of DSH_HOME that belong to the harness, never to one plugin. */
export const PROTECTED_HOME_ENTRIES = new Set([
  'profiles',
  'sessions',
  'attachments',
  'storages',
  'cache',
  'backups',
  'apps',
  'tools',
  'logs',
  'integrations',
  'im',
  '.agent-presets',
  'plugin-residue',
  // The desktop shell's own runtime payload and its migration marker: not a plugin.
  'dsh-runtimes',
  '.ds-harness-remote-migration',
  'settings.yaml',
  'settings.yaml.imported',
  'settings.yaml.imported.kept',
  '.credentials.yaml',
  '.env',
  'prompt-inject.md',
  '.anonymous-user-id',
  'cordis.patch.yml',
])

/** Names that never describe a plugin-owned data directory. */
export const PROTECTED_HOME_PREFIXES = ['.', 'node_modules']

/**
 * Whether `value` looks like a path that stays inside `root`.
 *
 * Windows compares paths case-insensitively, so `C:\Users\…` and `c:\users\…` are
 * the same directory and must not be refused as "outside".
 * @param root Absolute parent directory.
 * @param child Absolute candidate.
 * @returns true when `child` is `root` itself or lies below it.
 */
export function isInside(root, child) {
  const fold = (value) => {
    const resolved = resolve(value)
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }
  const a = fold(root)
  const b = fold(child)
  return b === a || b.startsWith(a.endsWith(sep) ? a : a + sep)
}

/**
 * The harness home directory, preferring the environment the running profile exports.
 * @returns Absolute DSH home path.
 */
export function resolveHome() {
  const fromEnv = process.env.DSH_HOME
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return resolve(fromEnv)
  return resolve(join(homedir(), '.dsh'))
}

/**
 * The active profile directory.
 * @param home Absolute DSH home path.
 * @returns Absolute profile directory, or null when none can be identified.
 */
export function resolveProfileDir(home) {
  const fromEnv = process.env.DSH_PROFILE_DIR
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '' && existsSync(fromEnv)) return resolve(fromEnv)
  const name = typeof process.env.DSH_PROFILE === 'string' && process.env.DSH_PROFILE.trim() !== ''
    ? process.env.DSH_PROFILE.trim()
    : 'desktop'
  const named = join(home, 'profiles', name)
  if (existsSync(join(named, 'package.json'))) return resolve(named)
  const root = join(home, 'profiles')
  for (const entry of safeReadDir(root)) {
    if (entry.isDirectory() && existsSync(join(root, entry.name, 'package.json'))) return resolve(join(root, entry.name))
  }
  return null
}

/**
 * Fold a package or directory name into one comparable token.
 *
 * `dsh-fish-soul`, `@scope/dsh-fish-soul` and the data directory `fish-soul` all
 * answer `fishsoul`, which is what lets an orphan directory be attributed to the
 * package that once owned it.
 * @param name Package name or directory name.
 * @returns Comparable token, or '' for unusable input.
 */
export function nameToken(name) {
  if (typeof name !== 'string') return ''
  let value = name.trim().toLowerCase()
  if (value === '') return ''
  const slash = value.lastIndexOf('/')
  if (value.startsWith('@') && slash !== -1) value = value.slice(slash + 1)
  value = value.replace(/^dsh-/, '')
  return value.replace(/[-_.\s]/g, '')
}

/** The package a `node_modules/<entry>` name belongs to (`@scope/name` keeps its scope). */
export function packageOfEntry(dirName) {
  return dirName.startsWith('@') ? dirName : dirName
}

/**
 * One directory listing that never throws.
 * @param dir Absolute directory.
 * @returns Dirent list, or [] when unreadable.
 */
export function safeReadDir(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

/**
 * `lstat` that never throws.
 * @param path Absolute path.
 * @returns Stats, or undefined.
 */
export function statSafe(path) {
  try {
    return lstatSync(path)
  } catch {
    return undefined
  }
}

/**
 * Read a UTF-8 text file, bounded.
 * @param path Absolute path.
 * @param maxBytes Largest prefix to read; defaults to 4 MiB.
 * @returns Text, or '' when unreadable.
 */
export function readTextSafe(path, maxBytes = 4 * 1024 * 1024) {
  try {
    const size = statSync(path).size
    if (size <= maxBytes) return readFileSync(path, 'utf8')
    const fd = openSync(path, 'r')
    try {
      const buffer = Buffer.alloc(maxBytes)
      const read = readSync(fd, buffer, 0, maxBytes, 0)
      return buffer.subarray(0, read).toString('utf8')
    } finally {
      closeSync(fd)
    }
  } catch {
    return ''
  }
}

/**
 * Parse a JSON file that never throws.
 * @param path Absolute path.
 * @returns Parsed value, or undefined.
 */
export function readJsonSafe(path) {
  const text = readTextSafe(path)
  if (text === '') return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/**
 * Measure a directory tree with hard caps, so a huge leftover cannot stall the scan.
 * @param root Absolute directory.
 * @param limits Optional caps: entries (default 20000) and depth (default 12).
 * @returns Byte total, file count and whether the walk hit a cap.
 */
export function measureTree(root, limits = {}) {
  const maxEntries = limits.entries ?? 20000
  const maxDepth = limits.depth ?? 12
  let bytes = 0
  let files = 0
  let seen = 0
  let truncated = false
  const queue = [{ dir: root, depth: 0 }]
  while (queue.length > 0) {
    const { dir, depth } = queue.pop()
    for (const entry of safeReadDir(dir)) {
      seen += 1
      if (seen > maxEntries) {
        truncated = true
        break
      }
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (depth < maxDepth) queue.push({ dir: full, depth: depth + 1 })
        else truncated = true
        continue
      }
      const info = statSafe(full)
      if (info === undefined) continue
      files += 1
      bytes += info.size
    }
    if (truncated && seen > maxEntries) break
  }
  return { bytes, files, truncated }
}

/**
 * Move a file or directory (including a junction) without following links.
 * @param source Absolute path to move.
 * @param destination Absolute destination path; parents are created.
 * @returns 'renamed' or 'copied'.
 */
export function movePath(source, destination) {
  mkdirSync(dirname(destination), { recursive: true })
  try {
    renameSync(source, destination)
    return 'renamed'
  } catch {
    const info = statSafe(source)
    if (info === undefined) throw new Error(`路径不存在：${source}`)
    if (info.isSymbolicLink()) {
      const target = readlinkSync(source)
      // A junction only works for a directory target; a file link needs 'file'.
      let kind = 'file'
      try {
        if (statSync(source).isDirectory()) kind = 'junction'
      } catch {
        /* a broken link is restored as a file link */
      }
      symlinkSync(target, destination, kind)
      rmSync(source, { force: true })
      return 'copied'
    }
    cpSync(source, destination, { recursive: true, force: true, dereference: false })
    rmSync(source, { recursive: true, force: true })
    return 'copied'
  }
}

/**
 * Remove a path the cleaner owns (trash entries, its own bookkeeping).
 * @param path Absolute path.
 */
export function removePath(path) {
  try {
    rmSync(path, { recursive: true, force: true })
  } catch {
    /* a file the platform still holds open is reported by the caller's own check */
  }
}

/**
 * Render bytes for humans.
 * @param bytes Byte count.
 * @returns Display string such as `12.4 MB`.
 */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
}