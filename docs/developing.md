# Working on Molten

Needs git, Node 24 or newer, and [Blood](https://blood-lang.org) to build the kernel with.
[mise](https://mise.jdx.dev) brings Node and the right Blood.

```sh
git clone https://github.com/JacobHayes/molten.git && cd molten
mise trust && mise install      # or bring Node and Blood yourself
node bin/molten setup           # the packages and the kernel: half a minute the first time, and no time in another checkout
node bin/molten serve
```

In a checkout `node bin/molten` is the same command, with its data in `.molten/data`. `node bin/molten service` links
it as `~/.local/bin/molten` and has the service run the checkout. It has two commands more: `setup`, for after newer
code came, and `kernel`, which says which kernel this code names and has (`build` builds it, `bump` moves to the
newest). The rest is for whoever changes Molten:

```sh
mise run dev     # `molten setup` and `molten serve`
mise run affected # the checks that cover what changed since main@origin
mise run test    # what each part does and refuses, against a real node
mise run e2e     # everything in headless browsers, with a stand-in for the model; pictures of a failure land in .molten/e2e
mise run gate    # `test` and `e2e` in one, once, before a push to main
mise run film    # the highlights clip of the README, into .molten/film
mise run binary  # the `molten` binary for this machine, .molten/bin/molten
mise run release # what a release has for the systems this machine builds for, into .molten/release/
```

## Working fast

- **One case while you work on it.** `node scripts/check.mjs e2e/search.mjs --only "on a phone"` runs the cases with
  these words in their name and what they stand on. It works for a `*.test.mjs` too. A server starts in under two
  seconds, so each run has its own.
- **What the change can affect, once, before you hand it over**: `mise run affected`.
- **Everything, once, before it lands**: whoever lands the change runs `mise run gate` on the final commits, right before
  the push. Nobody else does. It is `mise run test` and `mise run e2e` in one and takes two to three minutes. A pass is noted in
  `~/.cache/molten-dev/gate` with the commit and the time, so on the same files, in any checkout, the next run says
  "already passed" and ends. After the push GitHub Actions runs it all once more on main.
- **Two rounds of review at most, ever.** Whether the reviewer mends faults or sends them back is being measured. Until
  then the reviewer sends findings back to the builder once, and mends only trivial ones itself.
- **Every check has a time.** `scripts/checks.json` names each file, the seconds it may take (half as much again on
  GitHub) and what it covers. One that takes longer is stopped and has failed. Times only go down: to raise one, say
  why under `raised` in the same change. A new check has to earn its seconds, so first look for one that proves the
  same.

Packages and kernels are kept in `~/.cache/molten-dev` and linked into each checkout, so they are read-only: a changed
`package-lock.json` or `scripts/kernel.commit` gets a copy of its own from `molten setup`.

## The clip in the README

The clip is filmed in a forge of its own, where a real agent builds and changes an app. `MOLTEN_FILM_PROGRAM` names the
agent program, as Settings does. It has to be signed in on this machine, and filming takes some of that account's usage.
What it builds differs each time: look at the result, and film again if a scene is not right. The README shows the file
from the release called `media`:

```sh
gh release upload media .molten/film/molten-highlights.gif --clobber
```

## Releases and the kernel

A release is made on GitHub when a tag `v<version>` is pushed: `.github/workflows/release.yml` builds each system on a
runner of its own, tries the binary there with `e2e/binary.mjs`, and publishes. `gh workflow run release.yml` does all
of that but the publishing. The parts are the same `mise run release`, which on Linux needs clang and lld, and on a
Mac the same two from Homebrew (`brew install llvm lld`).
[`release/`](../release) has the whole of it: the binary is Node with Molten's own files and the kernel for that system
packed into it, which it unpacks once into `~/.cache/molten`.

The kernel is built from the `molten` branch of the fork:
`scripts/kernel.commit` names the kernel commit that is built and run, so a restart never brings a newer one; `molten kernel bump` moves it to the head of the branch.
