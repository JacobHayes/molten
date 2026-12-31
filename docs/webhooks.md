# Webhooks: how a sender is checked

A service outside calls an app at a hook that the app declares (`@temper.ingress`). A module checks each request before
anything reads it, and the hook names that module as its `verifier`. Quicksilver itself knows no service's way of
signing. The ones it comes with are modules like any other, written against the same interface, so a forge that needs
another adds it and is as well off.

| `verifier` | Who signs so |
| --- | --- |
| `system/webhooks.github` | GitHub, with either of its content types |
| `system/webhooks.stripe` | Stripe. A signature is good for five minutes |
| `system/webhooks.standard` | [Standard Webhooks](https://www.standardwebhooks.com). A signature is good for five minutes |
| `system/webhooks.hmac` | Whoever puts an HMAC of the body in a header. `params` says which: `header`, and where they differ `prefix` (none), `digest` (`sha256`, or `sha1`) and `encoding` (`hex`, or `base64`) |

They are the automaton [`system/webhooks`](../system/webhooks/webhooks.blood), which is deployed at each start if it changed.

## Adding a service

1. Write the module. [`slack.blood`](../system/webhooks/examples/slack.blood) and
   [`discord.blood`](../system/webhooks/examples/discord.blood) are two whole ones. It is one function of the request,
   the hook's keys and its `params`:

   ```blood
   namespace module

   pub fn call(input: temper.Input) -> Option<temper.Answer> { .. }
   ```

   | It answers | What happens |
   | --- | --- |
   | `.Refused` | The request is turned away |
   | `.Verified` | The hook's routes read the body, which is JSON |
   | `.VerifiedAt(ms)` | The same, if the sender signed that time within five minutes of now |
   | `.Reads(json)` | The routes read this JSON object in place of the body, for a body that is a form or anything else |
   | `.Replies(reply)` | No move is made, and the sender is told `reply`: for a service that asks something first, also with a `GET` |
   | `.Answers((json, reply))` | As `.Reads`, and the sender is told `reply` once the move is made |

2. Declare it. In the app that needs it:

   ```blood
   @temper.module(name: "slack", source_hash: "@slack.wasm", form: Verifying)
   ```

   with `verifier: "slack"` in its hook. Or once for the whole forge, in an app that has nothing but such modules
   ([`signatures.blood`](../system/webhooks/examples/signatures.blood)), and then every app of the forge says
   `verifier: "signatures.slack"`. The key of a hook stays set when a module that is shared that way gets a new version.

3. Send it built, beside the source of the app: `{"source": "..", "modules": {"slack.wasm": "<base64>"}}` to the node, or
   the `modules` of `construct_app`. `temper-blood build-modules signatures.blood` builds each `@<name>.wasm` that a source
   names from the `<name>.blood` beside it, and takes Blood, a clang and a wasm-ld. Another language does as well: the module
   exports what the head of `wasm_runner.mjs` says, and gets the request as JSON. On a server that has Blood on its `PATH`
   (or in `QUICKSILVER_BLOOD`) the source can be sent as it is, as `slack.blood`, with `source_hash: "@slack.blood"`.

A module sees the keys of the hooks that name it, so whoever may change an app like `signatures` is trusted with them.
It has no files, no network and no clock, and it is ended after ten seconds.
