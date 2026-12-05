/**
 * Render the browser half with a tiny fake React.
 *
 * There is no DOM here and no jsdom: the point is to execute the component's real
 * render path against a canned scan payload, which is where undefined helpers and
 * null-unsafe property reads would otherwise only show up in a live page.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
const check = (name, condition, detail = '') => {
  if (!condition) failures.push(`${name}${detail === '' ? '' : ` (${detail})`}`)
  else console.log(`  ok   ${name}`)
}

/* ---- the smallest React that can run hooks ---- */
function makeReact() {
  const cells = []
  const effects = []
  let cursor = 0
  const React = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      return { type, props: props === null || props === undefined ? {} : props, children: children.flat(Infinity) }
    },
    useState(initial) {
      const index = cursor++
      if (!(index in cells)) cells[index] = typeof initial === 'function' ? initial() : initial
      const set = (next) => {
        const value = typeof next === 'function' ? next(cells[index]) : next
        cells[index] = value
      }
      return [cells[index], set]
    },
    useCallback(fn) {
      cursor += 1
      return fn
    },
    useMemo(fn) {
      cursor += 1
      return fn()
    },
    useEffect(fn) {
      cursor += 1
      effects.push(fn)
    },
  }
  return {
    React,
    beginPass() {
      cursor = 0
      effects.length = 0
    },
    runEffects() {
      for (const effect of effects.splice(0)) {
        const cleanup = effect()
        if (typeof cleanup === 'function') cleanup()
      }
    },
  }
}

/** All text nodes of a rendered tree, expanding function components. */
function textOf(node, out = []) {
  if (node === null || node === undefined || node === false || node === true) return out
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (Array.isArray(node)) {
    for (const child of node) textOf(child, out)
    return out
  }
  if (typeof node === 'object') {
    const { type, props, children } = node
    // Fragment: descend. Function component (Row, Stat, Icon): render it.
    if (type === runtime.React.Fragment) {
      textOf(children, out)
      return out
    }
    if (typeof type === 'function') {
      textOf(type({ ...props, children }), out)
      return out
    }
    textOf(children, out)
  }
  return out
}

const scanPayload = {
  ok: true,
  report: {
    generatedAt: '2026-01-01T00:00:00.000Z',
    home: 'C:\\home',
    profile: 'C:\\home\\profiles\\desktop',
    installed: ['live'],
    bundleCount: 1,
    notes: ['一条说明'],
    warnings: [],
    summary: { count: 1, bytes: 2048, displayBytes: '2.0 KB', autoSafeCount: 1, autoSafeBytes: 2048, unknownCount: 0 },
    items: [{
      id: 'home-dir:fish-soul',
      category: 'home-dir',
      group: '数据目录',
      label: 'fish-soul',
      path: 'C:\\home\\fish-soul',
      target: 'C:\\home\\fish-soul',
      owner: 'dsh-fish-soul',
      evidence: '市场的安装记录记录过 dsh-fish-soul，当前未安装',
      bytes: 2048,
      files: 2,
      risk: 'low',
      autoSafe: true,
      action: 'trash',
      note: '',
    }],
  },
  trash: [{ id: '20260101T000000-aaaa', createdAt: '2026-01-01T00:00:00.000Z', reason: '清理 1 项', entries: 1, bytes: 100, restoredAt: null }],
}

globalThis.window = { __ModuleLoader__: { load: (spec) => { globalThis.__loaded = spec } } }
globalThis.fetch = async () => ({ status: 200, ok: true, json: async () => scanPayload })
new Function(readFileSync(join(root, 'client.js'), 'utf8'))()

const loaded = globalThis.__loaded
check('client registers itself with the module loader', loaded !== undefined && loaded.id === 'dsh-plugin-residue', String(loaded?.id))

const runtime = makeReact()
const plugin = loaded.factory((id) => {
  if (id === 'react') return runtime.React
  throw new Error(`unexpected require(${id})`)
})
check('factory returns a slot plugin', Array.isArray(plugin.inject) && typeof plugin.apply === 'function')

const registrations = []
const ctx = {
  slots: {
    inject: (_key, factory) => factory(),
    register: (options, Component) => { registrations.push({ options, Component }) },
  },
}
plugin.apply(ctx)
check('registers three seats', registrations.length === 3, String(registrations.length))

const section = registrations.find(entry => entry.options.name === 'settings.section')
const tab = registrations.find(entry => entry.options.name === 'settings.plugins.tab')
const icon = registrations.find(entry => entry.options.name === 'settings.section.icon')
check('settings section registered', section !== undefined)
check('plugins tab registered', tab !== undefined)
check('settings icon registered', icon !== undefined)
check('section label is localized text', typeof section.options.label === 'function' && section.options.label() === '插件残留')

/**
 * Render a seat, let its effects' promises settle, then render the updated state.
 * @param entry Captured `{ options, Component }`.
 * @param props Optional props.
 * @returns All text nodes of the settled tree.
 */
async function renderSeat(entry, props) {
  let tree
  for (let pass = 0; pass < 3; pass++) {
    runtime.beginPass()
    try {
      tree = entry.Component(props)
    } catch (error) {
      failures.push(`render threw: ${error.message}`)
      return []
    }
    runtime.runEffects()
    // `load()` awaits fetch; one macrotask is enough for the stub to resolve.
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  return textOf(tree)
}

const tabText = (await renderSeat(tab)).join(' ')
check('tab renders the title', tabText.includes('插件残留'), tabText.slice(0, 120))
check('tab renders the summary', tabText.includes('2.0 KB'), tabText.slice(0, 200))
check('tab renders the item label', tabText.includes('fish-soul'))
check('tab renders the evidence', tabText.includes('当前未安装'))
check('tab renders the toolbar', tabText.includes('只看可安全清理') && tabText.includes('全选安全项'))
check('tab renders the trash list', tabText.includes('回收站') && tabText.includes('恢复'))
check('tab renders the scan notes', tabText.includes('一条说明'))
check('tab renders the group hint', tabText.includes('插件自己在 DSH 主目录里建的文件'))

const sectionText = (await renderSeat(section)).join(' ')
check('section drops the duplicate heading', !sectionText.includes('插件残留'), sectionText.slice(0, 120))
check('section still renders the body', sectionText.includes('fish-soul'))

const iconTree = (() => {
  try {
    return icon.Component({ size: 16, active: false })
  } catch (error) {
    failures.push(`icon threw: ${error.message}`)
    return null
  }
})()
check('icon renders an svg', iconTree !== null && iconTree.type === 'svg')

console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(' | ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
