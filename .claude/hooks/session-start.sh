#!/bin/bash
# Installiert in Cloud-Sitzungen die npm-Pakete, damit Tests und Typecheck sofort laufen.
set -euo pipefail

if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

cd "${CLAUDE_PROJECT_DIR:-.}"

# Nur installieren, wenn sich eine der Paketdateien seit der letzten Installation geändert hat
hashes=node_modules/.session-start.sha256
if ! sha256sum --check --status "$hashes" 2>/dev/null; then
  rm -f "$hashes"
  npm install --no-audit --no-fund
  sha256sum .claude/hooks/session-start.sh package.json package-lock.json \
    server/package.json web/package.json > "$hashes" || rm -f "$hashes"
fi
