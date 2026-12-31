// What the shell makes of a theme, whoever wrote it. No node is needed for these.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { drawings, markOf } from "../scripts/icons.mjs";
import { withDefaultTheme } from "../scripts/theme-css.mjs";
import { BUILT_IN, BUNDLED_FONTS, compile, contrast, DEFAULT, message, PAIRS, variables } from "../shell/js/theme.js";

const base = compile(BUILT_IN[DEFAULT]);
// What a theme leaves out is from here, whichever the default is.
const rest = compile(BUILT_IN.graticule);

test("every theme that comes with Quicksilver is taken whole, and can be read in the light and in the dark", () => {
  for (const [name, theme] of Object.entries(BUILT_IN)) {
    const made = compile(theme);
    assert.ok(made.ok, `${name}: ${made.problems.join(" ")}`);
    assert.deepEqual(made.problems, [], name);
    assert.deepEqual(made.hard, [], name);
    for (const scheme of [made.light, made.dark]) {
      for (const [a, b, least] of PAIRS) assert.ok(contrast(scheme[a], scheme[b]) >= least, `${name}: ${a} on ${b}`);
    }
  }
});

test("a theme says only what it changes, and the rest stays as it was when the default is another", () => {
  const made = compile({ title: "Mine", tokens: { "radius-md": "8px", "color-accent": "#0a7a5a" } });
  assert.ok(made.ok);
  assert.equal(made.light["radius-md"], "8px");
  assert.equal(made.dark["radius-md"], "8px", "what is not a colour is the same in both");
  assert.equal(made.light["color-accent"], "#0a7a5a");
  assert.equal(made.dark["color-accent"], rest.dark["color-accent"], "a colour in the dark is said for the dark");
  assert.equal(made.light["color-text"], rest.light["color-text"]);
});

test("a value that is not of its kind never reaches a screen", () => {
  const hostile = {
    "color-ground": "url(https://evil.example/x)",
    "color-surface": "#fff; background: url(//evil.example)",
    "color-text": "var(--color-surface)",
    "font-body": "Comic Sans MS, url(x)",
    "font-heading": "IBM Plex Sans\"; } body { display: none } x { y: \"",
    "radius-md": "9999px",
    "focus-width": "0",
    "type-label-size": "4px",
    "motion-easing": "steps(1)",
    "shadow-strength": "calc(1/0)",
    "space-unit": 4,
    "background-image": "url(https://evil.example/pixel)",
  };
  const made = compile({ tokens: hostile, dark: hostile });
  assert.ok(made.problems.length >= Object.keys(hostile).length, "each is said to be wrong");
  assert.deepEqual(made.light, rest.light);
  assert.deepEqual(made.dark, rest.dark);
  for (const value of Object.values(message(made, "system").vars)) assert.doesNotMatch(value, /url|evil|;|\}|display/);
  assert.equal(message(made, "sideways").mode, "system");
});

test("a theme whose words are hard to read is used all the same, and says which pairs are", () => {
  const faint = compile({ title: "Faint", tokens: { "color-muted": "#f8fafd", "radius-md": "8px" } });
  assert.ok(faint.ok);
  assert.equal(faint.title, "Faint");
  assert.equal(faint.light["color-muted"], "#f8fafd", "what it says is what is shown");
  assert.equal(faint.light["radius-md"], "8px");
  assert.deepEqual(faint.problems, [], "a colour that is hard to read is still a colour");
  // Quiet text is the same colour as the paper in the light, and was left alone in the dark.
  assert.ok(faint.hard.length > 0 && faint.hard.every((p) => p.scheme === "light" && p.ink === "color-muted"));
  const onPaper = faint.hard.find((p) => p.on === "color-surface");
  assert.equal(onPaper.contrast, 1);
  assert.ok(onPaper.contrast < onPaper.least);
  for (const p of faint.hard) assert.ok(PAIRS.some(([ink, on, least]) => ink === p.ink && on === p.on && least === p.least));
});

