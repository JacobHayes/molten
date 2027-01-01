# Themes

What Quicksilver looks like is data. A theme is a title and a set of named values; a forge has one, and each person
may pick their own and whether it is light or dark. The shell and every app's page and widget are drawn from the
same names, so a theme changes all of them at once, while they are open.

The default is called Quicksilver, after the instruments that measured with mercury: near-black ink on flat paper,
hairlines, corners of 4px, and one pale blue for what is selected or focused. It is light or dark as the device is,
and changes with it. Two more come with it. Graticule is after the design language of
[Cairn](https://github.com/JacobHayes/cairn): cool paper, square panels, a grotesk for titles in capitals and mono
labels. Ember is warm and round with a serif, to show that the names carry more than colour.

## The contract, version 1

A theme is JSON:

```json
{
  "contract": 1,
  "tokens": { "color-accent": "#0a7a5a", "radius-md": "8px", "font-heading": "Georgia, serif" },
  "dark": { "color-accent": "#5fd0a8" }
}
```

`tokens` holds any of the names below, and for a colour it is the colour in the light. `dark` holds colours for the
dark. Whatever a theme leaves out is Graticule's, so a theme says only what it changes, and it stays as it was written
when Quicksilver's default is another. Each name is a CSS custom
property with `--` before it.

| Name | What it may be | Quicksilver (light / dark) | Graticule, for what is left out |
| --- | --- | --- | --- |
| `color-ground` | colour | #f2f4f5 / #090a0b | #e6ecf2 / #181c21 |
| `color-surface` | colour | #ffffff / #111314 | #f8fafd / #22272d |
| `color-sunken` | colour | #f7f8f9 / #0d0e0f | #f0f4f8 / #1b2025 |
| `color-band` | colour | #edf0f1 / #1b1e20 | #dbe2e9 / #2d3238 |
| `color-head` | colour | #ffffff / #111314 | #dbe2e9 / #2d3238 |
| `color-head-text` | colour | #0a0b0c / #eef1f3 | #4b5a6a / #b5bfc9 |
| `color-chrome` | colour | #fafbfb / #0d0e0f | #ced5dd / #12171b |
| `color-text` | colour | #0a0b0c / #eef1f3 | #060a0e / #f0f4f8 |
| `color-muted` | colour | #545b60 / #9ea6ac | #4b5a6a / #b5bfc9 |
| `color-border` | colour | #e4e8ea / #212528 | #ced5dd / #3a4047 |
| `color-edge` | colour | #ccd2d6 / #30353a | #94a0ad / #4b5a6a |
| `color-frame` | colour | #7c848a / #6f777e | #6d7c8c |
| `color-accent` | colour | #0b7088 / #6cc9dd | #2f6fff |
| `color-primary` | colour | #0f1112 / #e6eaed | #1b2025 / #f0f4f8 |
| `color-on-primary` | colour | #ffffff / #0a0b0c | #f8fafd / #22272d |
| `color-brand` | colour | #0f1112 / #e6eaed | #214f7c / #90bce9 |
| `color-working` | colour | #0a0b0c / #eef1f3 | #2f6fff |
| `color-success` | colour | #17694a / #5cc795 | #1b7050 / #45c08c |
| `color-warning` | colour | #80500a / #e2ab52 | #8a5608 / #e0a23c |
| `color-error` | colour | #a92b2b / #f58a80 | #a82d26 / #f07a70 |
| `font-heading` | font families | Funnel Display, ui-sans-serif, system-ui, sans-serif | Space Grotesk, ui-sans-serif, system-ui, sans-serif |
| `font-body` | font families | Funnel Sans, ui-sans-serif, system-ui, sans-serif | IBM Plex Sans, ui-sans-serif, system-ui, sans-serif |
| `font-label` | font families | Funnel Sans, ui-sans-serif, system-ui, sans-serif | IBM Plex Mono, ui-monospace, monospace |
| `font-mono` | font families | IBM Plex Mono, ui-monospace, monospace | IBM Plex Mono, ui-monospace, monospace |
| `font-figure` | font families | Funnel Display, ui-sans-serif, system-ui, sans-serif | IBM Plex Mono, ui-monospace, monospace |
| `type-base-size` | 14px to 20px | 16px | 17px |
| `type-text-size` | 13px to 18px | 14px | 15px |
| `type-label-size` | 12px to 14px | 12px | 12px |
| `type-line-height` | 1.3 to 1.7 | 1.5 | 1.5 |
| `type-letter-spacing` | -0.02em to 0.05em | 0 | 0.01em |
| `type-heading-weight` | 400 \| 500 \| 600 \| 700 \| 800 | 600 | 700 |
| `type-heading-case` | uppercase \| none | none | uppercase |
| `type-heading-spacing` | -0.02em to 0.1em | 0 | 0.02em |
| `type-label-case` | uppercase \| none | none | uppercase |
| `type-label-spacing` | 0em to 0.12em | 0 | 0.08em |
| `space-unit` | 3px to 6px | 4px | 4px |
| `control-h` | 28px to 44px | 32px | 32px |
| `radius-sm` | 0px to 16px | 4px | 0 |
| `radius-md` | 0px to 16px | 4px | 2px |
| `radius-lg` | 0px to 24px | 6px | 4px |
| `radius-count` | 0px to 16px | 4px | 16px |
| `border-width` | 1px to 2px | 1px | 1px |
| `bar-line` | 0 to 1 | 0 | 1 |
| `app-gap` | 0px to 24px | 0 | 16px |
| `card-shadow` | 0 to 3 | 0 | 1 |
| `shadow-strength` | 0 to 3 | 0.6 | 1 |
| `icon-stroke` | 1px to 2.5px | 1.25px | 1.6px |
| `icon-ends` | round \| square | square | round |
| `motion-duration` | 0ms to 400ms | 120ms | 180ms |
| `motion-easing` | snap \| ease \| linear | snap | snap |
| `working-style` | run \| pulse \| still | run | run |
| `working-line` | 0px to 4px | 1px | 2px |
| `working-duration` | 600ms to 4000ms | 1600ms | 1600ms |
| `focus-width` | 2px to 4px | 2px | 2px |
| `focus-offset` | 0px to 4px | 1px | 1px |

What some of them are, where the name does not say it:

- `color-head` and `color-head-text`: the header of a panel, a card or a table. With the surface's own colour it is a line
  under the title; with another it is a band.
- `app-gap`: between the apps on a home. With `0` they are one sheet, ruled into cells. A phone always has the sheet.
- `bar-line`: how much of a border the controls of the bar have before they are pointed at, from none to all of it.
- `card-shadow` is under what lies on the ground, and `shadow-strength` under what floats: a menu, a dialog.
- `radius-count`: the box of a count. `font-figure`: a number worth a glance (`.stat`).
- `icon-stroke` and `icon-ends`: the lines of the signs.
- `color-working`, `working-style`, `working-line` and `working-duration`: the line along the top of something at work
  (`.working`), which runs, swells and fades, or lies still. Whoever asked their device for less motion has it still.

Four names came later than the rest, and a theme that leaves one out has there what it says itself for an elder one:
`color-head` is its `color-band`, `color-head-text` its `color-muted`, `color-working` its `color-accent` and
`font-figure` its `font-mono`.

## A font of its own

A theme may bring font files that an app of the forge keeps, such as files in the Files app:

```json
{
  "fonts": [
    { "family": "Fern", "weight": "400", "file": "files/File/01hx…" },
    { "family": "Fern", "weight": "700", "file": "files/File/01hy…" }
  ],
  "tokens": { "font-heading": "Fern, Georgia, serif" }
}
```

`file` is `<app>/<Record>/<id>`: the record whose file it is, in whichever app keeps it. An app that offers themes can keep
their fonts too, on a record of its own. `weight` is one of 100 to 900, or two of them for a font that has all
between, and 400 if it is left out. The family's name is the theme's to choose, and is not one of the families that are there already. A
theme brings up to eight files of at most 1 MiB each, in any format that a browser reads (WOFF2 is the smallest).

The shell reads each file as the person who looks, and hands the bytes to every frame. So whoever may not read the
record, or looks when it is gone, sees the next family of the list; under Manage, Look, an admin is told. Nothing is fetched from outside the forge.

Quicksilver, Graticule and Ember are values of these same names and nothing more, in `BUILT_IN`: whatever one of them looks like,
a forge's own theme can. `e2e/bridge.mjs` has a forge write one that changes the shape of things and brings a font.

## What a page has besides

A page also has what follows from these and is not a theme's to say: `--space-1` to `--space-7` (1, 2, 3, 4, 6, 8
and 12 units), `--gap`, `--radius-full`, `--touch-target`, `--widget-height`, `--color-hover`, `--color-tint`, `--shadow-card`, `--shadow-sm`,
`--shadow-md`, `--shadow-lg`. `shell/js/theme.js` is the list itself; `shell/page.css` has the default values and
the classes built on them (`.panel`, `.label`, `.rows`, `.badge`, `.stat`, the controls).

