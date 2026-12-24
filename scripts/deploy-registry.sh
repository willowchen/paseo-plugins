#!/usr/bin/env bash
# Deploy registry/ to https://paseo.willow.fun/plugins on the web server.
#
# Usage:
#   scripts/deploy-registry.sh [ssh-host]
#
# Default ssh host: root@git.willow.fun (same VPS that serves paseo.willow.fun).
# Override with PASEO_REGISTRY_DEPLOY_HOST.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOST="${1:-${PASEO_REGISTRY_DEPLOY_HOST:-root@git.willow.fun}}"
WEB_ROOT="/var/www/paseo-web"
STAGE="/tmp/paseo-plugin-registry-$$"

if [[ ! -f "$ROOT/registry/index.json" ]]; then
  echo "registry/index.json missing; run node scripts/build-registry.mjs first." >&2
  exit 1
fi

echo "==> uploading registry to $HOST"
ssh -o BatchMode=yes "$HOST" "rm -rf '$STAGE' && mkdir -p '$STAGE'"
tar -C "$ROOT/registry" -czf - . | ssh -o BatchMode=yes "$HOST" "tar -xzf - -C '$STAGE'"

echo "==> activating $WEB_ROOT/plugins"
ssh -o BatchMode=yes "$HOST" "set -e
  rm -rf '$WEB_ROOT/plugins.new' '$WEB_ROOT/plugins.prev'
  mv '$STAGE' '$WEB_ROOT/plugins.new'
  chown -R root:root '$WEB_ROOT/plugins.new'
  find '$WEB_ROOT/plugins.new' -type d -exec chmod 0755 {} +
  find '$WEB_ROOT/plugins.new' -type f -exec chmod 0644 {} +
  if [ -e '$WEB_ROOT/plugins' ]; then mv '$WEB_ROOT/plugins' '$WEB_ROOT/plugins.prev'; fi
  mv '$WEB_ROOT/plugins.new' '$WEB_ROOT/plugins'
  rm -rf '$WEB_ROOT/plugins.prev'
"

echo "==> verifying"
curl -fsSL https://paseo.willow.fun/plugins/index.json >/dev/null
curl -fsSL "https://paseo.willow.fun/plugins/plugins/xcspl/repo-tree.json" >/dev/null
echo "    https://paseo.willow.fun/plugins/index.json OK"
