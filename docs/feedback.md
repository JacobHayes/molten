# Feedback

Anybody who uses a Quicksilver can say what is off, missing or good where they notice it, and whoever can do something
about it, a coding agent included, reads it with where it was written.

## Writing it

The button with a speech bubble is on the bar of every screen, over an open app too. Ctrl or Cmd with / does the
same, in the shell and inside an app's page. Type, press Send (or Ctrl or Cmd with Enter), and carry on. What was
not sent stays in this browser until it is.

"Point at something" in the box lets you press the things it is about, one after another and up to twenty, anywhere on
the screen, in an app's page or widget too. Each is outlined, and pressing it again lets go of it. Done (or Enter)
adds them to the box, where each can be taken out again, and Cancel (or Escape) leaves what was there. What is added
of each is its role, the words on it and a selector. A press does nothing else, so a button can be pointed at without
being pressed. The wheel or a finger still scrolls, an app's page too. What somebody typed in a field is not read.
Where all of it is in one app's page or widget, the feedback is on that app.

The box is the shell's, over everything, so it works whatever the app beneath does. An app's page can open it with
`quicksilver.feedback.open({ about })`, where `about` is up to 200 characters on what the person is looking at. The page
does not learn what they write.

Each piece of feedback carries, without being asked: the forge, the screen, the app with its page, version and place
(`at`), the size of the window, phone, tablet or computer, the browser, the theme, light or dark, the shell's build,
and the commits that Quicksilver and its kernel ran at. There is no screenshot: the shell cannot see into an app's
sandboxed frame, so a picture would leave out what it is about. A page that draws itself onto a canvas loses its styles
and fonts, and the browser's own screen capture asks each time and is not there on a phone.

## Who reads it

It is written in a forge and read by

- whoever wrote it, with what came of it,
- the admins of that forge, as they are now,
- the owners of the server, for every forge, and from somebody who is in no forge yet.

The list is behind your name, under Feedback (`#/f/<forge>/-/feedback`): what is open and what is done, the way to
where each was written, notes, Done and Reopen. The author can add notes and cannot say that it is done. The words
and where they were written never change. How much is open is on the feedback button and in the menu, for those who
may say that it is done.

The policy in `system/quicksilver.blood` asks the forge who its admins are (`holds(temper.id(Forge, self.forge), is_admin)`),
so whoever becomes one reads all of it at once, and whoever is none any more reads nothing. Only somebody who is in the
forge can write there.

## For a coding agent

On the machine that Quicksilver runs on:

```sh
quicksilver feedback list                                  # what is open, the oldest first
quicksilver feedback list --json                           # the same, with everything that is known
quicksilver feedback list --done                           # what is done (--all for both)
quicksilver feedback done <id> --note "What changed" --as "Claude Code"
quicksilver feedback note <id> --note "A question"
quicksilver feedback reopen <id>
```

What was pointed at is in `pointed`, a list. An id may be cut short, and `--help` lists all of this. It says which Quicksilver it found, and `--data <folder>` names
another one. It reads the install's key in the data folder, so it reads what an owner does.

From anywhere, through the MCP connector, with a key of either kind (Settings, under Agents from outside). The agent reads what was written in the forge of its key, if the person whose key it is may:

```
inspect_app {"app": "system/quicksilver_system", "thing": "Feedback", "place": "Open", "full": true}
use_app {"app": "system/quicksilver_system", "thing": "Feedback", "id": "<id>", "move": "done", "input": {"note": "What changed"}}
```

`note` takes the same input and leaves it open, and `reopen` takes none.
