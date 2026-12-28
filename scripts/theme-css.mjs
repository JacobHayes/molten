// Writes the default theme into shell/page.css, between its two marks, from shell/js/theme.js. Run it after
// changing the default theme or the list of names:
//
//   node scripts/theme-css.mjs          write it
//   node scripts/theme-css.mjs --check  say whether what is written is what would be, and change nothing
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BUILT_IN, compile, DEFAULT, variables } from "../shell/js/theme.js";

const file = join(resolve(dirname(fileURLToPath(import.meta.url)), ".."), "shell/page.css");

/** `css` with the default theme between its marks. */
export function withDefaultTheme(css) {
  const lines = Object.entries(variables(compile(BUILT_IN[DEFAULT]))).map(([name, value]) => `  ${name}: ${value};`);
  return css.replace(/(\/\* theme:begin[^\n]*\n)[\s\S]*?(\/\* theme:end \*\/)/, (_, begin, end) => `${begin}:root {\n${lines.join("\n")}\n}\n${end}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const was = readFileSync(file, "utf8");
  const now = withDefaultTheme(was);
  if (process.argv[2] === "--check") {
    if (was !== now) {
      console.error("shell/page.css does not have the default theme of shell/js/theme.js. Run `node scripts/theme-css.mjs`.");
      process.exit(1);
    }
  } else if (was !== now) {
    writeFileSync(file, now);
  }
}
