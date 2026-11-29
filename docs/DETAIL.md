# 插件残留清理

DSH（DeepSeek Harness）的插件卸载只做三件事：取消 bundle 勾选、`pnpm remove`、重新加载。插件写进配置、落在 `$DSH_HOME` 的数据目录、注册在 `pnpm-workspace.yaml` 的豁免、留在 `node_modules` 的目录与命令捷径、每次安装写的日志，**都不会跟着走**。这个插件把它们找出来，并安全地清掉。

## 为什么会有残留

DSH 没有「插件数据目录」的注册表：`dsh-home-paths` 只提供主目录，第三方插件自己在 `$DSH_HOME` 下起名字（`fish-soul`、`integrations/dsh-im`、`qwen-studio`…）。所以卸载之后，没有任何东西知道这些目录属于谁。再加上 pnpm 只回收 lockfile 引用得到的包、插件管理器只写不整理日志，残留就攒起来了。

## 能清理什么

| 类别 | 例子 | 判断依据 | 处理 |
| --- | --- | --- | --- |
| 数据目录 | `$DSH_HOME/fish-soul`、`$DSH_HOME/integrations/dsh-im`、`$DSH_HOME/apps/dsh-tavern`、`profile/qwen-studio-updates` | 名字对得上「已卸载的包」：市场安装记录、安装日志、目录名 | 移入回收站 |
| 预设 | `$DSH_HOME/.agent-presets/<名字>` | 没有已安装插件自带这个 `presets/<名字>` | 移入回收站 |
| 补丁行 | `profile/cordis.patch.yml` 里覆盖了不存在行的 `- id:` | 不在运行中 loader 的组成里，也不是任何已安装插件声明的行 | 删掉该行 |
| 启动配置 | `package.json` 的 `dsh.profile.bundles` | 声明的 bundle 在 `node_modules` 里找不到 | 从清单删除 |
| 市场记录 | `.dsh-market/state.json`、`compatibility.json` | 记录里的包已不在 profile 依赖里 | 重写 JSON 删键 |
| 权限与豁免 | `pnpm-workspace.yaml` 的 `allowBuilds` / `minimumReleaseAgeExclude` / `patchedDependencies` | 条目指向的包已卸载 | 删掉那一行 |
| 依赖目录 | `node_modules/<pkg>`、空 `@scope/`、`.pnpm/<pkg>@<ver>`、`.bin/<命令>` | 不在依赖里、不在 lockfile 里、或命令指向的包已不存在 | 移入回收站 |
| 安装日志 | `.plugin-manager/logs/operation-*`、`github-connection-*` | 只清 24 小时前的 | 移入回收站 |
| 缓存 / 迁移残留 | `.plugin-market/repositories`、`settings.yaml.imported` | 缓存可重下；迁移备份默认不勾 | 移入回收站 |

有四类只报告不动手：profile 补丁里 `insert` 了找不到的模块（会让下一次启动失败，但嵌套行结构复杂，交给你改更安全）、依赖声明了却没有目录、目录里读不到 `package.json`（这两种是安装不完整的信号，正确做法是重装而不是删目录），以及 `settings.yaml` 里没人使用的设置命名空间（删设置是用户的决定）。

## 安全模型

- **扫描只读**：`scan` 不写任何文件。
- **删除先进回收站**：所有移动都落在 `$DSH_HOME/plugin-residue/trash/<时间戳>/`，带 `manifest.json`，页面上一键恢复；回收站保留最近 20 次。
- **改文件先备份**：重写 `cordis.patch.yml`、`.dsh-market/state.json`、`compatibility.json`、`pnpm-workspace.yaml`、`package.json` 之前，把原文件复制进同一个回收站。
- **拒绝出界**：只动 `DSH_HOME` 与当前 profile；`sessions`、`attachments`、`storages`、`dsh-runtimes`、`profiles`、凭据文件在保护名单里。
- **归属未知不替你选**：没有证据说明属于哪个插件的目录标为「归属未知」，`autoSafe` 为 `false`，「全选安全项」不会选它。
- **安装中不动手**：`.plugin-manager/run.json` 显示有插件操作在跑时拒绝清理。
- **一次最多 300 项**：防止误点全选。

## 怎么用

1. 设置 → 「插件残留」（独立一页），或 设置 → 插件 → 「插件残留」标签页。
2. `重新扫描` → 勾选（或 `全选安全项`）→ `清理所选`（两次确认）。
3. 需要撤销时，在「回收站」里点 `恢复`。

页面右上角可以 `复制报告` 或 `导出报告`（JSON），方便贴给别人看。

## 限制

- 归属判断是启发式的（原因见上）。每行都给出证据，删前请读一眼。
- 外部 pnpm store（`pnpm store path`）不归它管，DSH 也读不到那个路径。
- 不卸载插件、不改依赖；卸载请继续用「设置 → 插件」或 `plugin_manager`。

## 验证

`test/` 里有四支不需要启动 DSH 的脚本：`selftest.mjs`（47 项断言，扫描→清理→恢复全流程）、`host-test.mjs`（30 项断言，路由、同源拒绝、agent 工具、热重载）、`patch-check.mjs`（用真实补丁文件验证解析）、`check-client.mjs`（只解析浏览器包）。
