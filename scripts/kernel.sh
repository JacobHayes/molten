#!/usr/bin/env bash
# Build temper-blood's node, gateway and MCP connector into .quicksilver/kernel/<commit>/bin, and note that commit in
# .quicksilver/kernel/current, which is what `scripts/dev.mjs` runs.
#
# What is built is kept in ~/.cache/quicksilver-dev (or $QUICKSILVER_SHARED) for every checkout of this user, and
# `.quicksilver` has links to it, so a commit is built once. Which one a checkout runs is its own `current`.
#
# The commit is the one named in scripts/kernel.commit: the kernel this revision of Quicksilver was checked with, so a
# restart never brings a kernel nobody tried. `scripts/kernel.sh bump` writes the head of the branch
# $QUICKSILVER_KERNEL_REF of $QUICKSILVER_KERNEL_REPO there (to be committed after the checks pass).
# $QUICKSILVER_KERNEL_COMMIT names another for one run, and `head` there follows the branch. With
# $QUICKSILVER_KERNEL_SRC the source comes from that local clone.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
kernel="$root/.quicksilver/kernel"
repo=${QUICKSILVER_KERNEL_REPO:-https://github.com/JacobHayes/temper-blood.git}
ref=${QUICKSILVER_KERNEL_REF:-quicksilver}
src=${QUICKSILVER_KERNEL_SRC:-}
commit=${QUICKSILVER_KERNEL_COMMIT:-}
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

shared=${QUICKSILVER_SHARED:-${XDG_CACHE_HOME:-$HOME/.cache}/quicksilver-dev}
kept="$shared/kernel/$commit-$(uname -sm | tr ' ' -)"
mkdir -p "$shared/kernel" "$shared/webhooks"
# The kernel is written for the Blood that mise.toml pins. Another one on the PATH would refuse it, or worse.
find_blood() {
  want=$(sed -n 's/^blood = "\(.*\)"$/\1/p' "$root/mise.toml")
  # What mise puts on the PATH goes by the folder it is started in, so its own answer is the program itself.
  if command -v mise >/dev/null && mise install -q "blood@$want" && blood=$(mise which blood --tool "blood@$want" 2>/dev/null); then :
  elif [ "$(blood --version 2>/dev/null | cut -d' ' -f2)" = "$want" ]; then blood=$(command -v blood)
  else echo "kernel: building it takes Blood $want (https://blood-lang.org) on the PATH, or mise to fetch it" >&2; exit 1; fi
}
if ! { [ -x "$kept/bin/temper-blood" ] && [ -x "$kept/bin/temper-blood-gateway" ] && [ -x "$kept/bin/unikon-mcp-blood" ] && [ -f "$kept/bin/wasm_runner.mjs" ]; }; then
  find_blood
  dest=$(mktemp -d "$kept-XXXXXX")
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
    "$blood" build pkg/serve --release -o "$dest/bin/temper-blood"
    "$blood" build pkg/gateway --release -o "$dest/bin/temper-blood-gateway"
    "$blood" build apps/unikon-mcp --release -o "$dest/bin/unikon-mcp-blood"
  )
  # What runs the modules that apps bring, under Node.
  cp "$dest/src/tools/wasm_runner.mjs" "$dest/bin/"
  # The binaries are what is run. The source and its build store are no longer needed.
  rm -rf "$dest/src"
  # Another checkout may have built the same one meanwhile, and then this one is as good.
  rm -rf "$kept"
  mv "$dest" "$kept"
fi
dest="$kernel/$commit"
if [ "$(readlink "$dest" || true)" != "$kept" ]; then rm -rf "$dest"; ln -s "$kept" "$dest"; fi

if [ "${1:-}" = "bump" ]; then echo "$commit" > "$pin"; echo "kernel: scripts/kernel.commit names $commit"; fi
if [ "$(cat "$kernel/current" 2>/dev/null || true)" != "$commit" ]; then
  echo "kernel: $ref is at $commit"
  echo "$commit" > "$kernel/current"
fi

# The ways of signing webhooks that Quicksilver comes with, built by that kernel from system/webhooks into
# .quicksilver/webhooks.
stamp=$(cat "$root"/system/webhooks/*.blood | { sha256sum 2>/dev/null || shasum -a 256; } | cut -d' ' -f1)-$commit
built="$shared/webhooks/$stamp"
if [ ! -d "$built" ]; then
  find_blood
  # Apple's own clang builds no WebAssembly, and Homebrew's does.
  if [ "$(uname)" = Darwin ] && [ -z "${BLOOD_WASM_LD:-}" ] && command -v brew >/dev/null; then
    export BLOOD_CC="$(brew --prefix llvm)/bin/clang" BLOOD_WASM_LD="$(brew --prefix lld)/bin/wasm-ld"
  fi
  made=$(mktemp -d "$built-XXXXXX")
  BLOOD_BIN=$blood "$dest/bin/temper-blood" build-modules "$root/system/webhooks/webhooks.blood" --out "$made"
  rm -rf "$built"
  mv "$made" "$built"
fi
if [ "$(readlink "$root/.quicksilver/webhooks" || true)" != "$built" ]; then rm -rf "$root/.quicksilver/webhooks"; ln -s "$built" "$root/.quicksilver/webhooks"; fi
# What no checkout asked for in a month is let go of.
touch "$kept" "$built"
find "$shared/kernel" "$shared/webhooks" -mindepth 1 -maxdepth 1 -mtime +30 -exec rm -rf {} +
# Keep this build and the one before it, to go back to.
ls -1t "$kernel" | { grep -E '^[0-9a-f]{40}$' || true; } | { grep -v "^$commit$" || true; } | tail -n +2 | while read -r old; do rm -rf "${kernel:?}/$old"; done
