// Builds the shell (`shell/`) into the folder that the gateway serves at `/apps/quicksilver/ui/`. `scripts/dev.mjs`
// does it at every start, into the data's own `shell` folder, so a change to the shell is on the screen after a
// restart.
//
//   index.html                   small: it names the two files below, and has in it what draws the frame of the
//                                screen, asks who this browser is, and looks for a newer one of itself
//                                (`js/early.js`, `early.css`). A browser opens it from what it has kept
//   assets/shell-<hash>.js       all of `js/main.js`, with the text of `bridge.js` and `chat-box.js` in it
//   public.html                  an app's page for people who are not signed in, which is all that they are sent
//   assets/public-<hash>.js      `js/public.js`, for that page
//   assets/sealing-<hash>.js     what seals a key (`system/sealing.mjs`), which is fetched when one is typed in
//   assets/shell-<hash>.css      `page.css` and `shell.css`, with the fonts' own rules
//   assets/<font>-<hash>.woff2   which are fetched as something is written in them
//   bridge.js, page.css, chat-box.js, vendor/, icons, quicksilver-machine.mjs   at fixed addresses, which app pages and people use
//
// The gateway has whatever is under `assets/` kept for good, so everything there is named after what is in it.
// Beside each text file is the same one packed (`.gz`), for a gateway that knows to send it.
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { BUILT_IN, compile, DEFAULT, variables } from "../shell/js/theme.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const from = join(root, "shell");
const TARGET = ["chrome123", "firefox120", "safari17.5"]; // the first with light-dark(), which every theme uses
/** Where `assets/shell-<hash>.css` stops being what an app's page has too. `js/frames.js` cuts it there. */
const CUT = "/*!page*/";
/** What the frame of the screen is written in, asked for before anything says it is needed. */
const FIRST_FONTS = ["funnel-sans-latin-400", "funnel-display-latin-600"];

