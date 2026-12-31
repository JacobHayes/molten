// What the shell makes of a theme, whoever wrote it. No node is needed for these.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { withDefaultTheme } from "../scripts/theme-css.mjs";
import { BUILT_IN, compile, contrast, DEFAULT, message, PAIRS, variables } from "../shell/js/theme.js";

const base = compile(BUILT_IN[DEFAULT]);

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

test("a theme says only what it changes, and the rest is the default's", () => {
  const made = compile({ title: "Mine", tokens: { "radius-md": "8px", "color-accent": "#0a7a5a" } });
  assert.ok(made.ok);
  assert.equal(made.light["radius-md"], "8px");
  assert.equal(made.dark["radius-md"], "8px", "what is not a colour is the same in both");
  assert.equal(made.light["color-accent"], "#0a7a5a");
  assert.equal(made.dark["color-accent"], base.dark["color-accent"], "a colour in the dark is said for the dark");
  assert.equal(made.light["color-text"], base.light["color-text"]);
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
  assert.deepEqual(made.light, base.light);
  assert.deepEqual(made.dark, base.dark);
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

test("what is no theme at all is not one", () => {
  for (const junk of ["", "not json", "[]", "null", "x".repeat(9000)]) {
    const made = compile(junk);
    assert.equal(made.ok, false);
    assert.deepEqual(made.light, base.light);
  }
});

test("a family that comes with Quicksilver is named for the frames to be given, and others are the device's", () => {
  assert.deepEqual(message(base, "dark").fonts, ["Space Grotesk", "IBM Plex Sans", "IBM Plex Mono"]);
  const plain = compile({ tokens: { "font-heading": "Georgia, serif", "font-body": "system-ui", "font-label": "system-ui", "font-mono": "Menlo, monospace" } });
  assert.deepEqual(message(plain, "light").fonts, []);
  assert.equal(variables(plain)["--font-heading"], '"Georgia", serif');
});

test("the stylesheet that pages start from has the default theme", () => {
  const css = readFileSync(new URL("../shell/page.css", import.meta.url), "utf8");
  assert.equal(withDefaultTheme(css), css, "run `node scripts/theme-css.mjs`");
});
