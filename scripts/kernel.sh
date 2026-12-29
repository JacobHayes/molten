#!/usr/bin/env bash
# Build temper-blood's node, gateway and MCP connector into .molten/kernel/<commit>/bin, and note that commit in
# .molten/kernel/current, which is what `scripts/dev.mjs` runs.
#
# The commit is the one named in scripts/kernel.commit: the kernel this revision of Molten was checked with, so a
# restart never brings a kernel nobody tried. `scripts/kernel.sh bump` writes the head of the branch
# $MOLTEN_KERNEL_REF of $MOLTEN_KERNEL_REPO there (to be committed after the checks pass). $MOLTEN_KERNEL_COMMIT
# names another for one run, and `head` there follows the branch. With $MOLTEN_KERNEL_SRC the source comes from
# that local clone.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
kernel="$root/.molten/kernel"
repo=${MOLTEN_KERNEL_REPO:-https://github.com/JacobHayes/temper-blood.git}
# `molten` plus sessions, role tokens and sandboxed pages in the gateway.
ref=${MOLTEN_KERNEL_REF:-molten-gateway}
src=${MOLTEN_KERNEL_SRC:-}
commit=${MOLTEN_KERNEL_COMMIT:-}
pin="$root/scripts/kernel.commit"
mkdir -p "$kernel"

if [ "${1:-}" = "bump" ]; then commit=head; fi
if [ -z "$commit" ] && [ -f "$pin" ]; then commit=$(tr -d '[:space:]' < "$pin"); fi
if [ "$commit" = "head" ]; then commit=""; fi

if [ -z "$commit" ]; then
  if [ -n "$src" ]; then
    commit=$(git -C "$src" rev-parse --verify -q "refs/heads/$ref^{commit}" || true)
  else
    commit=$(git ls-remote "$repo" "refs/heads/$ref" 2>/dev/null | cut -f1 || true)
  fi
fi
if [ -z "$commit" ]; then
  [ -f "$kernel/current" ] || { echo "kernel: cannot find out where $ref of $repo is, and nothing was built before" >&2; exit 1; }
  echo "kernel: cannot find out where $ref is. Staying on $(cat "$kernel/current")" >&2
  exit 0
fi

dest="$kernel/$commit"
if ! { [ -x "$dest/bin/temper-blood" ] && [ -x "$dest/bin/temper-blood-gateway" ] && [ -x "$dest/bin/unikon-mcp-blood" ]; }; then
  # The kernel is written for the Blood that mise.toml pins. Another one on the PATH would refuse it, or worse.
  want=$(sed -n 's/^blood = "\(.*\)"$/\1/p' "$root/mise.toml")
  if [ "$(blood --version 2>/dev/null | cut -d' ' -f2)" = "$want" ]; then blood=(blood)
  elif command -v mise >/dev/null; then blood=(mise exec "blood@$want" -- blood)
  else echo "kernel: building it takes Blood $want (https://blood-lang.org) on the PATH, or mise to fetch it" >&2; exit 1; fi
  rm -rf "$dest"
  mkdir -p "$dest/src" "$dest/bin"
  if [ -n "$src" ]; then
    git -C "$src" archive "$commit" | tar -x -C "$dest/src"
  else
    git -C "$dest/src" init -q
    git -C "$dest/src" fetch -q --depth 1 "$repo" "$commit"
    git -C "$dest/src" checkout -q FETCH_HEAD
  fi
  (
    cd "$dest/src"
    "${blood[@]}" build pkg/serve --release -o "$dest/bin/temper-blood"
    "${blood[@]}" build pkg/gateway --release -o "$dest/bin/temper-blood-gateway"
    "${blood[@]}" build apps/unikon-mcp --release -o "$dest/bin/unikon-mcp-blood"
  )
  # The binaries are what is run. The source and its build store are no longer needed.
  rm -rf "$dest/src"
fi

if [ "${1:-}" = "bump" ]; then echo "$commit" > "$pin"; echo "kernel: scripts/kernel.commit names $commit"; fi
if [ "$(cat "$kernel/current" 2>/dev/null || true)" != "$commit" ]; then
  echo "kernel: $ref is at $commit"
  echo "$commit" > "$kernel/current"
fi
# Keep this build and the one before it, to go back to.
ls -1t "$kernel" | { grep -E '^[0-9a-f]{40}$' || true; } | { grep -v "^$commit$" || true; } | tail -n +2 | while read -r old; do rm -rf "${kernel:?}/$old"; done
