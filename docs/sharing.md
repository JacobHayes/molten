# Sharing an app with somebody outside the forge

An admin can let named people into one app of a forge without adding them to the forge and without making the app public.
Each of them is a **guest** there: they see what the app's own rules give to guests, and nothing else of the forge.

- To add somebody to everything, invite them to the forge.
- To let in anybody who has the address, signed in or not, make the app public: [public-apps.md](public-apps.md).

## Sharing one

Open the app and press **Share** in its bar, or press Share beside it under Manage → Apps. Only an admin sees it, and no agent
can share anything.

1. Say who it is for and press "Make a link". The link lets one person in, once, within a week. Send it to them.
2. They open it. Somebody who is signed in on this server already accepts as who they are. Anybody else says what to call
   them, and can add a passkey so that they can come back from another device.
3. The same screen lists who has the app and which links are open. "Take back" ends a link, and "Remove" ends somebody's
   access at their next request and closes what they have open.

Guests of another app of the forge are listed there too, and need no link for this one.

An app whose rules know no guests cannot be shared, since it does not say what they would see. The screen says so and hands
that to the agent.

## What a guest has

Their home has "Shared with you", with the name of the admin who shared each app. For somebody in no forge that is their
whole home. The app opens in the same shell, in a browser or in the Quicksilver app.

| A guest | |
| --- | --- |
| sees | the app's pages, and the rows that its rules give them |
| is told | the app's title and who shared it |
| is not told | what the forge is called, who is in it, or that there are other guests, unless the app's own records say so |
| does not reach | other apps, search across the forge, files, machines, chats, model connections, or keys for agents |
| has no agent | the app says so where the chat bar would be, and a page that asks for a run is refused with `not_for_guests` |

Putting the app away closes it for them as well, and bringing it back opens it again. Somebody who is removed from the forge and is
also a guest of one of its apps stays a guest until they are removed there.

## Making an app that can be shared

`guest` is a role of the app like the other four, with lines of its own. Add it to the roles and say what guests read and do:

```blood
@temper.automaton(name: "topics", visibility: "private", summary: "...", roles: ["viewer", "participant", "editor", "admin", "guest"])
@temper.statement("permit role(guest) on Topic read [status, title] when is_for_me")
@temper.statement("permit role(guest) on Post read * when holds(self.topic, is_for_me)")
@temper.statement("permit role(guest) on Post moves [write] when holds(self.topic, is_for_me)")
```

The forge says who gets into the app, and the app says which rows are theirs: here a topic lists the people it is for. The
page offers them to pick from, since `me.people` has the app's guests with the role `guest` for everybody in the forge. A
guest's own page has only themselves in it.

- `permit person` is for whoever is in the app, so it counts for guests too. Give each role its own line.
- **A group** is a record with people on it (`people: Set<User>`) that rows point to. `holds(self.group, has_me)` in the
  topic's predicate lets in whoever is in the group, and a change of the group counts at once.

[`e2e/fixtures/topics`](../e2e/fixtures/topics) is a whole one, with both.

## How it is kept

`Share` in Quicksilver's own automaton (`system/quicksilver.blood`) is the one record: its id is `<forge>.<app>`, and
`people` maps each guest to the role `guest`. Two programs read it, each at every request:

- **The node.** The steward gives the app that list as it gives it the forge's members (a grant of the kind `members`), once
  the app's rules know the role (`Forge.for_guests`, which the steward reads from the node). With such lists an app is shut
  to everybody who is on none of them, whatever its rules say, so a removal counts from the next request and ends open
  sockets.
- **The gateway.** It gives somebody who is in no forge a token for an app whose `Share` names them
  (`--app-roles-from`). That token names the one app. There is none for the forge, for an agent, or for a key.

Every app has Quicksilver's own programs as a list as well (`Install.programs`), which is how the steward, the courier and the
runner get in.
