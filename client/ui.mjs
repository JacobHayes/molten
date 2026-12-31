// Builds the client's own screen into `ui/`, which the app is made with: `src/list.js` and `src/list.css`, with the parts, styles and fonts
// that it has from the shell (`../shell`).
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// The server that the app offers to whoever has none yet. Without one, it only asks for an address.
const offered = process.env.QUICKSILVER_APP_SERVER || null;
if (offered && new URL(offered).origin !== offered) throw new Error(`QUICKSILVER_APP_SERVER takes a server's address alone, as in https://quicksilver.example.com, and not "${offered}"`);

const here = dirname(fileURLToPath(import.meta.url));
const to = join(here, "ui");
rmSync(to, { recursive: true, force: true });
mkdirSync(to);
await build({
  stdin: { contents: 'import "../shell/fonts/fonts.css"; import "../shell/shell.css"; import "./src/list.css"; import "./src/list.js";', resolveDir: here },
  outfile: join(to, "list.js"), bundle: true, format: "esm", minify: true, legalComments: "none", logLevel: "warning",
  define: { OFFERED_SERVER: JSON.stringify(offered) },
  target: ["chrome123", "safari17.5"], loader: { ".woff2": "file" }, assetNames: "fonts/[name]",
});
writeFileSync(join(to, "index.html"), `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>Forges</title>
<link rel="stylesheet" href="list.css">
<script type="module" src="list.js"></script>
</head>
<body><div id="app"></div></body>
</html>
`);
