#!/bin/sh
# Installs `quicksilver`, one file that is a server, its commands and a machine:
#
#   curl -fsSL @REPOSITORY@/releases/latest/download/install.sh | sh
#   curl -fsSL <a Quicksilver>/apps/quicksilver/ui/install.sh | sh -s -- machine join <a Quicksilver> <code>
#
# It goes to ~/.local/bin/quicksilver, or into $QUICKSILVER_BIN, with `qs` beside it, which is short for it. Whatever
# follows `-s --` is then run with it. Nothing else on this machine is changed, and nothing needs root.
set -eu

version='@VERSION@'
server='@SERVER@'
repository='@REPOSITORY@'

say() { echo "quicksilver: $*" >&2; }
fail() { say "$*"; exit 1; }

main() {
  bin=${QUICKSILVER_BIN:-$HOME/.local/bin}
  # A machine that joins asks the Quicksilver it joins, at the address it reaches it by.
  if [ "${1:-}" = machine ] && [ "${2:-}" = join ] && [ -n "${3:-}" ]; then server=${3%/}; fi

  case $(uname -s) in Linux) os=linux ;; Darwin) os=darwin ;; *) os= ;; esac
  case $(uname -m) in x86_64 | amd64) arch=x64 ;; aarch64 | arm64) arch=arm64 ;; *) arch= ;; esac
  # A shell under Rosetta says x86_64 on a Mac that is not.
  if [ "$os" = darwin ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" = 1 ]; then arch=arm64; fi

  # One that is here already and is this version is used as it is.
  for there in "$bin/quicksilver" "$(command -v quicksilver 2>/dev/null || true)"; do
    if [ -n "$version" ] && [ -x "$there" ] && [ "$("$there" version --short 2>/dev/null || true)" = "$version" ]; then
      say "$there is version $version already."
      if [ $# -gt 0 ]; then exec "$there" "$@"; fi
      exit 0
    fi
    # A Quicksilver that runs from its source names no version. Whether the two go together is asked before a machine
    # joins.
    if [ -z "$version" ] && [ $# -gt 0 ] && [ -x "$there" ] && "$there" version --short > /dev/null 2>&1; then exec "$there" "$@"; fi
  done

  if [ "$os" = linux ] && [ ! -e /lib64/ld-linux-x86-64.so.2 ] && [ ! -e /lib/ld-linux-aarch64.so.1 ]; then
    fail "quicksilver needs a Linux with glibc (Debian, Ubuntu, Fedora and most others). This one has another C library, as Alpine does."
  fi

  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  trap 'exit 1' INT TERM
  if get "quicksilver-$os-$arch.gz"; then
    gunzip -c "$work/packed" > "$work/quicksilver" || fail "what was fetched is damaged. Try again."
    chmod +x "$work/quicksilver"
    rm "$work/packed"
    QUICKSILVER_CACHE="$work/cache" "$work/quicksilver" version --short > /dev/null || fail "the binary for $os-$arch does not run on this machine."
    QUICKSILVER_CACHE="$work/cache" "$work/quicksilver" install --to "$bin"
    rm -rf "$work"
    trap - EXIT
    if [ $# -gt 0 ]; then exec "$bin/quicksilver" "$@"; fi
    exit 0
  fi

  # Where there is no binary to be had, a machine is also one file for Node.
  if [ "${1:-}" = machine ] && command -v node > /dev/null; then
    kept=${QUICKSILVER_MACHINE_HOME:-$HOME/.config/quicksilver-machine}
    mkdir -p "$kept"
    curl -fsSL "$server/apps/quicksilver/ui/quicksilver-machine.mjs" -o "$kept/quicksilver-machine.mjs" || fail "nothing was fetched from $server."
    rm -rf "$work"
    trap - EXIT
    shift
    exec node "$kept/quicksilver-machine.mjs" "$@"
  fi
  if [ -z "$os" ] || [ -z "$arch" ]; then fail "there is no quicksilver for $(uname -s) on $(uname -m)."; fi
  if [ -n "$version" ]; then fail "no binary for $os-$arch was found${server:+ at $server or} in $repository/releases/tag/v$version."; fi
  fail "$server runs from its source and has no binary to give, and there is no release at $repository. Install Node 22 or newer here and run this again."
}

# Fetch a packed binary into $work/packed: from the server if it has it, else from the release of the same version, and
# for a server that names none from the newest.
get() {
  if [ -n "$server" ] && fetch "$server/apps/quicksilver/ui/bin/$1" "$work/packed"; then say "fetched $1 from $server"; return 0; fi
  from="$repository/releases/latest/download"
  if [ -n "$version" ]; then from="$repository/releases/download/v$version"; fi
  fetch "$from/$1" "$work/packed" || return 1
  say "fetched $1 from $from"
  fetch "$from/SHA256SUMS" "$work/sums" || fail "the release has no checksums."
  want=$(grep " $1\$" "$work/sums" | cut -d' ' -f1)
  if command -v sha256sum > /dev/null; then is=$(sha256sum "$work/packed"); else is=$(shasum -a 256 "$work/packed"); fi
  [ -n "$want" ] && [ "${is%% *}" = "$want" ] || fail "$1 is not the file that was released."
}

fetch() { curl -fsSL --retry 2 "$1" -o "$2" 2> /dev/null; }

main "$@"
