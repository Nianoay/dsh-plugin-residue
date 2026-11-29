# 插件残留清理 · dsh-plugin-residue

[English](README.en.md) · 中文

清理 **DSH（DeepSeek Harness）** 里卸载插件后留下的残留。卸载只做「取消勾选 + `pnpm remove` + 重新加载」，插件的数据目录、写进配置的记录、依赖目录、命令捷径和安装日志都留在原地。这个插件把它们找出来，并且**每删一样东西都先进回收站**。

- 页面：设置 →「插件残留」（独立一页，带图标）；设置 → 插件 里也有一个同名标签页
- 工具：`plugin_residue`（`scan` / `clean` / `restore` / `empty_trash`），也可以让 agent 直接帮你扫和清
- 零运行时依赖，扫描只读，删除可整体撤销

## 安装

在插件管理器里装：`install_bundle` 的 `target` 填

```
github:Nianoay/dsh-plugin-residue
```

或者在 设置 → 插件 → 添加插件 里粘贴同一个地址。

本地目录版：`target` 传包的绝对路径即可（会以 junction 链接，改完代码刷新页面就生效）。

装完在设置里打开「插件残留」，第一次扫描会列出当前所有残留。

### 可调参数

在 profile 补丁里给这一行加 `config` 就能改行为（超出范围会被夹到合法区间，不会报错）：

```yaml
- id: plugin-residue
  config:
    keepTrash: 20   # 回收站保留最近几次清理，1–200，默认 20
    maxItems: 300   # 单次清理上限，1–1000，默认 300
```

## 能清理什么

十类可清理，另有四种只报告不动手（补丁 `insert` 找不到模块、依赖声明了却没有目录、目录里读不到 `package.json`、`settings.yaml` 里没人用的设置命名空间）。

| 类别 | 例子 | 判断依据 | 处理方式 |
| --- | --- | --- | --- |
| 数据目录 | `$DSH_HOME/fish-soul`、`$DSH_HOME/integrations/dsh-im`、`$DSH_HOME/apps/dsh-tavern`、`profile/qwen-studio-updates` | 名字与「已卸载的包」对得上：市场安装记录、安装日志、目录名 | 移入回收站 |
| 预设 | `$DSH_HOME/.agent-presets/<名字>` | 没有已安装插件自带这个 `presets/<名字>` | 移入回收站 |
| 补丁行 | `profile/cordis.patch.yml` 里覆盖了不存在行的 `- id:` | 不在运行中 loader 的组成里，也不是任何已安装插件声明的行 | 删除该行 |
| 启动配置 | `package.json` 的 `dsh.profile.bundles` | 声明的 bundle 在 `node_modules` 里找不到（`@deepseek-ai/*` 由安装包提供，不算） | 从清单删除该项 |
| 市场记录 | `.dsh-market/state.json`、`compatibility.json` | 记录里的包已不在 profile 依赖里 | 重写 JSON 删掉该键 |
| 权限与豁免 | `pnpm-workspace.yaml` 的 `allowBuilds` / `minimumReleaseAgeExclude` / `patchedDependencies` | 条目指向的包已卸载（`patchedDependencies` 里的这种条目会让下次安装报 `ERR_PNPM_UNUSED_PATCH`） | 删掉那一行 |
| 依赖目录 | `node_modules/<pkg>`、空 `node_modules/@scope/`、`.pnpm/<pkg>@<ver>` | 不在依赖里、不在 lockfile 里 | 移入回收站 |
| 命令捷径 | `node_modules/.bin/<命令>` | shim 指向的包已不存在 | 移入回收站 |
| 安装日志 | `.plugin-manager/logs/operation-*`、`github-connection-*` | 只清理 24 小时以前的；有操作正在跑时不动 | 移入回收站 |
| 缓存 / 迁移残留 | `.plugin-market/repositories`、`settings.yaml.imported` 等 | 缓存可重新下载；迁移备份标为「需确认」，默认不勾 | 移入回收站 |
| 设置命名空间（只报告） | `settings.yaml` 的顶层键 | 有安装记录证明某个包装过、现在已卸载，而这段设置无人使用 | 你自己删 |

只报告不代劳的只有一种：profile 补丁里 `insert` 了找不到的模块 —— 这一行会让下一次启动失败，但嵌套行结构复杂，交给你改更安全。

