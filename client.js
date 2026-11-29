window.__ModuleLoader__.load({
  id: 'dsh-plugin-residue',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Routes the Host half serves on this same origin. */
    const API = '/dsh-residue/api'

    /** Theme tokens only: a renamed token degrades looks, never rendering. */
    const TOKEN = {
      text: 'var(--dsw-alias-label-primary)',
      muted: 'var(--dsw-alias-label-secondary)',
      border: 'var(--dsw-alias-border-l1)',
      borderStrong: 'var(--dsw-alias-border-l2)',
      surface: 'var(--dsw-alias-bg-layer-1)',
      surfaceAlt: 'var(--dsw-alias-bg-layer-2)',
      base: 'var(--dsw-alias-bg-base)',
      accent: 'var(--dsw-alias-brand-primary)',
      danger: 'var(--dsw-alias-state-error-primary)',
      warn: 'var(--dsw-alias-state-warn-primary)',
      success: 'var(--dsw-alias-state-success-primary)',
    }

    /** What each group of findings means, in the user's words. */
    const GROUP_HINT = {
      数据目录: '插件自己在 DSH 主目录里建的文件',
      预设: '插件带进来的 agent 预设',
      补丁行: 'profile 补丁里指向已不存在的插件行',
      启动配置: 'dsh.profile.bundles 声明了、但装不出来的包',
      市场记录: '市场自己的状态文件里还记着的旧包',
      权限与豁免: 'pnpm-workspace.yaml 里给旧包开的口子',
      依赖目录: 'node_modules 里没人认领的残留',
      安装日志: '每次安装写下的日志，管理器从不清理',
      缓存: '可以重新下载的缓存',
      迁移残留: '迁移、备份、向导留下的文件',
    }

    const styles = {
      root: {
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        color: TOKEN.text,
        fontSize: '13px',
        lineHeight: 1.55,
        padding: '2px 2px 28px',
        maxWidth: '880px',
      },
      header: { display: 'flex', flexDirection: 'column', gap: '6px' },
      titleRow: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '12px' },
      title: { fontSize: '15px', fontWeight: 600, margin: 0 },
      subtitle: { color: TOKEN.muted, fontSize: '12px', margin: 0 },
      stats: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px' },
      stat: {
        border: `1px solid ${TOKEN.border}`,
        borderRadius: '10px',
        background: TOKEN.surface,
        padding: '9px 11px',
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
        minWidth: 0,
      },
      statValue: { fontSize: '18px', fontWeight: 600, fontVariantNumeric: 'tabular-nums' },
      statLabel: { fontSize: '11px', color: TOKEN.muted },
      toolbar: {
        position: 'sticky',
        top: 0,
        zIndex: 2,
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        padding: '10px 0',
        background: TOKEN.base,
        borderBottom: `1px solid ${TOKEN.border}`,
      },
      toolbarRow: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' },
      search: {
        flex: '1 1 200px',
        minWidth: '160px',
        border: `1px solid ${TOKEN.border}`,
        borderRadius: '7px',
        background: TOKEN.surface,
        color: TOKEN.text,
        padding: '5px 9px',
        fontSize: '12px',
      },
      button: {
        appearance: 'none',
        border: `1px solid ${TOKEN.border}`,
        background: TOKEN.surface,
        color: TOKEN.text,
        borderRadius: '7px',
        padding: '5px 10px',
        fontSize: '12px',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      },
      primary: {
        appearance: 'none',
        border: '1px solid transparent',
        background: TOKEN.accent,
        color: '#fff',
        borderRadius: '7px',
        padding: '5px 12px',
        fontSize: '12px',
        fontWeight: 600,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      },
      danger: {
        appearance: 'none',
        border: '1px solid transparent',
        background: TOKEN.danger,
        color: '#fff',
        borderRadius: '7px',
        padding: '5px 12px',
        fontSize: '12px',
        fontWeight: 600,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      },
      chip: {
        appearance: 'none',
        border: `1px solid ${TOKEN.border}`,
        background: 'transparent',
        color: TOKEN.muted,
        borderRadius: '999px',
        padding: '2px 9px',
        fontSize: '11px',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      },
      chipActive: {
        borderColor: TOKEN.accent,
        color: TOKEN.accent,
        fontWeight: 600,
      },
      disabled: { opacity: 0.45, cursor: 'not-allowed' },
      group: { display: 'flex', flexDirection: 'column', gap: '6px' },
      groupHead: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '10px' },
      groupTitle: { fontSize: '12px', fontWeight: 600 },
      groupMeta: { fontSize: '11px', color: TOKEN.muted, whiteSpace: 'nowrap' },
      groupHint: { fontSize: '11px', color: TOKEN.muted, fontWeight: 400, marginLeft: '6px' },
      row: {
        display: 'grid',
        gridTemplateColumns: 'auto 1fr auto',
        gap: '10px',
        alignItems: 'start',
        border: `1px solid ${TOKEN.border}`,
        borderRadius: '9px',
        background: TOKEN.surface,
        padding: '8px 10px',
      },
      rowMain: { display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0 },
      rowTop: { display: 'flex', gap: '7px', alignItems: 'baseline', flexWrap: 'wrap', minWidth: 0 },
      label: {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: '12px',
        wordBreak: 'break-all',
        background: 'transparent',
        border: 'none',
        color: 'inherit',
        padding: 0,
        cursor: 'pointer',
        textAlign: 'left',
      },
      badge: {
        border: `1px solid ${TOKEN.border}`,
        background: TOKEN.surfaceAlt,
        borderRadius: '999px',
        padding: '0 7px',
        fontSize: '11px',
        color: TOKEN.muted,
        whiteSpace: 'nowrap',
      },
      evidence: { color: TOKEN.muted, fontSize: '11px', wordBreak: 'break-word' },
      mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
      detail: { color: TOKEN.muted, fontSize: '11px', wordBreak: 'break-all', paddingTop: '2px' },
      size: {
        color: TOKEN.muted,
        fontSize: '11px',
        whiteSpace: 'nowrap',
        fontVariantNumeric: 'tabular-nums',
        paddingTop: '2px',
      },
      dot: { display: 'inline-block', width: '6px', height: '6px', borderRadius: '50%', marginRight: '5px' },
      checkbox: { marginTop: '3px', width: '14px', height: '14px', accentColor: TOKEN.accent },
      notice: {
        border: `1px solid ${TOKEN.border}`,
        borderRadius: '9px',
        background: TOKEN.surfaceAlt,
        padding: '8px 10px',
        fontSize: '12px',
        display: 'flex',
        gap: '10px',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
      },
      error: {
        border: `1px solid ${TOKEN.danger}`,
        borderRadius: '9px',
        padding: '8px 10px',
        fontSize: '12px',
        color: TOKEN.danger,
        display: 'flex',
        gap: '10px',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
      },
      empty: {
        border: `1px dashed ${TOKEN.border}`,
        borderRadius: '10px',
        padding: '22px 18px',
        textAlign: 'center',
        color: TOKEN.muted,
        fontSize: '12px',
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
      },
      trashRow: {
        display: 'flex',
        gap: '10px',
        alignItems: 'center',
        justifyContent: 'space-between',
        border: `1px solid ${TOKEN.border}`,
        borderRadius: '9px',
        background: TOKEN.surface,
        padding: '7px 10px',
        flexWrap: 'wrap',
      },
    }

    /**
     * One fetch against the Host half.
     * @param path Route path under the plugin prefix.
     * @param options Fetch options.
     * @returns Parsed body.
     */
    async function request(path, options) {
      const response = await fetch(API + path, {
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
        ...options,
      })
      const body = await response.json().catch(() => null)
      if (response.status === 404) {
        throw new Error('Host 半没有响应（404）：插件刚换过代码时常见，重启一次 DSH 后再打开这一页。')
      }
      if (body === null) throw new Error(`HTTP ${response.status}`)
      return body
    }

    /**
     * Byte count for display.
     * @param bytes Number.
     * @returns Display string.
     */
    function formatBytes(bytes) {
      const value = Number(bytes) || 0
      if (value < 1024) return `${value} B`
      const units = ['KB', 'MB', 'GB', 'TB']
      let size = value / 1024
      let unit = 0
      while (size >= 1024 && unit < units.length - 1) {
        size /= 1024
        unit += 1
      }
      return `${size >= 100 ? Math.round(size) : size.toFixed(1)} ${units[unit]}`
    }

    /**
     * Colour for one risk level.
     * @param risk low | medium | high.
     * @returns CSS colour.
     */
    function riskColor(risk) {
      if (risk === 'low') return TOKEN.success
      if (risk === 'medium') return TOKEN.warn
      return TOKEN.danger
    }

    /**
     * Human wording for one risk level.
     * @param item Report item.
     * @returns Short label.
     */
    function riskLabel(item) {
      if (item.action === 'manual') return '需手工处理'
      if (item.risk === 'low') return '低风险'
      if (item.risk === 'medium') return '需确认'
      return '归属未知'
    }

    /**
     * One statistic tile.
     * @param props Label, value and hint.
     * @returns React element.
     */
    function Stat({ label, value, hint }) {
      return h('div', { style: styles.stat, title: hint ?? '' },
        h('span', { style: styles.statValue }, value),
        h('span', { style: styles.statLabel }, label),
      )
    }

    /**
     * One selectable residue row.
     * @param props Row props.
     * @returns React element.
     */
    function Row({ item, checked, open, onToggle, onOpen }) {
      const manual = item.action === 'manual'
      return h('div', { style: styles.row },
        h('input', {
          type: 'checkbox',
          style: styles.checkbox,
          checked,
          disabled: manual,
          'aria-label': `选择 ${item.label}`,
          onChange: () => onToggle(item.id),
        }),
        h('div', { style: styles.rowMain },
          h('div', { style: styles.rowTop },
            h('button', {
              type: 'button',
              style: styles.label,
              onClick: () => onOpen(item.id),
              title: item.target ?? item.label,
              'aria-expanded': open,
            }, item.label),
            item.owner === null ? null : h('span', { style: styles.badge }, item.owner),
            manual ? h('span', { style: { ...styles.badge, color: TOKEN.warn } }, '需手工处理') : null,
          ),
          h('div', { style: styles.evidence }, item.evidence),
          open
            ? h('div', { style: styles.detail },
              h('div', null, item.target ?? ''),
              item.note ? h('div', null, item.note) : null,
            )
            : null,
        ),
        h('span', { style: styles.size },
          h('span', {
            style: { ...styles.dot, background: riskColor(item.risk) },
            title: riskLabel(item),
          }),
          item.bytes > 0 ? formatBytes(item.bytes) : riskLabel(item),
        ),
      )
    }

    /**
     * The residue page: own settings section and Plugins tab share this component.
     * @param props `hideTitle` drops the heading where the shell already shows it.
     * @returns React element.
     */
    function Panel(props) {
      const hideTitle = props?.hideTitle === true
      const [report, setReport] = React.useState(null)
      const [trash, setTrash] = React.useState([])
      const [selected, setSelected] = React.useState(() => new Set())
      const [open, setOpen] = React.useState(() => new Set())
      const [busy, setBusy] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [notice, setNotice] = React.useState(null)
      const [confirming, setConfirming] = React.useState(false)
      const [emptying, setEmptying] = React.useState(false)
      const [hostBusy, setHostBusy] = React.useState(false)
      const [query, setQuery] = React.useState('')
      const [groupFilter, setGroupFilter] = React.useState('')
      const [groupMode, setGroupMode] = React.useState('category')
      const [safeOnly, setSafeOnly] = React.useState(false)

      const load = React.useCallback(async () => {
        setBusy('scan')
        setError(null)
        try {
          const body = await request('/scan')
          if (body.ok !== true) throw new Error(body.error ?? '扫描失败')
          setReport(body.report)
          setTrash(Array.isArray(body.trash) ? body.trash : [])
          setSelected(new Set())
          setOpen(new Set())
          setConfirming(false)
          setEmptying(false)
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : String(caught))
        } finally {
          setBusy(null)
        }
      }, [])

      React.useEffect(() => { void load() }, [load])

      // The host forwards `plugin-manager/changed`, so an uninstall made in another
      // window shows up here without anyone pressing rescan.
      React.useEffect(() => {
        if (typeof EventSource !== 'function') return undefined
        const source = new EventSource(`${API}/stream`)
        const onChange = (event) => {
          let payload = {}
          try {
            payload = JSON.parse(event.data)
          } catch {
            /* a frame we cannot read still means "something happened" */
          }
          const busy = payload.busy === true
          setHostBusy(busy)
          if (busy) {
            setNotice({ kind: 'warn', text: '插件管理器正在安装或卸载插件，结束后会自动重扫。' })
            return
          }
          setNotice({ kind: 'ok', text: '检测到插件变动，已重新扫描。' })
          void load()
        }
        source.addEventListener('change', onChange)
        return () => {
          source.removeEventListener('change', onChange)
          source.close()
        }
      }, [load])

      const items = report?.items ?? []
      const keyOf = React.useCallback(
        item => (groupMode === 'owner' ? (item.owner ?? '归属未知') : (item.group ?? '其他')),
        [groupMode],
      )
      const groups = React.useMemo(() => {
        const map = new Map()
        for (const item of items) {
          const key = keyOf(item)
          if (!map.has(key)) map.set(key, [])
          map.get(key).push(item)
        }
        return map
      }, [items, keyOf])

      const visible = React.useMemo(() => {
        const needle = query.trim().toLowerCase()
        return items.filter((item) => {
          if (safeOnly && !item.autoSafe) return false
          if (groupFilter !== '' && keyOf(item) !== groupFilter) return false
          if (needle === '') return true
          const haystack = `${item.label} ${item.owner ?? ''} ${(item.target ?? '')} ${item.evidence} ${item.category}`.toLowerCase()
          return haystack.includes(needle)
        })
      }, [items, query, groupFilter, safeOnly, keyOf])

      const filteredGroups = React.useMemo(() => {
        const map = new Map()
        for (const item of visible) {
          const key = keyOf(item)
          if (!map.has(key)) map.set(key, [])
          map.get(key).push(item)
        }
        return new Map([...map.entries()].sort((a, b) => {
          const size = list => list.reduce((sum, item) => sum + (Number(item.bytes) || 0), 0)
          return size(b[1]) - size(a[1])
        }))
      }, [visible, keyOf])

      const safeItems = items.filter(item => item.autoSafe)
      const selectedBytes = items
        .filter(item => selected.has(item.id))
        .reduce((sum, item) => sum + (Number(item.bytes) || 0), 0)
      const cleanBlocked = selected.size === 0 || hostBusy
      const summary = report?.summary

      const toggle = (id) => {
        setSelected((current) => {
          const next = new Set(current)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
        setConfirming(false)
      }

      const toggleOpen = (id) => {
        setOpen((current) => {
          const next = new Set(current)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }

      const clean = async () => {
        if (selected.size === 0) return
        setBusy('clean')
        setError(null)
        setNotice(null)
        try {
          const body = await request('/clean', {
            method: 'POST',
            body: JSON.stringify({ ids: [...selected], confirm: true }),
          })
          if (Array.isArray(body.trash)) setTrash(body.trash)
          const results = Array.isArray(body.results) ? body.results : []
          const cleaned = results.filter(result => result.status === 'cleaned').length
          const failed = results.filter(result => result.status === 'failed')
          const skipped = results.filter(result => result.status === 'skipped')
          setNotice({
            kind: failed.length > 0 ? 'warn' : 'ok',
            text: `已清理 ${cleaned} 项${failed.length > 0 ? `，${failed.length} 项没能移动（可能被占用）` : ''}${skipped.length > 0 ? `，${skipped.length} 项跳过` : ''}${Number(body.pruned) > 0 ? `；回收站已自动回收 ${body.pruned} 次更早的记录` : ''}。回收站：${body.trashId ?? '-'}`,
            trashId: body.trashId ?? null,
          })
          if (body.ok !== true && body.error) setError(body.error)
          await load()
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : String(caught))
        } finally {
          setBusy(null)
          setConfirming(false)
        }
      }

      const restoreRun = async (trashId) => {
        setBusy('restore')
        setError(null)
        try {
          const body = await request('/restore', { method: 'POST', body: JSON.stringify({ trashId }) })
          if (body.ok !== true) throw new Error(body.error ?? '恢复失败')
          if (Array.isArray(body.trash)) setTrash(body.trash)
          setNotice({ kind: 'ok', text: `已恢复 ${body.restored?.length ?? 0} 项。` })
          await load()
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : String(caught))
        } finally {
          setBusy(null)
        }
      }

      const emptyAll = async () => {
        setBusy('empty')
        setError(null)
        try {
          const body = await request('/trash/empty', { method: 'POST', body: JSON.stringify({}) })
          if (body.ok !== true) throw new Error(body.error ?? '清空失败')
          if (Array.isArray(body.trash)) setTrash(body.trash)
          setNotice({ kind: 'ok', text: `已永久删除 ${body.removed ?? 0} 次清理记录。` })
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : String(caught))
        } finally {
          setBusy(null)
          setEmptying(false)
        }
      }

      const copyReport = async () => {
        try {
          const text = JSON.stringify({ generatedAt: report?.generatedAt, summary, items }, null, 2)
          await navigator.clipboard.writeText(text)
          setNotice({ kind: 'ok', text: '报告已复制到剪贴板。' })
        } catch {
          setError('这台机器不允许写剪贴板，报告没有复制出去。')
        }
      }

      const downloadReport = () => {
        try {
          const text = JSON.stringify({
            generatedAt: report?.generatedAt,
            home: report?.home,
            profile: report?.profile,
            summary,
            warnings: report?.warnings ?? [],
            items,
          }, null, 2)
          const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
          const anchor = document.createElement('a')
          anchor.href = url
          anchor.download = `dsh-residue-${new Date().toISOString().slice(0, 10)}.json`
          anchor.click()
          // Give the click a tick to start the download before the blob is released.
          setTimeout(() => URL.revokeObjectURL(url), 1000)
          setNotice({ kind: 'ok', text: '报告已下载。' })
        } catch {
          setError('浏览器不允许下载，请改用「复制报告」。')
        }
      }

      return h('div', { style: styles.root },
        h('div', { style: styles.header },
          h('div', { style: { ...styles.titleRow, justifyContent: hideTitle ? 'flex-end' : 'space-between' } },
            hideTitle ? null : h('h2', { style: styles.title }, '插件残留'),
            h('div', { style: { display: 'flex', gap: '6px' } },
              h('button', {
                type: 'button',
                style: { ...styles.button, ...(busy === 'scan' ? styles.disabled : {}) },
                onClick: () => { void load() },
                disabled: busy === 'scan',
              }, busy === 'scan' ? '扫描中…' : '重新扫描'),
              h('button', {
                type: 'button',
                style: styles.button,
                onClick: () => { void copyReport() },
                disabled: report === null,
                title: '把这次报告复制成 JSON，方便贴给别人看',
              }, '复制报告'),
              h('button', {
                type: 'button',
                style: styles.button,
                onClick: downloadReport,
                disabled: report === null,
                title: '下载这次扫描的完整 JSON',
              }, '导出报告'),
            ),
          ),
          h('p', { style: styles.subtitle },
            '卸载插件时，官方管理器只取消勾选并执行 pnpm remove；插件自己建的数据、写进配置的记录、留下的依赖目录和日志都还在。清理会先把东西放进回收站。'),
          report !== null && report.profile === null
            ? h('p', { style: { ...styles.subtitle, color: TOKEN.warn } }, '未能定位当前 profile，只扫描了 DSH 主目录。')
            : null,
        ),

        h('div', { style: styles.stats },
          h(Stat, { label: '发现残留', value: report === null ? '—' : String(summary?.count ?? 0) }),
          h(Stat, { label: '可安全清理', value: report === null ? '—' : String(summary?.autoSafeCount ?? 0), hint: '这些项有明确归属，勾选后不会误删' }),
          h(Stat, { label: '占用空间', value: report === null ? '—' : String(summary?.displayBytes ?? '0 B'), hint: '只统计能算出大小的目录' }),
        ),

        h('div', { style: styles.toolbar },
          h('div', { style: styles.toolbarRow },
            h('input', {
              type: 'search',
              value: query,
              placeholder: '搜索名字、插件、路径…',
              'aria-label': '搜索残留项',
              style: styles.search,
              onChange: event => setQuery(event.target.value),
            }),
            h('button', {
              type: 'button',
              style: { ...styles.chip, ...(safeOnly ? styles.chipActive : {}) },
              onClick: () => setSafeOnly(value => !value),
              'aria-pressed': safeOnly,
            }, '只看可安全清理'),
            hostBusy
              ? h('span', { style: { ...styles.chip, color: TOKEN.warn, borderColor: TOKEN.warn } }, '插件操作进行中')
              : null,
            h('button', {
              type: 'button',
              style: { ...styles.button, ...(safeItems.length === 0 ? styles.disabled : {}) },
              onClick: () => setSelected(new Set(safeItems.map(item => item.id))),
              disabled: safeItems.length === 0,
            }, `全选安全项${safeItems.length > 0 ? ` (${safeItems.length})` : ''}`),
            h('button', {
              type: 'button',
              style: { ...styles.button, ...(selected.size === 0 ? styles.disabled : {}) },
              onClick: () => { setSelected(new Set()); setConfirming(false) },
              disabled: selected.size === 0,
            }, '清空选择'),
            confirming
              ? h(React.Fragment, null,
                h('button', {
                  type: 'button',
                  style: { ...styles.danger, ...(busy === 'clean' || hostBusy ? styles.disabled : {}) },
                  onClick: () => { void clean() },
                  disabled: busy === 'clean' || hostBusy,
                }, busy === 'clean' ? '清理中…' : `确定清理 ${selected.size} 项`),
                h('button', { type: 'button', style: styles.button, onClick: () => setConfirming(false) }, '取消'),
              )
              : h('button', {
                type: 'button',
                style: { ...styles.primary, ...(cleanBlocked ? styles.disabled : {}) },
                onClick: () => setConfirming(true),
                disabled: cleanBlocked,
                title: hostBusy ? '插件操作进行中，等它结束' : '',
              }, `清理所选${selected.size > 0 ? ` (${selected.size} · ${formatBytes(selectedBytes)})` : ''}`),
          ),
          groups.size > 0
            ? h('div', { style: styles.toolbarRow },
              h('button', {
                type: 'button',
                style: { ...styles.chip, ...(groupMode === 'owner' ? styles.chipActive : {}) },
                onClick: () => {
                  setGroupMode(mode => (mode === 'category' ? 'owner' : 'category'))
                  setGroupFilter('')
                },
                title: '按类别分组，或按来源插件分组',
              }, groupMode === 'category' ? '分组：类别' : '分组：插件'),
              h('button', {
                type: 'button',
                style: { ...styles.chip, ...(groupFilter === '' ? styles.chipActive : {}) },
                onClick: () => setGroupFilter(''),
              }, `全部 ${items.length}`),
              [...groups.entries()].slice(0, 14).map(([group, groupItems]) => h('button', {
                key: group,
                type: 'button',
                style: { ...styles.chip, ...(groupFilter === group ? styles.chipActive : {}) },
                onClick: () => setGroupFilter(current => current === group ? '' : group),
                title: GROUP_HINT[group] ?? '',
              }, `${group} ${groupItems.length}`)),
              groups.size > 14
                ? h('span', { style: { ...styles.groupMeta, alignSelf: 'center' } }, `+${groups.size - 14}`)
                : null,
            )
            : null,
        ),

        error !== null
          ? h('div', { style: styles.error },
            h('span', null, error),
            h('button', { type: 'button', style: styles.button, onClick: () => { void load() } }, '重试'),
          )
          : null,

        (report?.warnings ?? []).length > 0
          ? h('div', { style: { ...styles.notice, borderColor: TOKEN.warn } },
            h('span', { style: { color: TOKEN.warn } }, `部分扫描没做完：${(report.warnings ?? []).join('；')}`))
          : null,

        (report?.notes ?? []).length > 0
          ? h('div', { style: styles.notice },
            h('span', { style: styles.evidence }, `说明：${(report.notes ?? []).join('；')}`))
          : null,

        h('div', { role: 'status', 'aria-live': 'polite' },
          notice !== null
            ? h('div', { style: styles.notice },
              h('span', { style: { color: notice.kind === 'warn' ? TOKEN.warn : TOKEN.text } }, notice.text),
              notice.trashId !== null
                ? h('button', {
                  type: 'button',
                  style: { ...styles.button, ...(busy === 'restore' ? styles.disabled : {}) },
                  onClick: () => { void restoreRun(notice.trashId) },
                  disabled: busy === 'restore',
                }, '撤销这次清理')
                : null,
            )
            : null,
        ),

        items.length === 0
          ? h('div', { style: styles.empty },
            h('strong', null, busy === 'scan' ? '正在扫描…' : '没有发现残留'),
            h('span', null, busy === 'scan'
              ? '读取 DSH 主目录与当前 profile'
              : '当前 profile 与 DSH 主目录里没有属于已卸载插件的文件。卸载新插件后再回来看。'),
          )
          : visible.length === 0
            ? h('div', { style: styles.empty },
              h('strong', null, '没有匹配的项'),
              h('span', null, '换个关键词，或者把筛选清掉。'),
            )
            : [...filteredGroups.entries()].map(([group, groupItems]) => h('div', { key: group, style: styles.group },
              h('div', { style: styles.groupHead },
                h('span', { style: styles.groupTitle },
                  group,
                  h('span', { style: styles.groupHint }, GROUP_HINT[group] ?? ''),
                ),
                h('span', { style: styles.groupMeta },
                  `${groupItems.length} 项 · ${formatBytes(groupItems.reduce((sum, item) => sum + (Number(item.bytes) || 0), 0))}`),
              ),
              groupItems.map(item => h(Row, {
                key: item.id,
                item,
                checked: selected.has(item.id),
                open: open.has(item.id),
                onToggle: toggle,
                onOpen: toggleOpen,
              })),
            )),

        trash.length > 0
          ? h('div', { style: styles.group },
            h('div', { style: styles.groupHead },
              h('span', { style: styles.groupTitle }, '回收站'),
              h('span', { style: styles.groupMeta }, `${trash.length} 次清理 · ${formatBytes(trash.reduce((sum, bundle) => sum + (Number(bundle.bytes) || 0), 0))}`),
            ),
            trash.slice(0, 6).map(bundle => h('div', { key: bundle.id, style: styles.trashRow },
              h('span', { style: { ...styles.mono, wordBreak: 'break-all', fontSize: '12px' } },
                `${bundle.createdAt || bundle.id} · ${Number(bundle.entries) || 0} 项 · ${formatBytes(bundle.bytes)}`,
                bundle.reason ? h('span', { style: { ...styles.evidence, marginLeft: '8px' } }, bundle.reason) : null,
              ),
              (Number(bundle.entries) || 0) === 0
                ? h('span', { style: styles.evidence }, '已全部恢复')
                : h('button', {
                  type: 'button',
                  style: { ...styles.button, ...(busy === 'restore' ? styles.disabled : {}) },
                  onClick: () => { void restoreRun(bundle.id) },
                  disabled: busy === 'restore',
                }, '恢复'),
            )),
            h('div', { style: { ...styles.trashRow, background: 'transparent', borderStyle: 'dashed' } },
              h('span', { style: styles.evidence },
                '恢复会把文件放回原处；改过的配置文件用清理前的版本覆盖回来。',
              ),
              emptying
                ? h('span', { style: { display: 'flex', gap: '6px' } },
                  h('button', {
                    type: 'button',
                    style: { ...styles.danger, ...(busy === 'empty' ? styles.disabled : {}) },
                    onClick: () => { void emptyAll() },
                    disabled: busy === 'empty',
                  }, busy === 'empty' ? '删除中…' : '确认永久删除'),
                  h('button', { type: 'button', style: styles.button, onClick: () => setEmptying(false) }, '取消'),
                )
                : h('button', { type: 'button', style: styles.button, onClick: () => setEmptying(true) }, '清空回收站'),
            ),
          )
          : null,
      )
    }

    /**
     * Small glyph for the settings navigation row.
     * @returns React element.
     */
    function Icon() {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 16,
        height: 16,
        'aria-hidden': true,
        style: { display: 'block' },
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      },
        h('path', { d: 'M2.8 4.4h10.4' }),
        h('path', { d: 'M6 4.4V3.1c0-.5.4-.9.9-.9h2.2c.5 0 .9.4.9.9v1.3' }),
        h('path', { d: 'M4 4.4l.6 8.1c.05.7.6 1.2 1.3 1.2h4.2c.7 0 1.25-.5 1.3-1.2L12 4.4' }),
        h('path', { d: 'M6.6 6.9v3.9M9.4 6.9v3.9' }),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const inject = () => ({
          t: (key, fallback) => {
            try {
              const locale = ctx.locale
              if (locale !== undefined && typeof locale.t === 'function') {
                const value = locale.t(key)
                if (typeof value === 'string' && value !== key) return value
              }
            } catch {
              /* a locale service that is still starting keeps the built-in text */
            }
            return fallback
          },
        })
        // Two doors to the same page: its own row in the settings navigation, which is
        // where someone looking for "cleanup" goes, and a tab inside Plugins, which is
        // where someone managing plugins goes.
        // The settings shell already shows the section name, so the page drops its own
        // heading there and keeps it in the Plugins tab, where no header exists.
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'plugin-residue',
          order: 75,
          label: () => '插件残留',
        }, () => h(Panel, { hideTitle: true })))

        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: 'plugin-residue',
          order: 75,
        }, Icon))

        ctx.slots.inject('settings.plugins.tab', () => ctx.slots.register({
          name: 'settings.plugins.tab',
          id: 'plugin-residue',
          order: 70,
          label: () => '插件残留',
          inject,
        }, Panel))
      },
    }
  },
})