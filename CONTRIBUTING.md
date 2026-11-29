# 贡献指南 / Contributing

## 开发

```bash
git clone https://github.com/Nianoay/dsh-plugin-residue
cd dsh-plugin-residue
```

装进一个 profile 做实地验证（推荐用插件管理器，别手改 profile）：

```
plugin_manager  action=install_bundle  target=<本仓库绝对路径>
```

本地目录安装是 junction 链接：改 `client.js` 刷新页面生效，改 `index.js` / `lib/*` 需要重启 DSH（Node 按 URL 缓存 ESM）。

## 测试

不需要 DSH：

```bash
node test/package-check.mjs # 清单、补丁行、exports、locale 详情页彼此一致，21 项断言
node test/selftest.mjs    # 扫描 → 清理 → 恢复，57 项断言
node test/host-test.mjs   # 路由、同源拒绝、agent 工具、SSE、热重载，34 项断言
node test/check-client.mjs
node test/patch-check.mjs # 有真实 profile 才有意义，否则跳过
node test/probe.mjs       # 对真机做只读扫描，只用来观察
```

CI 在 Windows × Node 22/24 上跑前四个。**新增采集器必须同时加断言**，并且要覆盖「不该被报告」的反例（已安装插件的数据目录、保护名单里的目录）。

## 代码约定

- 只用 `node:` 内置模块。插件装在 profile 的 `node_modules` 里，那里没有 DSH 的包可 import。
- 每个采集器只读、自己吞异常（`safely()`），一条失败不该让整份报告消失。
- 删除一律走 `lib/trash.js`；改文件前先把原文件复制进同一个 bundle。
- 归属不确定就标 `risk: 'high'` 且 `autoSafe: false`，宁可不选，不可猜。
- 文案用中文；英文只出现在 `README.en.md`、`locale/en.json` 和代码注释里。

## 发布

1. 改 `package.json` 的 `version`（语义化版本），在 `CHANGELOG.md` 顶部加一节，写清「用户会看到什么变化」。
2. 本地跑全套：`node test/package-check.mjs`、`node test/selftest.mjs`、`node test/host-test.mjs`。
3. 提交 `chore(release): vX.Y.Z`，然后打标签并推送：
   ```bash
   git tag -a vX.Y.Z -m "vX.Y.Z"
   git push origin main --tags
   ```
4. 在 GitHub 用该标签建 Release，正文取 CHANGELOG 对应小节。CI 会在这之前先跑一遍。
5. 市场条目（`awesome-dsh-plugin`）只在名字、分类或描述变化时才需要跟着改；版本号不用同步。

## 提交 PR

1. 一个 PR 一件事，说明「用户会遇到什么」和「怎么验证」。
2. 改了扫描或清理逻辑，请在描述里贴测试输出结论。
3. 新增可清理类别时，同步更新 `README.md`、`README.en.md` 的表格与 `CHANGELOG.md`。
4. 不提交 `node_modules`、真实 profile 路径、凭据或任何本机日志。

## 报告问题

请附上：DSH 版本、`plugin_residue` 的 `scan` 结果（页面右上角「复制报告」即可，注意里面有本机路径，自行脱敏）、以及你期望它做但没做的事。
