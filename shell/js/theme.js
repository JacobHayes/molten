// Themes: what Quicksilver looks like, as data.
//
// A theme is a title, a set of named values (docs/themes.md has the list), and the font files of its own that it is
// written in, if it has any. It says nothing else: no CSS, no addresses, no pictures. Whatever a theme says is read here, each value by its kind, and a value that is not
// what its kind allows is left out in favour of Graticule's. So a theme from anywhere (a record that
// somebody in the forge wrote, or one that an app keeps) can be put on the shell and into every app's frame.
//
// The first half of this file has no browser in it, so that node reads it too.
import { FONT_FILES } from "./built.js";

/** The version of the list of names below. A theme says which one it was written for. */
export const CONTRACT = 1;

/** The families a theme may name. These come with Quicksilver, and the rest are whatever the device has. */
export const BUNDLED_FONTS = {
  "Funnel Display": [500, 600, 700],
  "Funnel Sans": [400, 500, 600, 700],
  "Space Grotesk": [500, 700],
  "IBM Plex Sans": [400, 500, 600, 700],
  "IBM Plex Mono": [400, 500, 600],
};
const GENERIC = ["system-ui", "ui-sans-serif", "ui-serif", "ui-monospace", "ui-rounded", "sans-serif", "serif", "monospace"];
const INSTALLED = [
  "Iowan Old Style", "Palatino Linotype", "Palatino", "Georgia", "Charter", "Times New Roman", "Optima", "Gill Sans",
  "Avenir Next", "Helvetica Neue", "Helvetica", "Arial", "Verdana", "Trebuchet MS", "Segoe UI", "Roboto",
  "SFMono-Regular", "Menlo", "Consolas", "Courier New",
];
export const FONTS = [...Object.keys(BUNDLED_FONTS), ...INSTALLED, ...GENERIC];
const fontByLower = new Map(FONTS.map((name) => [name.toLowerCase(), name]));

const EASINGS = { snap: "cubic-bezier(0.2, 0.7, 0, 1)", ease: "ease", linear: "linear" };

// ---- The kinds of value

