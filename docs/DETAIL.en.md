# Plugin residue cleaner

Uninstalling a DSH plugin deselects the bundle, runs `pnpm remove` and reloads. Whatever the plugin wrote elsewhere — a data directory under the DSH home, the market's install record, an override row in `cordis.patch.yml`, an exemption in `pnpm-workspace.yaml`, a `.bin` shim, an install log — stays behind. This plugin finds those leftovers and removes them safely.

## Why leftovers exist

DSH has no registry of plugin data directories: `dsh-home-paths` only exposes the home directory, so each plugin picks its own name (`fish-soul`, `integrations/dsh-im`, `qwen-studio`, …). Nothing knows who owns them after the package is gone. pnpm only reclaims what the lockfile still references, and the plugin manager only writes install logs — it never tidies them.

## What it removes

| Category | Example | Evidence | Action |
| --- | --- | --- | --- |
| Data directories | `$DSH_HOME/fish-soul`, `$DSH_HOME/integrations/dsh-im`, `$DSH_HOME/apps/dsh-tavern` | The name matches a package that is no longer installed | Trash |
| Agent presets | `$DSH_HOME/.agent-presets/<name>` | No installed plugin ships `presets/<name>` | Trash |
| Patch rows | `profile/cordis.patch.yml` rows targeting a row that no longer exists | Not in the loader's composed rows | Remove the row |
| Bundle rows | `dsh.profile.bundles` | The bundle cannot be resolved (`@deepseek-ai/*` ships with DSH) | Remove the entry |
| Market bookkeeping | `.dsh-market/state.json`, `compatibility.json` | The recorded package is no longer a dependency | Rewrite the JSON |
| pnpm exemptions | `allowBuilds`, `minimumReleaseAgeExclude`, `patchedDependencies` | The entry names an uninstalled package | Remove the line |
| Dependencies | `node_modules/<pkg>`, empty `@scope/`, `.pnpm/<pkg>@<ver>` | Not a dependency, not in the lockfile | Trash |
| Command shims | `node_modules/.bin/<command>` | The targeted package is gone | Trash |
| Install logs | `.plugin-manager/logs/operation-*` | Older than 24 hours | Trash |

Reported, never touched: an unresolved `insert:` in the profile patch (it would break the next boot, but nested rows are yours to edit), a dependency with no directory, a dependency directory with no readable `package.json`, and an orphaned settings namespace. The middle two mean an incomplete install — reinstall instead of deleting.

## Safety

- Scanning writes nothing.
- Every removal moves into `$DSH_HOME/plugin-residue/trash/<timestamp>/` with a manifest; the page restores a run, and the newest 20 runs are kept.
- Files are copied into the same bundle before they are rewritten: `cordis.patch.yml`, `.dsh-market/state.json`, `compatibility.json`, `pnpm-workspace.yaml`, `package.json`.
- Only `DSH_HOME` and the current profile are touched; `sessions`, `attachments`, `storages`, `dsh-runtimes`, `profiles` and credential files are protected.
- An entry with no ownership evidence is marked unknown and never preselected; one run is capped at 300 items; cleaning is refused while a plugin operation is running.

## Using it

1. Settings → "Plugin residue" (its own page), or Settings → Plugins → the tab of the same name.
2. Rescan → select (or "select every safe item") → clean (two clicks).
3. Undo from the trash list; export the scan as JSON from the header.

The page subscribes to `plugin-manager/changed`, so an uninstall performed elsewhere shows up without pressing rescan.

## Limits

- Ownership is inferred (see above); every row states its evidence, so read it before deleting.
- The external pnpm store (`pnpm store path`) is not reachable from DSH and is not cleaned.
- It does not uninstall plugins or edit dependencies; keep using Settings → Plugins for that.

## Verification

`test/selftest.mjs` (51 assertions: scan → clean → restore), `test/host-test.mjs` (33 assertions: routes, same-origin refusal, agent tool, SSE, re-activation), plus a client-bundle parse check and a real patch-file parse check. CI runs them on Windows with Node 22 and 24.
