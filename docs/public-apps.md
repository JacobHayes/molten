# Public apps

To let in certain people who are not in your forge, and nobody else, share the app instead: [sharing.md](sharing.md).

A public app opens for anybody who has its address, without signing in. No app is public unless three things say so:

1. **The server allows it.** An owner turns it on under Settings → Public apps. It is off on a new server, and turning it off
   closes every public app at once.
2. **The forge has it open.** An admin says under Manage → Apps → Public apps which rule the forge goes by: no public
   apps (the default), public once an admin approves, or public without approval. The same place lists every app that is
   made for the public, whether it is open, and its address. The home screen marks an open one "Public".
3. **The app's own rules give people who are not signed in something**, with a line that says `permit anonymous`.

With approval, an app waits for one yes. It stays open through its new versions, and asks again only if a version came
that had nothing for the public any more. Without approval, an app opens as soon as its rules say it is for the public.
An admin may close one at any time, and it then stays closed until an admin opens it. Putting an app away closes it too.
No agent can change any of this.

So whoever may change an open app decides what the public can do in it. An admin who wants a look at that first keeps
the app to people who are signed in.

## Making one

Ask an agent for an app that is public. In the source that is one or two statements more, beside those of the forge's
own people:

```
@temper.statement("permit anonymous on Line read [status, text]")
@temper.statement("permit anonymous on Line moves [sign]")
```

`anonymous` is somebody who is not signed in and nobody else, so it takes nothing from the lines for the four roles and adds nothing to them.
`permit person` is for people who are signed in, and lets no visitor in. Name the fields that the public may read: `read *`
shows them who wrote each record. [`e2e/fixtures/guestbook`](../e2e/fixtures/guestbook) is a whole one.

## What a visitor has

The address is `/apps/quicksilver/ui/public.html#/<forge>/<app>`, with a page and a place after it as in the shell
(`/<page>?at=<place>`). It is the app's page in the same sandboxed frame, with a bar that has the app's name and "Sign in".

- A visitor gets a name that was made up for them, one in each app. The browser keeps it for 30 days after each visit, so what they made is
  still theirs when they come back. In a move `ctx.user()` is that name.
- In the page `viewer.role` is `null` and `viewer.name` is "Guest". The page is told neither what the forge is called nor who is in it.
- `watch`, `list`, `move`, `can` and signals work, by the app's rules. What is the forge's own does not: the agent, decide, files, other
  apps, keys. Those calls are refused.

Visitors are not slowed down or counted. An app that takes moves from them should limit in its own rules how long a text may
be and what may be done twice.

## How it is kept

The node is asked with every request, not only once at the door. It runs with `--public-apps`, which has it read the switch
(`Install.public_apps`) and the forge's list (`Forge.public_apps`): unless both say yes, an app is not there for somebody
who is not signed in, whatever its policy says. The gateway makes no visitor a token for an app that the node would not show
them, so there is none for a forge or an app that does not exist, and none for a private one. A token from before an
app was closed is good for nothing from the next request on.

The steward reads from the node which apps have something for `anonymous` and notes it in the forge
(`Forge.for_public`).

Public pages are served from the same address as everything else.
