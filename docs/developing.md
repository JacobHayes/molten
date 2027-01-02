# Working on Quicksilver

Needs git, Node 24 or newer, and [Blood](https://blood-lang.org) to build the kernel with.
[mise](https://mise.jdx.dev) brings Node and the right Blood.

```sh
git clone https://github.com/JacobHayes/quicksilver.git && cd quicksilver
mise trust && mise install      # or bring Node and Blood yourself
node bin/quicksilver setup           # the packages and the kernel: half a minute the first time, and no time in another checkout
node bin/quicksilver serve
```

In a checkout `node bin/quicksilver` is the same command, with its data in `.quicksilver/data`. `node bin/quicksilver
service` links it as `~/.local/bin/quicksilver` and has the service run the checkout. It has two commands more: `setup`,
for after newer code came, and `kernel`, which says which kernel this code names and has (`build` builds it, `bump`
moves to the newest). The rest is for whoever changes Quicksilver:

```sh
mise run dev     # `quicksilver setup` and `quicksilver serve`
mise run affected # the checks that cover what changed since main@origin
mise run test    # what each part does and refuses, against a real node
mise run e2e     # everything in headless browsers, with a stand-in for the model; pictures and logs of a failure land in .quicksilver/e2e
mise run gate    # `test` and `e2e` in one, once, before a push to main
mise run film    # the highlights clip of the README, into .quicksilver/film
mise run binary  # the `quicksilver` binary for this machine, .quicksilver/bin/quicksilver
mise run release # what a release has for the systems this machine builds for, into .quicksilver/release/
```

## Working fast

- **One case while you work on it.** `node scripts/check.mjs e2e/search.mjs --only "on a phone"` runs the cases with
  these words in their name and what they stand on. It works for a `*.test.mjs` too. A server starts in under two
  seconds, so each run has its own.
- **What the change can affect, once, before you hand it over**: `mise run affected`.
- **Everything, once, before it lands**: whoever lands the change runs `mise run gate` on the final commits, right before
  the push. Nobody else does. It is `mise run test` and `mise run e2e` in one and takes two to three minutes. A pass is noted in
  `~/.cache/quicksilver-dev/gate` with the commit and the time, so on the same files, in any checkout, the next run says
  "already passed" and ends. After the push GitHub Actions runs it all once more on main.
- **The reviewer mends what it finds**, in the same change, and says what it mended. Only a change to permissions, secrets or
  stored data gets a second reviewer. Two rounds of review at most, ever.
- **Every check has a time.** `scripts/checks.json` names each file, the seconds it may take (half as much again on
  GitHub) and what it covers. One that takes longer is stopped and has failed. Times only go down: to raise one, say
  why under `raised` in the same change. A new check has to earn its seconds, so first look for one that proves the
  same.

Packages and kernels are kept in `~/.cache/quicksilver-dev` and linked into each checkout, so they are read-only: a
changed `package-lock.json` or `scripts/kernel.commit` gets a copy of its own from `quicksilver setup`.

## The clip in the README

The clip is filmed in a forge of its own, where a real agent builds and changes an app. `QUICKSILVER_FILM_PROGRAM` names
the agent program, as Settings does. It has to be signed in on this machine, and filming takes some of that account's
usage. What it builds differs each time: look at the result, and film again if a scene is not right. The README shows
the file from the release called `media`:

```sh
gh release upload media .quicksilver/film/quicksilver-highlights.gif --clobber
```

## Releases and the kernel

A release is made on GitHub when a tag `v<version>` is pushed: `.github/workflows/release.yml` builds each system on a
runner of its own, tries the binary there with `e2e/binary.mjs`, and publishes. `gh workflow run release.yml` does all of that but the
publishing. The apps in `client/` are in no release ([docs/client.md](client.md#building-it)). The parts are the same `mise run release`, which on Linux needs clang and lld, and on a Mac
the same two from Homebrew (`brew install llvm lld`). [`release/`](../release) has the whole of it: the binary is Node
with Quicksilver's own files and the kernel for that system packed into it, which it unpacks once into
`~/.cache/quicksilver`.

`release/upgrade.test.mjs`, one of `mise run test`, has the release before this code fill a server with every stock app and starts this code
on it, so a template or system change that a running server would refuse fails there. Nobody has to rehearse a release by hand.

The kernel is built from the `quicksilver` branch of the fork:
`scripts/kernel.commit` names the kernel commit that is built and run, so a restart never brings a newer one; `quicksilver kernel bump` moves it to the head of the branch.
