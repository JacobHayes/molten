# Feedback

Anybody who uses a Molten can say what is off, missing or good where they notice it, and whoever can do something
about it, a coding agent included, reads it with where it was written.

## Writing it

The button with a speech bubble is on the bar of every screen, over an open app too. Ctrl or Cmd with / does the
same, in the shell and inside an app's page. Type, press Send (or Ctrl or Cmd with Enter), and carry on. What was
not sent stays in this browser until it is.

"Point at something" in the box takes the next press anywhere on the screen, in an app's page or widget too, and adds
what is there: its role, the words on it and a selector. The press does nothing else, so a button can be pointed at
without being pressed. The wheel or a finger still scrolls, an app's page too. What somebody typed in a field is not
read. Pointed at in an app's widget, the feedback is on that app.

The box is the shell's, over everything, so it works whatever the app beneath does. An app's page can open it with
`molten.feedback.open({ about })`, where `about` is up to 200 characters on what the person is looking at. The page
does not learn what they write.

Each piece of feedback carries, without being asked: the forge, the screen, the app with its page, version and place
(`at`), the size of the window, phone, tablet or computer, the browser, the theme, light or dark, the shell's build,
and the commits that Molten and its kernel ran at. There is no screenshot: the shell cannot see into an app's
sandboxed frame, so a picture would leave out what it is about. A page that draws itself onto a canvas loses its styles
and fonts, and the browser's own screen capture asks each time and is not there on a phone.

## Who reads it

It is written in a forge and read by

- whoever wrote it, with what came of it,
- the admins of that forge, as they are now,
- the owner of the install, for every forge, and from somebody who is in no forge yet.

The list is behind your name, under Feedback (`#/f/<forge>/-/feedback`): what is open and what is done, the way to
where each was written, notes, Done and Reopen. The author can add notes and cannot say that it is done. The words
and where they were written never change. How much is open is on the feedback button and in the menu, for those who
may say that it is done.

A policy sees one record at a time, so the steward keeps each record's `readers` in step with its forge's admins,
which takes about a second after one of them comes or goes.

## For a coding agent

On the machine that Molten runs on, from its checkout:

```sh
node cli/feedback.mjs                                  # what is open, the oldest first
node cli/feedback.mjs --json                           # the same, with everything that is known
node cli/feedback.mjs --done                           # what is done (--all for both)
node cli/feedback.mjs done <id> --note "What changed" --as "Claude Code"
node cli/feedback.mjs note <id> --note "A question"
node cli/feedback.mjs reopen <id>
```

An id may be cut short, and `--help` lists all of this. It finds the Molten that this checkout runs in `.molten/running.json`; `--data <folder>` and
`--port <n>` name another one. It reads the install's key in the data folder, so it reads what the owner does.

From anywhere, through the MCP connector, with a key for the whole forge that an admin approved (Settings, under
Agents from outside). The agent reads what the person whose key it is reads:

```
inspect_app {"app": "molten_system", "thing": "Feedback", "place": "Open", "full": true}
use_app {"app": "molten_system", "thing": "Feedback", "id": "<id>", "move": "done", "input": {"note": "What changed"}}
```

`note` takes the same input and leaves it open, and `reopen` takes none.