export async function buildShell(to) {
  let esbuild;
  // `require`, so that NODE_PATH can say where it is in a checkout whose node_modules are another's.
  try { esbuild = createRequire(import.meta.url)("esbuild"); } catch { throw new Error("esbuild is not installed: run `quicksilver setup`"); }
  const mermaid = join(root, "node_modules/mermaid/dist/mermaid.min.js");
  if (!statSync(mermaid, { throwIfNoEntry: false })) throw new Error("mermaid is not installed: run `quicksilver setup`");

  const read = (path) => readFileSync(join(from, path), "utf8");
  const small = async (text, loader) => (await esbuild.transform(text, { loader, minify: true, target: TARGET, legalComments: "none" })).code.trim();
  rmSync(to, { recursive: true, force: true });
  mkdirSync(join(to, "assets"), { recursive: true });
  /** Keep a file under a name made from what is in it. */
  const asset = (name, bytes) => {
    const named = `${basename(name, extname(name))}-${createHash("sha256").update(bytes).digest("hex").slice(0, 10)}${extname(name)}`;
    writeFileSync(join(to, "assets", named), bytes);
    return named;
  };

  const fonts = Object.fromEntries(readdirSync(join(from, "fonts")).filter((f) => f.endsWith(".woff2")).map((f) => [f.slice(0, -".woff2".length), asset(f, readFileSync(join(from, "fonts", f)))]));
  const faces = (dir) => read("fonts/fonts.css").replace(/url\("([^"]+)\.woff2"\)/g, (_, name) => `url("${dir}${fonts[name]}")`);
  // The mark as it is in a page: what only the icons are drawn with stays in its file.
  const mark = read("mark.svg").trim().replace(/ (?:xmlns|data-\w+)="[^"]*"/g, "").replace("<svg", '<svg aria-hidden="true"');
  const page = await small(read("page.css"), "css");
  const bridge = await small(read("bridge.js"), "js");
  const chatBox = await small(read("chat-box.js"), "js");
  // What goes into a page's own HTML may not end the element it is put in.
  if (/<\/style/i.test(page) || /<\/script/i.test(bridge + chatBox)) throw new Error("page.css, bridge.js and chat-box.js are put into pages whole, and cannot have a closing tag in them");
  const css = asset("shell.css", `${page}${CUT}${await small(faces("") + read("shell.css").replace('@import "page.css";', ""), "css")}`);

  const { outputFiles: [seals] } = await esbuild.build({ entryPoints: [join(root, "system/sealing.mjs")], write: false, bundle: true, format: "esm", minify: true, target: TARGET, legalComments: "none" });
  const sealing = asset("sealing.js", Buffer.from(seals.contents));
  const bundled = async (name) => (await esbuild.build({
    entryPoints: [join(from, `js/${name}.js`)], outfile: join(to, `assets/${name}.js`), write: false,
    // What `js/sealing.js` asks for when it is needed, in place of its source.
    plugins: [{ name: "sealing", setup: (build) => build.onResolve({ filter: /\/system\/sealing\.mjs$/ }, () => ({ path: `./${sealing}`, external: true })) }],
    bundle: true, format: "esm", minify: true, target: TARGET, legalComments: "none",
    define: { __BRIDGE__: JSON.stringify(bridge), __CHAT_BOX__: JSON.stringify(chatBox), __FONTS__: JSON.stringify(fonts), __CUT__: JSON.stringify(CUT), __MARK__: JSON.stringify(mark) },
  })).outputFiles[0].contents;
  const { outputFiles: [early] } = await esbuild.build({ entryPoints: [join(from, "js/early.js")], write: false, bundle: true, format: "iife", minify: true, target: TARGET, legalComments: "none" });
  const js = asset("shell.js", Buffer.from(await bundled("main")));

  const look = compile(BUILT_IN[DEFAULT]);
  const theme = Object.entries(variables(look)).map(([name, value]) => `${name}:${value}`).join(";");
  const first = faces("assets/").match(/@font-face[^}]+}/g).filter((rule) => FIRST_FONTS.some((name) => rule.includes(fonts[name]))).join("");
  const fill = {
    mark,
    chromeLight: look.light["color-chrome"], chromeDark: look.dark["color-chrome"],
    css: `assets/${css}`, js: `assets/${js}`,
    preload: FIRST_FONTS.map((name) => `<link rel="preload" href="assets/${fonts[name]}" as="font" type="font/woff2" crossorigin>`).join("\n"),
    style: `:root{${theme}}${await small(first + read("early.css"), "css")}`,
    script: early.text.trim(),
    public: `assets/${asset("public.js", Buffer.from(await bundled("public")))}`,
  };
  // A script that a browser fetches again for a page it had kept is the one that the page was made with, or none.
  fill.integrity = `sha256-${createHash("sha256").update(readFileSync(join(to, "assets", js))).digest("base64")}`;
  const filled = (name) => read(name).replace(/\{\{(\w+)\}\}/g, (all, what) => fill[what] ?? all);
  const index = filled("index.html");
  writeFileSync(join(to, "index.html"), index.replace("{{build}}", createHash("sha256").update(index).digest("hex").slice(0, 16)));

  writeFileSync(join(to, "public.html"), filled("public.html"));
  writeFileSync(join(to, "bridge.js"), bridge);
  writeFileSync(join(to, "chat-box.js"), chatBox);
  writeFileSync(join(to, "page.css"), page);
  // The machine program as one file, with what it needs of Quicksilver in it.
  await esbuild.build({ entryPoints: [join(root, "machine/quicksilver-machine.mjs")], outfile: join(to, "quicksilver-machine.mjs"), bundle: true, platform: "node", format: "esm", target: "node22", legalComments: "inline", logLevel: "error" });
  for (const name of readdirSync(from).filter((f) => /\.(png|svg|webmanifest)$/.test(f))) cpSync(join(from, name), join(to, name));
  // The fonts' licence goes wherever they do.
  for (const name of readdirSync(join(from, "fonts")).filter((f) => f.startsWith("LICENSE"))) cpSync(join(from, "fonts", name), join(to, "fonts", name));
  // Mermaid draws the diagrams of the Agent app, in a frame of their own. The repository does not carry it.
  cpSync(mermaid, join(to, "vendor/mermaid.min.js"));

  for (const name of readdirSync(to, { recursive: true })) {
    if (/\.(html|js|mjs|css|svg|webmanifest)$/.test(name)) writeFileSync(join(to, `${name}.gz`), gzipSync(readFileSync(join(to, name)), { level: 9 }));
  }
  return to;
}