A change that adds a name keeps the version. One that changes what a name means makes a new one, and a theme
written for another version is shown with a note. A name that is taken away because nothing is drawn from it any
more keeps the version too: `tick-size`, the size of the corner marks that panels no longer have, was one. A theme
that still says it is used, with a note that it names something this version does not have.

## Where a theme comes from

A forge's theme and a person's are names:

- `quicksilver`, `graticule`, `ember`: the ones that come with Quicksilver (`BUILT_IN` in `shell/js/theme.js`).
- `/<id>`, with no app before it: a theme that the forge itself keeps, in the `themes` of its `Forge` record, written
  under Manage, Look, Write a theme. An admin keeps one with `Forge.keep_theme { id, title, tokens }` and lets it
  go with `Forge.drop_theme { id }`; everyone in the forge reads them with the forge. A forge keeps up to eight,
  each with its JSON in up to 4000 characters, and they go when the forge does.
- `<app>/<id>`: a `Theme` record of an app of the forge. **An app offers themes by keeping records called `Theme`
  with a `title`, the JSON above as a string in `tokens`, and the status `Kept`**, readable by the forge's roles.
  [`apps/palette`](../apps/palette) is such an app, in 50 lines. Nothing else is needed: the shell lists them
  in the picker, and when the app is put away its themes are too.