## 页面

- **概览**：发现残留 / 可安全清理 / 占用空间
- **工具条**：搜索（名字·插件·路径）、按类别或按来源插件分组、只看可安全清理、全选安全项、清理所选（两次确认）
- **列表**：每行给出「归属插件 + 证据 + 风险点 + 大小」；点条目名展开完整路径与说明
- **回收站**：每次清理一条记录，可单次恢复；确认后可永久清空（保留最近 20 次）
- **报告**：复制到剪贴板，或下载 JSON

## 安全模型

- **扫描只读**：`scan` 不写任何文件。
- **删除先进回收站**：`$DSH_HOME/plugin-residue/trash/<时间戳>/`，带 `manifest.json`，页面上可整体恢复。
- **改文件先备份**：重写 `cordis.patch.yml`、`.dsh-market/state.json`、`compatibility.json`、`pnpm-workspace.yaml`、`package.json` 之前，把原文件复制进同一个回收站；恢复时用这份备份覆盖回去。
- **拒绝出界**：只动 `DSH_HOME` 与当前 profile（Windows 上按大小写不敏感比较）。`sessions`、`attachments`、`storages`、`dsh-runtimes`、`profiles`、凭据文件在保护名单里，永远不会被删除。
- **归属未知不替你选**：没有证据说明属于哪个插件的目录标成「归属未知」，`autoSafe = false`，「全选安全项」不会选它们。
- **安装中不动手**：`.plugin-manager/run.json` 显示有插件操作在跑时，清理会被拒绝。
- **一次最多 300 项**，防止误点全选扫空机器。

## 用法（agent 工具）

```jsonc
{ "action": "scan" }                                       // 只读报告
{ "action": "clean", "ids": ["home-dir:fish-soul"] }       // 指定条目
{ "action": "clean", "autoSafe": true, "confirm": true }   // 只清报告标记为安全的项
{ "action": "restore", "trashId": "20261129T173355-4f2a" } // 撤销一次清理
{ "action": "empty_trash" }                                // 彻底删除回收站
```

`clean` 必须带 `confirm: true`；没有确认的一律拒绝。

## 工作方式

```
index.js          Host 半：4 条 /dsh-residue/api/* 路由 + agent 工具，把两边接到同一套函数
lib/paths.js      主目录/profile 解析、按包名折叠、受限遍历、移动与大小统计
lib/scan.js       九类采集器（只读），每个采集器独立失败、记一条 warning
lib/clean.js      执行：移动进回收站 / 重写补丁行·JSON·pnpm-workspace·package.json
lib/trash.js      回收站：manifest、恢复、永久删除、只保留最近 20 次
client.js         浏览器半：设置页（React，主题 token + 原生控件，无构建步骤）
```

设计上的两个坑值得记下：**Host 半必须声明 `inject`**，否则会在 `webServer` 就绪前 apply，路由一个都注册不上；**路由表要放在 `globalThis`**，因为 Cordis 在服务重提供时会再跑一次 `apply`、而模块热替换后新实例拿不到旧实例的路由，两者都会让面板跟错误的对象对话。

## 自测

不需要启动 DSH，`node`（或 DSH 自带的 node）直接跑：

| 脚本 | 覆盖 |
| --- | --- |
| `test/selftest.mjs` | 造一个假 home/profile，扫描 → 清理 → 恢复全流程，47 项断言 |
| `test/host-test.mjs` | 用假的 Cordis 上下文挂载插件，路由、同源拒绝、agent 工具、热重载，30 项断言 |
| `test/probe.mjs` | 对真机做只读扫描并打印报告 |
| `test/patch-check.mjs` | 用真实 `cordis.patch.yml` 验证「只认顶层行」 |
| `test/check-client.mjs` | 只解析 `client.js`（浏览器包里有 `window`） |

改完 Host 代码（`index.js`、`lib/*`）需要重启 DSH 才会换模块；只改 `client.js` 刷新页面即可。

## 兼容性

在 DSH Desktop `0.2.2-rc.5`（Windows）上开发与验证。用到的都是公开的插件 API：`webServer.register`、`tools.register`、`slots.inject/register`、`ctx.get`。没有 `engines` 限制，避免把开发版号卡在安装之外。

## 许可

[MIT](LICENSE)
