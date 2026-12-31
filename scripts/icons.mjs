// Draws every icon from the one mark, `shell/mark.svg`. To change the logo, change that file and run this:
//
//   node scripts/icons.mjs          write them
//   node scripts/icons.mjs --check  say whether the drawings are what would be written, and change nothing
//
// The mark is an `<svg>` with a viewBox that fits it closely. Whatever it has in `currentColor` is in the theme's own
// colour on the screens, and on an icon in what its `data-ink` says: one colour, or two that run into each other from
// the top left to the bottom right. `data-tile` is the colour under it there. The bar of the shell takes the mark from
// the same file (`scripts/shell.mjs`), so nothing else has a drawing of it.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SIDE = 1024;

/** The mark in the middle of a square of `SIDE`, `part` of it wide or high. */
function placed(mark, part) {
  const [, open, inside] = /^\s*<svg([^>]*)>([\s\S]*)<\/svg>\s*$/.exec(mark) ?? [];
  const said = (name) => new RegExp(`\\s${name}="([^"]*)"`).exec(open ?? "")?.[1];
  const [x, y, w, h] = (said("viewBox") ?? "").split(/[\s,]+/).map(Number);
  if (!(w > 0 && h > 0)) throw new Error("shell/mark.svg is an <svg> with a viewBox");
  const [from, to = from] = (said("data-ink") ?? "#ffffff").split(" ");
  const scale = (SIDE * part) / Math.max(w, h);
  const at = (n) => Math.round(n * 1000) / 1000;
  return {
    tile: said("data-tile") ?? "#000000",
    ink: `<linearGradient id="ink" x1="${x}" y1="${y}" x2="${x + w}" y2="${y + h}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`,
    drawn: `<g transform="translate(${at(SIDE / 2 - scale * (x + w / 2))} ${at(SIDE / 2 - scale * (y + h / 2))}) scale(${at(scale)})">${inside.replaceAll("currentColor", "url(#ink)").trim()}</g>`,
  };
}

const svg = (...lines) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIDE} ${SIDE}">\n${lines.map((line) => `  ${line}\n`).join("")}</svg>\n`;
const onTile = (mark, part, round) => {
  const { tile, ink, drawn } = placed(mark, part);
  return svg(`<defs>${ink}</defs>`, `<rect width="${SIDE}" height="${SIDE}"${round ? ` rx="${round}"` : ""} fill="${tile}"/>`, drawn);
};

/** The drawings by where they are kept, from the text of the mark. */
export function drawings(mark) {
  const mac = placed(mark, 0.52);
  return {
    "shell/icon.svg": onTile(mark, 0.645, 224),
    "shell/favicon.svg": onTile(mark, 0.76, 200),
    // An iPhone rounds the corners itself.
    "client/icon-ios.svg": onTile(mark, 0.645, 0),
    // A Mac's icon has room around it, and a shadow of its own.
    "client/icon-macos.svg": svg(
      `<defs>${mac.ink}<filter id="lift" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB"><feDropShadow dx="0" dy="10" stdDeviation="10" flood-color="#000" flood-opacity=".3"/></filter></defs>`,
      `<rect x="100" y="100" width="824" height="824" rx="185" fill="${mac.tile}" filter="url(#lift)"/>`,
      `<rect x="101.5" y="101.5" width="821" height="821" rx="183.5" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width="3"/>`,
      mac.drawn),
  };
}

/** The pictures of the web app: from which drawing, and how many pixels a side. */
const pictures = (mark) => {
  const all = drawings(mark);
  return {
    "shell/icon-192.png": [all["shell/icon.svg"], 192],
    "shell/icon-512.png": [all["shell/icon.svg"], 512],
    // A phone cuts this one to a shape of its own, which leaves the middle four fifths for certain.
    "shell/icon-maskable-512.png": [onTile(mark, 0.555, 0), 512],
    "shell/apple-touch-icon.png": [all["client/icon-ios.svg"], 180],
  };
};

export const markOf = () => readFileSync(join(root, "shell/mark.svg"), "utf8").trim();

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mark = markOf();
  const stale = Object.entries(drawings(mark)).filter(([name, text]) => { try { return readFileSync(join(root, name), "utf8") !== text; } catch { return true; } });
  if (process.argv[2] === "--check") {
    if (stale.length > 0) {
      console.error(`${stale.map(([name]) => name).join(", ")}: not drawn from shell/mark.svg. Run \`node scripts/icons.mjs\`.`);
      process.exit(1);
    }
  } else {
    for (const [name, text] of stale) writeFileSync(join(root, name), text);
    const { chromium } = await import("playwright");
    const browser = await chromium.launch();
    for (const [name, [text, side]] of Object.entries(pictures(mark))) {
      const page = await browser.newPage({ viewport: { width: side, height: side } });
      await page.setContent(`<style>body{margin:0}svg{display:block;width:${side}px;height:${side}px}</style>${text}`);
      writeFileSync(join(root, name), await page.screenshot({ omitBackground: true }));
      await page.close();
    }
    await browser.close();
  }
}
