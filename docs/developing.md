# Working on Molten

Needs git, Node 24 or newer, and [Blood](https://blood-lang.org) to build the kernel with.
[mise](https://mise.jdx.dev) brings Node and the right Blood.

```sh
git clone https://github.com/JacobHayes/molten.git && cd molten
mise trust && mise install      # or bring Node and Blood yourself
node bin/molten setup           # the packages and the kernel, which takes a minute or so the first time
node bin/molten serve
```

In a checkout `node bin/molten` is the same command, with its data in `.molten/data`. `node bin/molten service` links
it as `~/.local/bin/molten` and has the service run the checkout. It has two commands more: `setup`, for after newer
code came, and `kernel`, which says which kernel this code names and has (`build` builds it, `bump` moves to the
newest). The rest is for whoever changes Molten:

```sh
mise run dev     # `molten setup` and `molten serve`
mise run test    # what each part does and refuses, against a real node
mise run e2e     # everything in headless browsers, with a stand-in for the model; pictures of a failure land in .molten/e2e
mise run page    # a page on what is new and how to try it, with pictures and recordings of the real screens, into $MOLTEN_PAGE_DIR
mise run film    # the highlights clip of the README, into .molten/film
mise run binary  # the `molten` binary for this machine, .molten/bin/molten
mise run release # what a release has for the systems this machine builds for, into .molten/release/
```

The clip is filmed in a forge of its own, where a real agent (Claude Code, signed in on this machine) builds and changes
an app, so it takes some of that account's usage, and ffmpeg, which mise brings. What it builds differs each time: look at the result, and
film again if a scene is not right. The README shows the two files from the release called `media`:

```sh
gh release upload media .molten/film/molten-highlights.mp4 .molten/film/molten-highlights.gif --clobber
```

A release is made on GitHub when a tag `v<version>` is pushed: `.github/workflows/release.yml` builds each system on a
runner of its own, tries the binary there with `e2e/binary.mjs`, and publishes. `gh workflow run release.yml` does all
of that but the publishing. The parts are the same `mise run release`, which on Linux needs clang and lld, and on a
Mac the same two from Homebrew (`brew install llvm lld`).
[`release/`](../release) has the whole of it: the binary is Node with Molten's own files and the kernel for that system
packed into it, which it unpacks once into `~/.cache/molten`.

The kernel is built from the `molten` branch of the fork:
`scripts/kernel.commit` names the kernel commit that is built and run, so a restart never brings a newer one; `molten kernel bump` moves it to the head of the branch.
