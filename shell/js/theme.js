// Themes: what Quicksilver looks like, as data.
//
// A theme is a title and a set of named values (docs/themes.md has the list). It says nothing else: no CSS, no
// addresses, no pictures. Whatever a theme says is read here, each value by its kind, and a value that is not
// what its kind allows is left out in favour of the default theme's. So a theme from anywhere (a record that
// somebody in the forge wrote, or one that an app keeps) can be put on the shell and into every app's frame.
//
// The first half of this file has no browser in it, so that node reads it too.
import { FONT_FILES } from "./built.js";

/** The version of the list of names below. A theme says which one it was written for. */
export const CONTRACT = 1;

/** The families a theme may name. The first three come with Quicksilver, the rest are whatever the device has. */
export const BUNDLED_FONTS = {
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
    const m = /^(-?\d{1,3}(?:\.\d{1,3})?)([a-z]*)$/.exec(v);
    if (!m || (m[2] !== unit && !(m[2] === "" && Number(m[1]) === 0))) return null;
    const n = Number(m[1]);
    return n >= min && n <= max ? `${n}${n === 0 && unit !== "ms" ? "" : unit}` : null;
  },
});
const number = (min, max) => ({
  kind: `${min} to ${max}`,
  read(v) {
    if (!/^\d{1,3}(\.\d{1,3})?$/.test(v)) return null;
    return Number(v) >= min && Number(v) <= max ? String(Number(v)) : null;
  },
});
const oneOf = (words, out = (w) => w) => ({ kind: words.join(" | "), read: (v) => (words.includes(v) ? out(v) : null) });
const fonts = {
  kind: "font families",
  read(v) {
    const names = v.split(",").map((name) => fontByLower.get(name.trim().replace(/^["']|["']$/g, "").toLowerCase()));
    if (names.length === 0 || names.length > 6 || names.some((name) => !name)) return null;
    return names.map((name) => (GENERIC.includes(name) ? name : `"${name}"`)).join(", ");
  },
};

/** Every name of the contract: its kind, and for a colour that it has a value in the dark too. */
export const TOKENS = {
  // Colour roles. Neutrals first, from the ground up.
  "color-ground": color, // behind everything
  "color-surface": color, // paper: cards, rows, fields
  "color-sunken": color, // wells inside a frame
  "color-band": color, // a header band on paper, a pressed segment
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
  "color-success": color,
  "color-warning": color,
  "color-error": color,
  // Type
  "font-heading": fonts,
  "font-body": fonts,
  "font-label": fonts,
  "font-mono": fonts,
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
  "border-width": length("px", 1, 2),
  "shadow-strength": number(0, 3),
  // Motion and focus
  "motion-duration": length("ms", 0, 400),
  "motion-easing": oneOf(Object.keys(EASINGS), (w) => EASINGS[w]),
  "focus-width": length("px", 2, 4),
  "focus-offset": length("px", 0, 4),
};
const COLORS = Object.keys(TOKENS).filter((name) => TOKENS[name] === color);

/** What should be told apart for the screen to be read easily: [one, another, least contrast]. */
const text = (ink) => ["color-ground", "color-surface", "color-sunken", "color-band", "color-chrome"].map((under) => [ink, under, 4.5]);
export const PAIRS = [
  ...text("color-text"), ...text("color-muted"),
  ["color-on-primary", "color-primary", 4.5],
  ...["color-error", "color-success", "color-warning"].flatMap((ink) => [[ink, "color-ground", 4.5], [ink, "color-surface", 4.5]]),
  ...["color-accent", "color-frame", "color-brand"].flatMap((mark) => [[mark, "color-ground", 3], [mark, "color-surface", 3]]),
  ["color-brand", "color-chrome", 3],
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

/** Graticule, from Cairn: a measurement workspace. Cool paper, square panels, mono labels. */
export const GRATICULE = {
  title: "Graticule",
  contract: CONTRACT,
  tokens: {
    "color-ground": "#e6ecf2", "color-surface": "#f8fafd", "color-sunken": "#f0f4f8", "color-band": "#dbe2e9", "color-chrome": "#ced5dd",
    "color-text": "#060a0e", "color-muted": "#4b5a6a", "color-border": "#ced5dd", "color-edge": "#94a0ad", "color-frame": "#6d7c8c",
    "color-accent": "#2f6fff", "color-primary": "#1b2025", "color-on-primary": "#f8fafd", "color-brand": "#214f7c",
    "color-success": "#1b7050", "color-warning": "#8a5608", "color-error": "#a82d26",
    "font-heading": "Space Grotesk, ui-sans-serif, system-ui, sans-serif",
    "font-body": "IBM Plex Sans, ui-sans-serif, system-ui, sans-serif",
    "font-label": "IBM Plex Mono, ui-monospace, monospace",
    "font-mono": "IBM Plex Mono, ui-monospace, monospace",
    "type-base-size": "17px", "type-text-size": "15px", "type-label-size": "12px", "type-line-height": "1.5", "type-letter-spacing": "0.01em",
    "type-heading-weight": "700", "type-heading-case": "uppercase", "type-heading-spacing": "0.02em",
    "type-label-case": "uppercase", "type-label-spacing": "0.08em",
    "space-unit": "4px", "control-h": "32px",
    "radius-sm": "0", "radius-md": "2px", "radius-lg": "4px", "border-width": "1px", "shadow-strength": "1",
    "motion-duration": "180ms", "motion-easing": "snap", "focus-width": "2px", "focus-offset": "1px",
  },
  dark: {
    "color-ground": "#181c21", "color-surface": "#22272d", "color-sunken": "#1b2025", "color-band": "#2d3238", "color-chrome": "#12171b",
    "color-text": "#f0f4f8", "color-muted": "#b5bfc9", "color-border": "#3a4047", "color-edge": "#4b5a6a", "color-frame": "#6d7c8c",
    "color-accent": "#2f6fff", "color-primary": "#f0f4f8", "color-on-primary": "#22272d", "color-brand": "#90bce9",
    "color-success": "#45c08c", "color-warning": "#e0a23c", "color-error": "#f07a70",
  },
};

/** Ember: warm paper, round corners, a serif for titles and one ember for the main button. */
export const EMBER = {
  title: "Ember",
  contract: CONTRACT,
  tokens: {
    "color-ground": "#f5f0e8", "color-surface": "#fffdf9", "color-sunken": "#ece5d9", "color-band": "#f0e9dd", "color-chrome": "#ece5d9",
    "color-text": "#1f1a14", "color-muted": "#62594c", "color-border": "#ddd3c3", "color-edge": "#d3c7b4", "color-frame": "#8f8371",
    "color-accent": "#c2410c", "color-primary": "#b93c0a", "color-on-primary": "#fffaf5", "color-brand": "#c2410c",
    "color-success": "#256a41", "color-warning": "#8a5200", "color-error": "#a4262c",
    "font-heading": "Iowan Old Style, Palatino Linotype, Georgia, ui-serif, serif",
    "font-body": "ui-sans-serif, system-ui, Segoe UI, sans-serif",
    "font-label": "ui-sans-serif, system-ui, Segoe UI, sans-serif",
    "font-mono": "ui-monospace, SFMono-Regular, Menlo, monospace",
    "type-base-size": "17px", "type-text-size": "16px", "type-label-size": "13px", "type-line-height": "1.5", "type-letter-spacing": "0",
    "type-heading-weight": "600", "type-heading-case": "none", "type-heading-spacing": "-0.01em",
    "type-label-case": "none", "type-label-spacing": "0",
    "space-unit": "5px", "control-h": "38px",
    "radius-sm": "12px", "radius-md": "10px", "radius-lg": "16px", "border-width": "1px", "shadow-strength": "0",
    "motion-duration": "220ms", "motion-easing": "ease", "focus-width": "3px", "focus-offset": "2px",
  },
  dark: {
    "color-ground": "#14110e", "color-surface": "#1d1915", "color-sunken": "#100d0b", "color-band": "#27211b", "color-chrome": "#100d0b",
    "color-text": "#f1e9dd", "color-muted": "#a89b89", "color-border": "#332b23", "color-edge": "#40362c", "color-frame": "#7d7161",
    "color-accent": "#ff7a45", "color-primary": "#ff7a45", "color-on-primary": "#1d0f07", "color-brand": "#ff7a45",
    "color-success": "#6bcb8f", "color-warning": "#e3a94a", "color-error": "#ff8f8f",
  },
};

/** The themes that are always there, by the name a forge or a person picks them by. The first is the default. */
export const BUILT_IN = { graticule: GRATICULE, ember: EMBER };
export const DEFAULT = "graticule";

// ---- Reading a theme

/**
 * Read what may be a theme (an object, or its JSON) into `{ title, ok, light, dark, problems, hard }`: every name of
 * the contract with a value that its kind allows, in both schemes. What the theme leaves out, or says wrongly, is
 * the default theme's, and each wrong thing is said in `problems`. `ok` is false only for what is no theme at all.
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
  if (!theme || typeof theme !== "object" || Array.isArray(theme)) return { ...compile(GRATICULE), title, ok: false, problems: ["This is not a theme."] };
  if (theme.contract !== undefined && theme.contract !== CONTRACT) problems.push(`It was written for version ${String(theme.contract).slice(0, 8)} of the names, and this is version ${CONTRACT}.`);

  const read = (from, name, scheme) => {
    const said = from?.[name];
    if (said === undefined) return null;
    const value = typeof said === "string" && said.length <= 120 ? TOKENS[name].read(said.trim()) : null;
    if (value === null) problems.push(`${name}${scheme} should be ${TOKENS[name].kind === "color" ? "a colour like #1b2025" : TOKENS[name].kind}.`);
    return value;
  };
  const light = {}, dark = {};
  for (const name of Object.keys(TOKENS)) {
    light[name] = read(theme.tokens, name, "") ?? TOKENS[name].read(GRATICULE.tokens[name]);
    dark[name] = COLORS.includes(name) ? read(theme.dark, name, " in the dark") ?? TOKENS[name].read(GRATICULE.dark[name]) : light[name];
  }
  for (const from of [theme.tokens, theme.dark]) {
    const unknown = Object.keys(from ?? {}).filter((name) => !Object.hasOwn(TOKENS, name));
    if (unknown.length > 0) problems.push(`It names ${unknown.length === 1 ? "something" : "things"} this version does not have: ${unknown.slice(0, 4).map((n) => String(n).slice(0, 40)).join(", ")}.`);
  }
  const hard = [];
  for (const [scheme, values] of [["light", light], ["dark", dark]]) {
    for (const [ink, on, least] of PAIRS) {
      const has = contrast(values[ink], values[on]);
      if (has < least) hard.push({ scheme, ink, on, contrast: Math.round(has * 10) / 10, least });
    }
  }
  return { title: String(theme.title ?? title).slice(0, 60), ok: true, light, dark, problems, hard };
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
  const used = ["font-heading", "font-body", "font-label", "font-mono"].map((name) => compiled.light[name]).join(",");
  return Object.keys(BUNDLED_FONTS).filter((family) => used.includes(`"${family}"`));
}

export const MODES = ["system", "light", "dark"];

/** What goes to a frame, and onto the shell itself: `{ contract, title, mode, vars, fonts }`. */
export function message(compiled, mode) {
  return { contract: CONTRACT, title: compiled.title, mode: MODES.includes(mode) ? mode : "system", vars: variables(compiled), fonts: bundledIn(compiled) };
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
