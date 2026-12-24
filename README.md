# Willow Paseo Plugin Store

Self-hosted Paseo plugin registry and vendored plugin sources.

- Registry base: `https://paseo.willow.fun/plugins`
- Plugin source repository: `https://github.com/willowchen/paseo-plugins.git` (public, anonymous HTTPS)
- Paseo registry layout:
  - `https://paseo.willow.fun/plugins/index.json`
  - `https://paseo.willow.fun/plugins/plugins/<owner>/<slug>.json`
    (the registry base already includes `/plugins`, so detail files live one `/plugins` deeper)

## Layout

```text
catalog.json                        # pinned upstream revisions + store settings
metadata/<owner>/<slug>.json        # upstream registry detail snapshot (readme, author, media, ...)
sources/<owner>/<slug>/             # vendored plugin source at the pinned upstream commit
registry/index.json                 # generated registry index
registry/plugins/<owner>/<slug>.json# generated install/detail record
scripts/sync-sources.mjs            # refresh sources + metadata from upstream
scripts/build-registry.mjs          # generate registry/ from catalog + metadata
scripts/deploy-registry.sh          # upload registry/ to paseo.willow.fun
```

The generated git artifact points at a commit in this repository:

```json
{
  "kind": "git",
  "remote": "https://github.com/willowchen/paseo-plugins.git",
  "commit": "<commit that contains sources/...>",
  "pluginPath": "sources/xcspl/repo-tree"
}
```

## Current plugins

| Registry ID | Upstream | Pinned revision | Minimum Paseo |
| --- | --- | --- | --- |
| `ysydhc/multi-repo-diff` | https://github.com/ysydhc/multi-repo-diff (`adapters/paseo`) | `46d216726012e140027568f34078af305bfd227f` (`v0.1.0`) | `>=0.21.1` |
| `xcspl/repo-tree` | https://github.com/xcspl/paseo-repo-tree | `64360c89d4cb6aea5f21fd7663c0e36a8645a7a4` (`v0.1.3`) | `>=0.18.2` |

`ysydhc/multi-repo-diff` is the mobile-first multi-repository review panel: it scans a workspace
folder up to two levels deep (plus symlinked repos, worktrees and submodules), shows uncommitted
changes and feature-branch commits, supports inline comments with drift detection and batch
send-to-agent, and switches to Files/Diff/Send tabs on narrow panes. Requires Paseo >=0.21.1.

`xcspl/repo-tree` is read-only: file tree with per-repository branch/ahead-behind/change status,
per-repository commit history, and commit message/file/diff details. It has no runtime dependencies.

## Add or update a plugin

1. Edit `catalog.json`: set `id`, `enabled`, `pluginPath`, `metadata`, and `upstream.repository` +
   pinned `upstream.commit` (40-char SHA). Add any new category slugs to `catalog.categories`.
2. Run `node scripts/sync-sources.mjs <id>` (or omit `<id>` for all enabled plugins).
3. Review the vendored source diff and metadata, then commit `sources/` and `metadata/` (and
   `catalog.json`).
4. Run `node scripts/build-registry.mjs`. It records the current `HEAD` commit as the artifact
   commit and refuses to run while referenced sources/metadata are dirty.
5. Commit `registry/`, push `main`, then deploy: `scripts/deploy-registry.sh`.

Do not rerun `build-registry.mjs` after changing sources without committing the source change
first: the artifact commit must contain exactly the files under `pluginPath`.

## Deploy

Requires SSH access to `root@git.willow.fun` (or pass another host / set
`PASEO_REGISTRY_DEPLOY_HOST`). The web root is `/var/www/paseo-web`; registry files are uploaded to
`/var/www/paseo-web/plugins` and served by nginx at `https://paseo.willow.fun/plugins/`.

```bash
scripts/deploy-registry.sh
```

Note: `paseo/selfhost/server/deploy-server.sh` cleans `/var/www/paseo-web` on server deploys; its
cleanup keeps the `plugins` directory so this store survives future deployments.

## Install on a daemon

Enable plugins in **Settings → Plugins** (or set `pluginsEnabled` in `~/.paseo/config.json`), then:

```bash
paseo plugin add ysydhc/multi-repo-diff
paseo plugin add xcspl/repo-tree
# or bypass the registry with an explicit public Git source:
paseo plugin add git:https://github.com/willowchen/paseo-plugins.git:sources/ysydhc/multi-repo-diff --ref <commit>
```

The daemon needs `git` on PATH. Public HTTPS clone requires no token or SSH key. Once installed,
loading/reloading uses the local copy in `~/.paseo/plugins`; updates only touch the network again.

## Verify

```bash
curl -fsSL https://paseo.willow.fun/plugins/index.json | python -m json.tool | head -40
curl -fsSL https://paseo.willow.fun/plugins/plugins/xcspl/repo-tree.json | python -m json.tool | head -40
git ls-remote https://github.com/willowchen/paseo-plugins.git main
```