test("a name that came later is what the theme says for its elder, so that a theme from before it looks as it did", () => {
  const old = compile({ tokens: { "color-band": "#ddeeff", "font-mono": "Menlo, monospace" }, dark: { "color-band": "#112233" } });
  assert.deepEqual([old.light["color-head"], old.dark["color-head"]], ["#ddeeff", "#112233"]);
  assert.equal(old.light["font-figure"], old.light["font-mono"]);
  assert.equal(old.dark["font-figure"], old.light["font-mono"]);
  assert.equal(compile({ tokens: { "color-band": "#ddeeff", "color-head": "#ffffff" } }).light["color-head"], "#ffffff");
});

test("a theme brings font files by the records that keep them, and nothing else", () => {
  const file = "files/File/abc-1";
  const made = compile({ tokens: { "font-heading": "Fern, serif", "font-body": "FERN, Georgia" }, fonts: [{ family: "Fern", weight: "700", file }, { family: "Fern", file: "files/File/abc-2" }] });
  assert.deepEqual(made.problems, []);
  const [called] = made.files.map((font) => font.family);
  assert.deepEqual(made.files, [{ family: called, weight: "700", file }, { family: called, weight: "400", file: "files/File/abc-2" }]);
  assert.equal(made.light["font-heading"], `"${called}", serif`);
  assert.equal(made.light["font-body"], `"${called}", "Georgia"`);
  assert.deepEqual(compile({ tokens: made.light, dark: made.dark, fonts: made.fonts }).light, made.light, "what a browser kept of it is read as the same");
  assert.notEqual(compile({ fonts: [{ family: "Fern", file: "files/File/other" }] }).files[0].family, called, "another file is another family on a page");
  for (const wrong of [
    { family: "Georgia", file }, { family: "Fern;}", file }, { family: 'Fern"', file }, { family: "Fern", file: "https://example.invalid/x.woff2" },
    { family: "Fern", file: "files/../x" }, { family: "Fern", file, weight: "bold" }, null, "Fern",
  ]) {
    const no = compile({ tokens: { "font-body": "Fern, serif" }, fonts: [wrong] });
    assert.deepEqual([no.files, no.light["font-body"]], [[], rest.light["font-body"]], JSON.stringify(wrong));
    assert.ok(no.problems.length > 0);
  }
});

test("every icon is drawn from the one mark", () => {
  for (const [name, text] of Object.entries(drawings(markOf()))) assert.equal(readFileSync(new URL(`../${name}`, import.meta.url), "utf8"), text, `${name}: run \`node scripts/icons.mjs\``);
});

test("what is no theme at all is not one", () => {
  for (const junk of ["", "not json", "[]", "null", "x".repeat(9000)]) {
    const made = compile(junk);
    assert.equal(made.ok, false);
    assert.deepEqual(made.light, base.light);
  }
});

test("a family that comes with Quicksilver is named for the frames to be given, and others are the device's", () => {
  for (const theme of Object.values(BUILT_IN)) {
    const { fonts, vars } = message(compile(theme), "dark");
    for (const family of Object.keys(BUNDLED_FONTS)) assert.equal(fonts.includes(family), Object.values(vars).some((value) => value.includes(`"${family}"`)), family);
  }
  const plain = compile({ tokens: { "font-heading": "Georgia, serif", "font-body": "system-ui", "font-label": "system-ui", "font-mono": "Menlo, monospace" } });
  assert.deepEqual(message(plain, "light").fonts, []);
  assert.equal(variables(plain)["--font-heading"], '"Georgia", serif');
});

test("the stylesheet that pages start from has the default theme", () => {
  const css = readFileSync(new URL("../shell/page.css", import.meta.url), "utf8");
  assert.equal(withDefaultTheme(css), css, "run `node scripts/theme-css.mjs`");
});
