# 变更记录

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [1.2.0] - 2026-11-29

### 新增

- `dsh.profile.bundles` 里指向无法解析的包的条目：这是唯一会让 DSH 下次启动直接失败的残留，现在能被发现并删除。
- `node_modules/.bin` 里指向已删包的命令捷径（shim）。
- `pnpm-workspace.yaml` 的 `allowBuilds` / `minimumReleaseAgeExclude` / `patchedDependencies` 三个按包记账的段落，现在可以真正删掉过期行（此前只提示手改）。
- 界面：按类别 / 按来源插件两种分组、搜索、只看可安全清理、条目展开看完整路径、回收站管理、复制与导出报告。
- 回收站保留最近 20 次清理，更早的自动回收，避免越攒越大。
- 单次清理上限 300 项，防止误点「全选」扫空机器。

### 修复

- 缺少 `inject` 声明：插件在 `webServer` 就绪前 apply，导致重启后路由与 agent 工具都没注册，页面只能报错。
- 服务重提供时 Cordis 会再次执行 `apply`，`webServer` 拒绝重复注册同一路径，整个插件激活失败。现在路由表放在 `globalThis` 的共享 Map 里，最早的那个注册始终服务最新的 handler；模块热替换也不会再让面板跟旧代码对话。
- 补丁行解析把 `llm-pi-ai` 配置里嵌套的模型 id 当成插件行，会在报告里多出一行假阳性。现在只认顶层行。

### 变更

- 接口路径改为 `/dsh-residue/api/*`。
- Windows 上的受管路径判断改为大小写不敏感。
- 单个采集器失败只记一条 warning，不再让整份报告失败。

## [1.1.0] - 2026-11-29

### 新增

- 独立的设置页「插件残留」（带图标），与「插件」分区里的标签页共用同一页面。

## [1.0.0] - 2026-11-29

### 新增

- 首版：数据目录、市场记录、补丁行、依赖目录、pnpm 存储条目、安装日志六类残留的扫描与清理。
- 一切删除先进回收站，可整体恢复；配置文件重写前先备份。
- agent 工具 `plugin_residue`：`scan` / `clean` / `restore` / `empty_trash`。
