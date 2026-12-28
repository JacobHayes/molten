#!/usr/bin/env bash
# Build temper-blood's node, gateway and MCP connector at $MOLTEN_KERNEL_COMMIT into .molten/kernel/<commit>/bin.
# The source comes from a local clone that has the commit ($MOLTEN_KERNEL_SRC), or else from $MOLTEN_KERNEL_REPO.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
commit=${MOLTEN_KERNEL_COMMIT:?set in mise.toml}
dest="$root/.molten/kernel/$commit"
local_src=${MOLTEN_KERNEL_SRC:-/src/github.com/nerdsane/temper-blood}

if [ -x "$dest/bin/temper-blood" ] && [ -x "$dest/bin/temper-blood-gateway" ] && [ -x "$dest/bin/unikon-mcp-blood" ]; then
  exit 0
fi

rm -rf "$dest"
mkdir -p "$dest/src" "$dest/bin"
if git -C "$local_src" cat-file -e "$commit^{commit}" 2>/dev/null; then
  git -C "$local_src" archive "$commit" | tar -x -C "$dest/src"
else
  git -C "$dest/src" init -q
  git -C "$dest/src" fetch -q --depth 1 "$MOLTEN_KERNEL_REPO" "$commit"
  git -C "$dest/src" checkout -q FETCH_HEAD
fi

cd "$dest/src"
blood build pkg/serve --release -o "$dest/bin/temper-blood"
blood build pkg/gateway --release -o "$dest/bin/temper-blood-gateway"
blood build apps/unikon-mcp --release -o "$dest/bin/unikon-mcp-blood"
# The binaries are what is run. The source and its build store are no longer needed.
cd "$root"
rm -rf "$dest/src"