An admin picks the forge's with the move `Forge.set_theme`, and anyone in the forge picks their own theme and
light, dark or as their device has it with `Forge.look`, which leaves whichever it is not given as it was. The forge's is under Manage, and a person's own in the
menu behind their name.

Two more ways lead to the same two moves:

- **The go-to list** (Ctrl or Cmd with K, or its button on the bar) takes a theme's name: type "ember", press
  Enter, and it is on for you where you are. Every theme there is to pick is found that way, and "This forge's
  theme" takes your own pick off again.
- **A page of the app that keeps a theme** puts it on with one press: `await quicksilver.look.wear(id)` for whoever is
  looking, and `quicksilver.look.wear(id, { forge: true })` for the whole forge, which the shell asks an admin about
  first and offers nobody else. `id` is the id of the app's own `Theme` record; a page wears no other app's.

## A theme is typed

A theme is data that anybody in a forge may have written, so it can say only what the names allow. The shell reads
it before any of it is shown (`compile` in `shell/js/theme.js`):

- Each value has to be of its name's kind: a colour is `#rrggbb`, a length a number in its range, a family one of
  a list (`FONTS`: those that come with Quicksilver, and common ones a device has) or one that the theme brings. There is no CSS, no `url()`, no
  `var()`, no picture and no address, so a theme loads nothing from outside the forge and reaches nothing but the look. A value that is
  not of its kind is left out, Graticule's is used, and the picker says what was left out.
- The floor holds: type is never under 12px, focus is never under 2px wide.
- Colours that are hard to tell apart are a warning, and no reason to refuse a theme. `PAIRS` lists what should be
  told apart: text and quiet text on every ground at 4.5 to 1, the main button's words on it, borders of controls,
  the focus ring and the mark at 3 to 1, in the light and in the dark. A theme that falls short is used as it is
  written, and wherever it is picked (Manage, Look; the menu behind your name) a note says which pairs are hard to
  read. `compile` answers with them in `hard`.

Whatever the theme, the shell keeps to itself where things are and in which order, every word it says, the drawing
of the mark and of each sign, which titles stand out over others, and what a button does. An app's own page may look like anything. The screens before a forge is known (setting up, an invite, a device link)
are always in the default theme, and so is the list of forges in the app (docs/client.md).

## Into the frames

A page is in a sandboxed frame with an origin of its own. The shell writes the theme into the page as it loads it,
so it starts right, and `bridge.js` takes each change as a message and sets the custom properties on the page
(`quicksilver.theme`, `quicksilver.onTheme(fn)` for what CSS cannot follow). Such a frame may not fetch a font from the
shell, so the shell hands it the bytes of the theme's own fonts, and of the families that come with Quicksilver. Those are Funnel Display,
Funnel Sans, Space Grotesk, IBM Plex Sans and IBM Plex Mono, each under the SIL Open Font License 1.1 (`shell/fonts/LICENSE-*.txt`).

After changing the default theme or the names, run `node scripts/theme-css.mjs`, which writes the defaults into
`shell/page.css`.