const color = { kind: "color", read: (v) => (/^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null) };
const length = (unit, min, max) => ({
  kind: `${min}${unit} to ${max}${unit}`,
  read(v) {
    const m = /^(-?\d{1,4}(?:\.\d{1,3})?)([a-z]*)$/.exec(v);
    if (!m || (m[2] !== unit && !(m[2] === "" && Number(m[1]) === 0))) return null;
    const n = Number(m[1]);
    return n >= min && n <= max ? `${n}${unit}` : null;
  },
});
const number = (min, max) => ({
  kind: `${min} to ${max}`,
  read(v) {
    if (!/^\d{1,3}(\.\d{1,3})?$/.test(v)) return null;
    return Number(v) >= min && Number(v) <= max ? String(Number(v)) : null;
  },
});
// What it reads into is read again as itself, since what a browser wore last is kept as it was read.
const oneOf = (words, out = (w) => w) => ({ kind: words.join(" | "), read: (v) => (words.includes(v) ? out(v) : words.map(out).includes(v) ? v : null) });
const fonts = {
  kind: "font families",
  /** `own` is the families that the theme brings itself, in small letters, each with what it is called on a page. */
  read(v, own = new Map()) {
    const names = v.split(",").map((name) => name.trim().replace(/^["']|["']$/g, "")).map((name) => own.get(name.toLowerCase()) ?? fontByLower.get(name.toLowerCase()));
    if (names.length === 0 || names.length > 6 || names.some((name) => !name)) return null;
    return names.map((name) => (GENERIC.includes(name) ? name : `"${name}"`)).join(", ");
  },
};

const WORKING = { run: "working-run", pulse: "working-pulse", still: "working-still" }; // the names page.css moves them by

/** Every name of the contract: its kind, and for a colour that it has a value in the dark too. */
export const TOKENS = {
  // Colour roles. Neutrals first, from the ground up.
  "color-ground": color, // behind everything
  "color-surface": color, // paper: cards, rows, fields
  "color-sunken": color, // wells inside a frame
  "color-band": color, // a header band on paper, a pressed segment
  "color-head": color, // the header of a panel, a card or a table
  "color-head-text": color,
  "color-chrome": color, // the shell's own bars
  "color-text": color,
  "color-muted": color, // labels and secondary text
  "color-border": color, // hairlines inside a surface
  "color-edge": color, // the border of a card or a panel
  "color-frame": color, // the border of a control, a menu
  "color-accent": color, // state only: selected, focused, flagged
  "color-primary": color, // the fill of the one main button
  "color-on-primary": color,
  "color-brand": color, // quiet identity: the mark, the current tab
  "color-working": color, // what moves while something is at work
  "color-success": color,
  "color-warning": color,
  "color-error": color,
  // Type
  "font-heading": fonts,
  "font-body": fonts,
  "font-label": fonts,
  "font-mono": fonts,
  "font-figure": fonts, // a number worth a glance
  "type-base-size": length("px", 14, 20), // running prose
  "type-text-size": length("px", 13, 18), // rows, controls, everything else
  "type-label-size": length("px", 12, 14), // the floor: nothing is drawn smaller
  "type-line-height": number(1.3, 1.7),
  "type-letter-spacing": length("em", -0.02, 0.05),
  "type-heading-weight": oneOf(["400", "500", "600", "700", "800"]),
  "type-heading-case": oneOf(["uppercase", "none"]),
  "type-heading-spacing": length("em", -0.02, 0.1),
  "type-label-case": oneOf(["uppercase", "none"]),
  "type-label-spacing": length("em", 0, 0.12),
  // Density
  "space-unit": length("px", 3, 6), // --space-1 to --space-7 are 1, 2, 3, 4, 6, 8 and 12 of these
  "control-h": length("px", 28, 44),
  // Shape
  "radius-sm": length("px", 0, 16), // cards, panels, chips
  "radius-md": length("px", 0, 16), // buttons, fields
  "radius-lg": length("px", 0, 24), // sheets, dialogs
  "radius-count": length("px", 0, 16), // the little box of a count
  "border-width": length("px", 1, 2),
  "bar-line": number(0, 1), // how much of a border the controls of the bar have before they are pointed at
  "app-gap": length("px", 0, 24), // between the apps of a home. With none they are one sheet, ruled into cells
  "card-shadow": number(0, 3), // under a card or a panel that lies on the ground
  "shadow-strength": number(0, 3), // under what floats
  "icon-stroke": length("px", 1, 2.5), // the lines of a sign, on its grid of 16
  "icon-ends": oneOf(["round", "square"]),
  // Motion and focus
  "motion-duration": length("ms", 0, 400),
  "motion-easing": oneOf(Object.keys(EASINGS), (w) => EASINGS[w]),
  "working-style": oneOf(Object.keys(WORKING), (w) => WORKING[w]), // the line over something at work
  "working-line": length("px", 0, 4),
  "working-duration": length("ms", 600, 4000),
  "focus-width": length("px", 2, 4),
  "focus-offset": length("px", 0, 4),
};
const COLORS = Object.keys(TOKENS).filter((name) => TOKENS[name] === color);
/** The names that came later than the rest: a theme that does not say one has there what it says for its elder. */
const LIKE = { "color-head": "color-band", "color-head-text": "color-muted", "color-working": "color-accent", "font-figure": "font-mono" };

/** What should be told apart for the screen to be read easily: [one, another, least contrast]. */
const text = (ink) => ["color-ground", "color-surface", "color-sunken", "color-band", "color-chrome"].map((under) => [ink, under, 4.5]);
export const PAIRS = [
  ...text("color-text"), ...text("color-muted"),
  ["color-on-primary", "color-primary", 4.5],
  ...["color-error", "color-success", "color-warning"].flatMap((ink) => [[ink, "color-ground", 4.5], [ink, "color-surface", 4.5]]),
  ...["color-accent", "color-frame", "color-brand"].flatMap((mark) => [[mark, "color-ground", 3], [mark, "color-surface", 3]]),
  ["color-brand", "color-chrome", 3],
  ["color-head-text", "color-head", 4.5],
  ["color-working", "color-surface", 3],
  ["color-primary", "color-surface", 3],
];

const luminance = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);

/** WCAG's contrast of two `#rrggbb` colours, 1 to 21. */
export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// ---- The themes that come with Quicksilver

/** Quicksilver, the default: a precision instrument. Near-black ink on flat paper, ruled with hairlines, and one vapour blue for state. */
export const QUICKSILVER = {
  title: "Quicksilver",
  contract: CONTRACT,
  tokens: {
    "color-ground": "#f2f4f5", "color-surface": "#ffffff", "color-sunken": "#f7f8f9", "color-band": "#edf0f1",
    "color-head": "#ffffff", "color-head-text": "#0a0b0c", "color-chrome": "#fafbfb",
    "color-text": "#0a0b0c", "color-muted": "#545b60", "color-border": "#e4e8ea", "color-edge": "#ccd2d6", "color-frame": "#7c848a",
    "color-accent": "#0b7088", "color-primary": "#0f1112", "color-on-primary": "#ffffff", "color-brand": "#0f1112", "color-working": "#0a0b0c",
    "color-success": "#17694a", "color-warning": "#80500a", "color-error": "#a92b2b",
    "font-heading": "Funnel Display, ui-sans-serif, system-ui, sans-serif",
    "font-body": "Funnel Sans, ui-sans-serif, system-ui, sans-serif",
    "font-label": "Funnel Sans, ui-sans-serif, system-ui, sans-serif",
    "font-mono": "IBM Plex Mono, ui-monospace, monospace",
    "font-figure": "Funnel Display, ui-sans-serif, system-ui, sans-serif",
    "type-base-size": "16px", "type-text-size": "14px", "type-label-size": "12px", "type-line-height": "1.5", "type-letter-spacing": "0",
    "type-heading-weight": "600", "type-heading-case": "none", "type-heading-spacing": "0",
    "type-label-case": "none", "type-label-spacing": "0",
    "space-unit": "4px", "control-h": "32px",
    "radius-sm": "4px", "radius-md": "4px", "radius-lg": "6px", "radius-count": "4px", "border-width": "1px",
    "bar-line": "0", "app-gap": "0", "card-shadow": "0", "shadow-strength": "0.6", "icon-stroke": "1.25px", "icon-ends": "square",
    "motion-duration": "120ms", "motion-easing": "snap", "working-style": "run", "working-line": "1px", "working-duration": "1600ms",
    "focus-width": "2px", "focus-offset": "1px",
  },
  dark: {
    "color-ground": "#090a0b", "color-surface": "#111314", "color-sunken": "#0d0e0f", "color-band": "#1b1e20",
    "color-head": "#111314", "color-head-text": "#eef1f3", "color-chrome": "#0d0e0f",
    "color-text": "#eef1f3", "color-muted": "#9ea6ac", "color-border": "#212528", "color-edge": "#30353a", "color-frame": "#6f777e",
    "color-accent": "#6cc9dd", "color-primary": "#e6eaed", "color-on-primary": "#0a0b0c", "color-brand": "#e6eaed", "color-working": "#eef1f3",
    "color-success": "#5cc795", "color-warning": "#e2ab52", "color-error": "#f58a80",
  },
};

/**
 * Graticule, from Cairn: a measurement workspace. Cool paper, square panels, mono labels. What any theme leaves out is
 * from here, whichever theme is the default, so that a theme somebody wrote stays as it was when the default changes.
 */
export const GRATICULE = {
  title: "Graticule",
  contract: CONTRACT,
  tokens: {
    "color-ground": "#e6ecf2", "color-surface": "#f8fafd", "color-sunken": "#f0f4f8", "color-band": "#dbe2e9",
    "color-head": "#dbe2e9", "color-head-text": "#4b5a6a", "color-chrome": "#ced5dd",
    "color-text": "#060a0e", "color-muted": "#4b5a6a", "color-border": "#ced5dd", "color-edge": "#94a0ad", "color-frame": "#6d7c8c",
    "color-accent": "#2f6fff", "color-primary": "#1b2025", "color-on-primary": "#f8fafd", "color-brand": "#214f7c", "color-working": "#2f6fff",
    "color-success": "#1b7050", "color-warning": "#8a5608", "color-error": "#a82d26",
    "font-heading": "Space Grotesk, ui-sans-serif, system-ui, sans-serif",
    "font-body": "IBM Plex Sans, ui-sans-serif, system-ui, sans-serif",
    "font-label": "IBM Plex Mono, ui-monospace, monospace",
    "font-mono": "IBM Plex Mono, ui-monospace, monospace",
    "font-figure": "IBM Plex Mono, ui-monospace, monospace",
    "type-base-size": "17px", "type-text-size": "15px", "type-label-size": "12px", "type-line-height": "1.5", "type-letter-spacing": "0.01em",
    "type-heading-weight": "700", "type-heading-case": "uppercase", "type-heading-spacing": "0.02em",
    "type-label-case": "uppercase", "type-label-spacing": "0.08em",
    "space-unit": "4px", "control-h": "32px",
    "radius-sm": "0", "radius-md": "2px", "radius-lg": "4px", "radius-count": "16px", "border-width": "1px",
    "bar-line": "1", "app-gap": "16px", "card-shadow": "1", "shadow-strength": "1", "icon-stroke": "1.6px", "icon-ends": "round",
    "motion-duration": "180ms", "motion-easing": "snap", "working-style": "run", "working-line": "2px", "working-duration": "1600ms",
    "focus-width": "2px", "focus-offset": "1px",
  },
  dark: {
    "color-ground": "#181c21", "color-surface": "#22272d", "color-sunken": "#1b2025", "color-band": "#2d3238",
    "color-head": "#2d3238", "color-head-text": "#b5bfc9", "color-chrome": "#12171b",
    "color-text": "#f0f4f8", "color-muted": "#b5bfc9", "color-border": "#3a4047", "color-edge": "#4b5a6a", "color-frame": "#6d7c8c",
    "color-accent": "#2f6fff", "color-primary": "#f0f4f8", "color-on-primary": "#22272d", "color-brand": "#90bce9", "color-working": "#2f6fff",
    "color-success": "#45c08c", "color-warning": "#e0a23c", "color-error": "#f07a70",
  },
};

/** Ember: warm paper, round corners, a serif for titles and one ember for the main button. */
export const EMBER = {
  title: "Ember",
  contract: CONTRACT,
  tokens: {
    "color-ground": "#f5f0e8", "color-surface": "#fffdf9", "color-sunken": "#ece5d9", "color-band": "#f0e9dd",
    "color-head": "#f0e9dd", "color-head-text": "#62594c", "color-chrome": "#ece5d9",
    "color-text": "#1f1a14", "color-muted": "#62594c", "color-border": "#ddd3c3", "color-edge": "#d3c7b4", "color-frame": "#8f8371",
    "color-accent": "#c2410c", "color-primary": "#b93c0a", "color-on-primary": "#fffaf5", "color-brand": "#c2410c", "color-working": "#c2410c",
    "color-success": "#256a41", "color-warning": "#8a5200", "color-error": "#a4262c",
    "font-heading": "Iowan Old Style, Palatino Linotype, Georgia, ui-serif, serif",
    "font-body": "ui-sans-serif, system-ui, Segoe UI, sans-serif",
    "font-label": "ui-sans-serif, system-ui, Segoe UI, sans-serif",
    "font-mono": "ui-monospace, SFMono-Regular, Menlo, monospace",
    "font-figure": "Iowan Old Style, Palatino Linotype, Georgia, ui-serif, serif",
    "type-base-size": "17px", "type-text-size": "16px", "type-label-size": "13px", "type-line-height": "1.5", "type-letter-spacing": "0",
    "type-heading-weight": "600", "type-heading-case": "none", "type-heading-spacing": "-0.01em",
    "type-label-case": "none", "type-label-spacing": "0",
    "space-unit": "5px", "control-h": "38px",
    "radius-sm": "12px", "radius-md": "10px", "radius-lg": "16px", "radius-count": "16px", "border-width": "1px",
    "bar-line": "1", "app-gap": "20px", "card-shadow": "0", "shadow-strength": "0", "icon-stroke": "1.6px", "icon-ends": "round",
    "motion-duration": "220ms", "motion-easing": "ease", "working-style": "pulse", "working-line": "2px", "working-duration": "2400ms",
    "focus-width": "3px", "focus-offset": "2px",
  },
  dark: {
    "color-ground": "#14110e", "color-surface": "#1d1915", "color-sunken": "#100d0b", "color-band": "#27211b",
    "color-head": "#27211b", "color-head-text": "#a89b89", "color-chrome": "#100d0b",
    "color-text": "#f1e9dd", "color-muted": "#a89b89", "color-border": "#332b23", "color-edge": "#40362c", "color-frame": "#7d7161",
    "color-accent": "#ff7a45", "color-primary": "#ff7a45", "color-on-primary": "#1d0f07", "color-brand": "#ff7a45", "color-working": "#ff7a45",
    "color-success": "#6bcb8f", "color-warning": "#e3a94a", "color-error": "#ff8f8f",
  },
};

/** The themes that are always there, by the name a forge or a person picks them by. The first is the default. */
export const BUILT_IN = { quicksilver: QUICKSILVER, graticule: GRATICULE, ember: EMBER };
export const DEFAULT = "quicksilver";

// ---- Reading a theme

// A theme's own fonts are files that apps of the forge keep on their records, each named by `<app>/<Record>/<id>`. The
// shell reads one as the person who looks, as it reads any file of an app, so a theme still has no address in it.
const FAMILY = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/;
const FONT_FILE = /^[a-z0-9][a-z0-9_-]{0,63}\/[A-Z][A-Za-z0-9]{0,63}\/[A-Za-z0-9_.~-]{1,96}$/;
const WEIGHT = /^[1-9]00(?: [1-9]00)?$/;
const MOST_FONTS = 8;

/** A few letters for a text, the same ones each time. */
const short = (said) => [...said].reduce((n, c) => Math.imul(n ^ c.codePointAt(0), 16777619) >>> 0, 2166136261).toString(36);

/** Read a theme's `fonts` into its families by their names, and its files: `[{ family, weight, file }]`. */
function ownFonts(said, problems) {
  if (said === undefined) return { own: new Map(), files: [] };
  const good = (Array.isArray(said) ? said : [null]).filter((font) => typeof font?.family === "string" && FAMILY.test(font.family.trim()) && !fontByLower.has(font.family.trim().toLowerCase())
    && typeof font.file === "string" && FONT_FILE.test(font.file) && WEIGHT.test(String(font.weight ?? 400))).slice(0, MOST_FONTS)
    .map((font) => ({ family: font.family.trim(), weight: String(font.weight ?? 400), file: font.file }));
  if (!Array.isArray(said) || good.length < said.length) problems.push(`fonts should be up to ${MOST_FONTS} of { "family": a name of its own, "weight": "400" or "300 700", "file": "<app>/<Record>/<id>" }.`);
  // A page may have had another theme on before, with another file under the same name, and a page never lets go of a
  // font. So a family is called on a page after its files too.
  const own = new Map();
  for (const { family } of good) {
    const lower = family.toLowerCase();
    if (!own.has(lower)) own.set(lower, `${family} ${short(JSON.stringify(good.filter((f) => f.family.toLowerCase() === lower)))}`);
  }
  for (const called of [...own.values()]) own.set(called.toLowerCase(), called);
  return { own, files: good.map((font) => ({ ...font, family: own.get(font.family.toLowerCase()) })) };
}

/**
 * Read what may be a theme (an object, or its JSON) into `{ title, ok, light, dark, fonts, files, problems, hard }`: every name of
 * the contract with a value that its kind allows, in both schemes. What the theme leaves out, or says wrongly, is
 * Graticule's, and each wrong thing is said in `problems`. `ok` is false only for what is no theme at all, which is shown as the default.
 * `files` are the font files that it brings, and `fonts` is what it says of them, to be read again.
 *
 * `hard` lists the pairs of `PAIRS` that the theme leaves hard to tell apart, as
 * `{ scheme, ink, on, contrast, least }`. The theme is used all the same: whoever picks it is told.
 */
export function compile(source, title = "") {
  const problems = [];
  let theme = source;
  if (typeof source === "string") {
    try { theme = source.length > 8000 ? null : JSON.parse(source); } catch { theme = null; }
  }
  if (!theme || typeof theme !== "object" || Array.isArray(theme)) return { ...compile(BUILT_IN[DEFAULT]), title, ok: false, problems: ["This is not a theme."] };
  if (theme.contract !== undefined && theme.contract !== CONTRACT) problems.push(`It was written for version ${String(theme.contract).slice(0, 8)} of the names, and this is version ${CONTRACT}.`);

  const read = (from, name, scheme) => {
    const said = from?.[name];
    if (said === undefined) return null;
    const value = typeof said === "string" && said.length <= 120 ? TOKENS[name].read(said.trim(), own) : null;
    if (value === null) problems.push(`${name}${scheme} should be ${TOKENS[name].kind === "color" ? "a colour like #1b2025" : TOKENS[name].kind}.`);
    return value;
  };
  const { own, files } = ownFonts(theme.fonts, problems);
  const light = {}, dark = {};
  for (const name of Object.keys(TOKENS)) {
    light[name] = read(theme.tokens, name, "");
    dark[name] = COLORS.includes(name) ? read(theme.dark, name, " in the dark") : null;
  }
  for (const [values, from, rest] of [[light, theme.tokens, GRATICULE.tokens], [dark, theme.dark, { ...GRATICULE.tokens, ...GRATICULE.dark }]]) {
    // A theme that says the elder and not the younger has the elder's value for both, and one that says neither has Graticule's.
    for (const [name, elder] of Object.entries(LIKE)) if (from?.[name] === undefined) values[name] = values[elder];
    for (const name of Object.keys(TOKENS)) values[name] ??= TOKENS[name].read(rest[name]);
  }
  for (const name of Object.keys(TOKENS)) if (!COLORS.includes(name)) dark[name] = light[name];
  for (const from of [theme.tokens, theme.dark]) {
    const unknown = Object.keys(from ?? {}).filter((name) => !Object.hasOwn(TOKENS, name));
    if (unknown.length > 0) problems.push(`It names ${unknown.length === 1 ? "something" : "things"} this version does not have: ${unknown.slice(0, 4).map((n) => String(n).slice(0, 40)).join(", ")}.`);
  }
  const hard = [];
  for (const [scheme, values] of [["light", light], ["dark", dark]]) {
    for (const [ink, on, least] of PAIRS) {
      if (LIKE[ink] && LIKE[on] && [ink, on].every((name) => theme[scheme === "light" ? "tokens" : "dark"]?.[name] === undefined)) continue; // said of their elders
      const has = contrast(values[ink], values[on]);
      if (has < least) hard.push({ scheme, ink, on, contrast: Math.round(has * 10) / 10, least });
    }
  }
  return { title: String(theme.title ?? title).slice(0, 60), ok: true, light, dark, fonts: files.length > 0 ? theme.fonts : undefined, files, problems, hard };
}

/** A compiled theme as CSS custom properties, each holding both schemes: `{ "--color-ground": "light-dark(…, …)" }`. */
export function variables(compiled) {
  const vars = { "--theme-contract": String(CONTRACT) };
  for (const name of Object.keys(TOKENS)) {
    vars[`--${name}`] = compiled.light[name] === compiled.dark[name] ? compiled.light[name] : `light-dark(${compiled.light[name]}, ${compiled.dark[name]})`;
  }
  return vars;
}

/** The families of Quicksilver's own that a compiled theme uses. */
export function bundledIn(compiled) {
  const used = Object.keys(TOKENS).filter((name) => TOKENS[name] === fonts).map((name) => compiled.light[name]).join(",");
  return Object.keys(BUNDLED_FONTS).filter((family) => used.includes(`"${family}"`));
}

export const MODES = ["system", "light", "dark"];

/** What goes to a frame, and onto the shell itself: `{ contract, title, mode, vars, fonts, files }`. */
export function message(compiled, mode) {
  return { contract: CONTRACT, title: compiled.title, mode: MODES.includes(mode) ? mode : "system", vars: variables(compiled), fonts: bundledIn(compiled), files: compiled.files };
}

// ---- In the browser

/** Put a theme's message on a document. The bridge does the same in a frame, with what it is sent. */
export function apply(doc, said) {
  const root = doc.documentElement;
  for (const [name, value] of Object.entries(said.vars)) root.style.setProperty(name, value);
  root.dataset.mode = said.mode;
  root.style.colorScheme = said.mode === "system" ? "light dark" : said.mode;
}

const fontBytes = new Map(); // family -> Promise<[{ family, weight, data }]>

/**
 * The files of one of Quicksilver's own families, to hand to a frame. A frame has an origin of its own and may not
 * fetch a font from here, so it is given the bytes.
 */
export function bundledFont(family) {
  if (!Object.hasOwn(BUNDLED_FONTS, family)) return Promise.resolve([]);
  if (!fontBytes.has(family)) {
    const slug = family.toLowerCase().replace(/ /g, "-");
    fontBytes.set(family, Promise.all(BUNDLED_FONTS[family].map(async (weight) => {
      // After whatever else is on its way: a page reads in the next family until then.
      const answer = await fetch(new URL(FONT_FILES[`${slug}-latin-${weight}`], import.meta.url), { priority: "low" });
      if (!answer.ok) throw new Error(`no font ${slug} ${weight}`);
      return { family, weight, data: await answer.arrayBuffer() };
    })).catch(() => { fontBytes.delete(family); return []; }));
  }
  return fontBytes.get(family);
}
