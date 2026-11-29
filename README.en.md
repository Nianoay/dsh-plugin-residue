# Plugin residue cleaner · dsh-plugin-residue

[中文](README.md) · English

Cleans up **what uninstalling a plugin leaves behind in DSH (DeepSeek Harness)**. Uninstalling only deselects the bundle, runs `pnpm remove` and reloads, so a plugin's data directory, the records it wrote into configuration, its dependency folder, its command shims and its install logs all stay. This plugin finds them, and **moves everything it deletes into a trash folder first**.

- Page: Settings → "Plugin residue" (its own page, with an icon), also a tab under Settings → Plugins
- Tool: `plugin_residue` (`scan` / `clean` / `restore` / `empty_trash`) so an agent can run it for you
- No runtime dependencies, read-only scan, one-click restore

## Install

`install_bundle` with `target` set to

```
github:Nianoay/dsh-plugin-residue
```

or paste the same address into Settings → Plugins → Add plugin. A local directory works too: point `target` at the package path and it is linked, so edits apply after a page refresh.

### Tuning

Add `config` to the plugin's row in the profile patch (out-of-range values are clamped, never rejected):

```yaml
- id: plugin-residue
  config:
    keepTrash: 20   # trash runs to keep, 1-200, default 20
    maxItems: 300   # items one run may change, 1-1000, default 300
```

## What it cleans

Ten categories are actionable; four are reported only.

| Category | Example | Evidence used | Action |
| --- | --- | --- | --- |
| Data directories | `$DSH_HOME/fish-soul`, `$DSH_HOME/integrations/dsh-im`, `$DSH_HOME/apps/dsh-tavern`, `profile/qwen-studio-updates` | The name matches a package that is no longer installed: market install records, install logs, the name itself | Trash |
| Agent presets | `$DSH_HOME/.agent-presets/<name>` | No installed plugin ships `presets/<name>` | Trash |
| Patch rows | `profile/cordis.patch.yml` rows targeting a row that no longer exists | Not in the loader's composed rows, not declared by any installed plugin | Remove the row |
| Bundle rows | `dsh.profile.bundles` | The named bundle cannot be resolved from `node_modules` (`@deepseek-ai/*` ships with DSH) | Remove the entry |
| Market bookkeeping | `.dsh-market/state.json`, `compatibility.json` | The recorded package is no longer a profile dependency | Rewrite the JSON |
| pnpm exemptions | `pnpm-workspace.yaml`: `allowBuilds`, `minimumReleaseAgeExclude`, `patchedDependencies` | The entry names an uninstalled package (a stale `patchedDependencies` makes the next install fail with `ERR_PNPM_UNUSED_PATCH`) | Remove the line |
| Dependencies | `node_modules/<pkg>`, empty `node_modules/@scope/`, `.pnpm/<pkg>@<ver>` | Not a dependency and not in the lockfile | Trash |
| Command shims | `node_modules/.bin/<command>` | The package the shim points at is gone | Trash |
| Install logs | `.plugin-manager/logs/operation-*`, `github-connection-*` | Older than 24 hours; skipped while an operation is running | Trash |
| Cache / migration leftovers | `.plugin-market/repositories`, `settings.yaml.imported` | Caches re-download; migration backups are marked "confirm first" and never preselected | Trash |
| Setting namespaces (report only) | top-level keys in `settings.yaml` | An install record proves the owning package existed and the profile no longer has it | You delete it |

Reported, never touched: an unresolved `insert:` in the profile patch (it breaks the next boot, but nested rows are yours to edit), a dependency with no directory, a dependency directory with no readable `package.json`, and an orphaned settings namespace. The first three mean an incomplete install — reinstall rather than delete.

## Safety model

- **Scanning is read-only.**
- **Delete means move**: everything lands in `$DSH_HOME/plugin-residue/trash/<timestamp>/` with a manifest; the page restores a run. The newest 20 runs are kept.
- **Files are backed up before a rewrite**: `cordis.patch.yml`, `.dsh-market/state.json`, `compatibility.json`, `pnpm-workspace.yaml`, `package.json` are copied into the same bundle first.
- **Stays inside**: only `DSH_HOME` and the current profile (case-insensitive on Windows). `sessions`, `attachments`, `storages`, `dsh-runtimes`, `profiles` and credential files are protected.
- **Unknown ownership is never preselected**: an entry with no evidence is marked "unknown", `autoSafe: false`.
- **Refuses while a plugin operation is running**, and caps one run at 300 items.

## Page

Overview numbers, search, group by category or by owning plugin, "only safe to clean", expandable rows with the full path and rationale, a trash list with one-click restore, and copy/export of the scan report as JSON. The page subscribes to `plugin-manager/changed` over `text/event-stream`, so an uninstall made elsewhere shows up without pressing rescan.

## How it works

```
index.js        Host half: five /dsh-residue/api/* routes + the agent tool
lib/paths.js    home/profile resolution, name folding, bounded walks, move
lib/scan.js     nine collectors (read-only), each isolated behind its own failure
lib/clean.js    apply: move to trash, or rewrite patch/JSON/workspace/manifest
lib/trash.js    bundles, restore, permanent delete, keep-newest-20
client.js       Browser half: the settings page (React, theme tokens, no build step)
```

Two design traps are worth knowing: the Host half **must declare `inject`**, or it applies before `webServer` exists and registers no routes; and the route table lives on `globalThis`, because Cordis re-runs `apply` when a service is re-provided while the web server refuses a duplicate path — without the shared table the page ends up talking to an older module.

## Tests

No DSH needed, plain `node`:

| Script | Covers |
| --- | --- |
| `test/selftest.mjs` | Fake home/profile: scan → clean → restore, 51 assertions |
| `test/host-test.mjs` | Routes, same-origin refusal, agent tool, SSE, re-activation, 33 assertions |
| `test/probe.mjs` | Read-only scan of the machine you are on |
| `test/patch-check.mjs` | Parses a real `cordis.patch.yml`, proving nested model ids are ignored |
| `test/check-client.mjs` | Parses the browser bundle |

CI runs the first, second and last on Windows with Node 22 and 24. Changing Host code needs a DSH restart to load the new module; `client.js` only needs a refresh.

## Compatibility

Developed and verified on DSH Desktop `0.2.2-rc.5` (Windows). It uses only public plugin APIs: `webServer.register`, `tools.register`, `slots.inject/register`, `ctx.get`, `ctx.on`. No `engines` range is declared, so prerelease DSH versions are not locked out.

## License

[MIT](LICENSE)
