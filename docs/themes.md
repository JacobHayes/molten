# Themes

What Quicksilver looks like is data. A theme is a title and a set of named values; a forge has one, and each person
may pick their own and whether it is light or dark. The shell and every app's page and widget are drawn from the
same names, so a theme changes all of them at once, while they are open.

The default is Graticule, after the design language of [Cairn](https://github.com/JacobHayes/cairn): cool paper,
square panels with a plain border, a grotesk for titles, mono labels, ink for the main button and the accent only
for what is selected or focused. It leaves out Cairn's corner marks around panels. Ember, the second that comes with
Quicksilver, is warm and round with a serif, to show that the names carry more than colour.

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
dark. Whatever a theme leaves out is Graticule's, so a theme says only what it changes. Each name is a CSS custom
property with `--` before it.

| Name | What it may be | Graticule (light / dark) |
| --- | --- | --- |
| `color-ground` | colour | #e6ecf2 / #181c21 |
| `color-surface` | colour | #f8fafd / #22272d |
| `color-sunken` | colour | #f0f4f8 / #1b2025 |
| `color-band` | colour | #dbe2e9 / #2d3238 |
| `color-chrome` | colour | #ced5dd / #12171b |
| `color-text` | colour | #060a0e / #f0f4f8 |
| `color-muted` | colour | #4b5a6a / #b5bfc9 |
| `color-border` | colour | #ced5dd / #3a4047 |
| `color-edge` | colour | #94a0ad / #4b5a6a |
| `color-frame` | colour | #6d7c8c |
| `color-accent` | colour | #2f6fff |
| `color-primary` | colour | #1b2025 / #f0f4f8 |
| `color-on-primary` | colour | #f8fafd / #22272d |
| `color-brand` | colour | #214f7c / #90bce9 |
| `color-success` | colour | #1b7050 / #45c08c |
| `color-warning` | colour | #8a5608 / #e0a23c |
| `color-error` | colour | #a82d26 / #f07a70 |
| `font-heading` | font families | Space Grotesk, ui-sans-serif, system-ui, sans-serif |
| `font-body` | font families | IBM Plex Sans, ui-sans-serif, system-ui, sans-serif |
| `font-label` | font families | IBM Plex Mono, ui-monospace, monospace |
| `font-mono` | font families | IBM Plex Mono, ui-monospace, monospace |
| `type-base-size` | 14px to 20px | 17px |
| `type-text-size` | 13px to 18px | 15px |
| `type-label-size` | 12px to 14px | 12px |
| `type-line-height` | 1.3 to 1.7 | 1.5 |
| `type-letter-spacing` | -0.02em to 0.05em | 0.01em |
| `type-heading-weight` | 400 \| 500 \| 600 \| 700 \| 800 | 700 |
| `type-heading-case` | uppercase \| none | uppercase |
| `type-heading-spacing` | -0.02em to 0.1em | 0.02em |
| `type-label-case` | uppercase \| none | uppercase |
| `type-label-spacing` | 0em to 0.12em | 0.08em |
| `space-unit` | 3px to 6px | 4px |
| `control-h` | 28px to 44px | 32px |
| `radius-sm` | 0px to 16px | 0 |
| `radius-md` | 0px to 16px | 2px |
| `radius-lg` | 0px to 24px | 4px |
| `border-width` | 1px to 2px | 1px |
| `shadow-strength` | 0 to 3 | 1 |
| `motion-duration` | 0ms to 400ms | 180ms |
| `motion-easing` | snap \| ease \| linear | snap |
| `focus-width` | 2px to 4px | 2px |
| `focus-offset` | 0px to 4px | 1px |

A page also has what follows from these and is not a theme's to say: `--space-1` to `--space-7` (1, 2, 3, 4, 6, 8
and 12 units), `--gap`, `--radius-full`, `--touch-target`, `--color-hover`, `--color-tint`, `--shadow-sm`,
`--shadow-md`, `--shadow-lg`. `shell/js/theme.js` is the list itself; `shell/page.css` has the default values and
the classes built on them (`.panel`, `.label`, `.rows`, `.badge`, `.stat`, the controls).

A change that adds a name keeps the version. One that changes what a name means makes a new one, and a theme
written for another version is shown with a note. A name that is taken away because nothing is drawn from it any
more keeps the version too: `tick-size`, the size of the corner marks that panels no longer have, was one. A theme
that still says it is used, with a note that it names something this version does not have.

## Where a theme comes from

A forge's theme and a person's are names:

- `graticule`, `ember`: the ones that come with Quicksilver (`BUILT_IN` in `shell/js/theme.js`).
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
  a list (`FONTS`: the three that come with Quicksilver, and common ones a device has). There is no CSS, no `url()`, no
  `var()`, no picture, so a theme loads nothing from anywhere and reaches nothing but the look. A value that is
  not of its kind is left out, the default's is used, and the picker says what was left out.
- The floor holds: type is never under 12px, focus is never under 2px wide.
- Colours that are hard to tell apart are a warning, and no reason to refuse a theme. `PAIRS` lists what should be
  told apart: text and quiet text on every ground at 4.5 to 1, the main button's words on it, borders of controls,
  the focus ring and the mark at 3 to 1, in the light and in the dark. A theme that falls short is used as it is
  written, and wherever it is picked (Manage, Look; the menu behind your name) a note says which pairs are hard to
  read. `compile` answers with them in `hard`.

Whatever the theme, the shell keeps to itself where things are and in which order, every word it says, the shape
of the mark, and what a button does. The screens before a forge is known (setting up, an invite, a device link)
are always in the default theme, and so is the list of forges in the app (docs/client.md).

## Into the frames

A page is in a sandboxed frame with an origin of its own. The shell writes the theme into the page as it loads it,
so it starts right, and `bridge.js` takes each change as a message and sets the custom properties on the page
(`quicksilver.theme`, `quicksilver.onTheme(fn)` for what CSS cannot follow). Such a frame may not fetch a font from the
shell, so the shell hands it the bytes of the families that come with Quicksilver. They are Space Grotesk, IBM Plex
Sans and IBM Plex Mono, each under the SIL Open Font License 1.1 (`shell/fonts/LICENSE-*.txt`).

After changing the default theme or the names, run `node scripts/theme-css.mjs`, which writes the defaults into
`shell/page.css`.
