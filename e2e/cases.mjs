// The cases of an end-to-end script, so that one of them can be run by itself while it is worked on:
//
//   node e2e/search.mjs                                  all of them, in the order they are written
//   QUICKSILVER_ONLY="on a phone" node e2e/search.mjs         those with these words in their name, and what they stand on
//
// `base` is what every later case stands on, `part` stands on the bases alone, and `then` goes on from the case before
// it. `run` runs them, which is after a script has named them all.
//
// What failed is left in `.quicksilver/e2e/<script>/`: a picture of every page, what each of them logged and threw, and
// what the stack's programs logged. GitHub keeps it with the run, since what fails once in many runs is only to be read there.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { clean } from "../cli/logs.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const left = join(root, ".quicksilver/e2e", relative(root, resolve(process.argv[1] ?? "script")).replace(/\.mjs$/, "").replaceAll("/", "-"));
const shown = [];
/** Say where a failure can be seen: `of` answers with the `browser` and the folder of the `logs`, either once there is one. */
export const seenIn = (of) => { shown.push(of); };

async function leave(name, error) {
  mkdirSync(left, { recursive: true });
  const lines = [`${name}\n${error?.stack ?? error}\n`];
  const pages = [];
  for (const { browser, logs } of shown.map((of) => of())) {
    pages.push(...(browser?.contexts() ?? []).flatMap((context) => context.pages()));
    if (logs) try { for (const log of readdirSync(logs)) writeFileSync(join(left, log), clean(readFileSync(join(logs, log), "utf8"))); } catch (why) { lines.push(`no logs: ${why.message}`); }
  }
  lines.push(...await Promise.all(pages.map(async (page, i) => {
    const said = [`page-${i}: ${page.url()}`];
    // Told to stop, a script has five seconds.
    await page.screenshot({ path: join(left, `page-${i}.png`), fullPage: true, timeout: 3000 }).catch((why) => said.push(`  no picture: ${why.message}`));
    said.push(...(await page.pageErrors().catch(() => [])).map((threw) => `  threw ${threw.stack ?? threw}`));
    said.push(...(await page.consoleMessages().catch(() => [])).map((message) => `  ${message.type()}: ${message.text()}`));
    return said.join("\n");
  })));
  writeFileSync(join(left, "failure.txt"), clean(`${lines.join("\n")}\n`));
  console.error(`What was on the screens, and the logs, are in ${left}`);
}

export function cases() {
  const all = [];
  const add = (kind) => (name, does) => { all.push({ kind, name, does }); };
  return {
    base: add("base"), part: add("part"), then: add("then"),
    async run(only = process.env.QUICKSILVER_ONLY ?? "") {
      const meant = all.filter(({ name }) => name.toLowerCase().includes(only.toLowerCase()));
      if (!meant.length) throw new Error(`no case has "${only}" in its name. There are:\n  ${all.map(({ name }) => name).join("\n  ")}`);
      const wanted = new Set(meant);
      for (const one of meant) for (let i = all.indexOf(one); all[i].kind === "then"; i--) wanted.add(all[i - 1]);
      // What takes too long is told to stop: the case that it is in fails, and the script clears up after itself.
      const stopped = new Promise((_, fail) => { process.once("SIGTERM", () => fail(new Error("it was told to stop"))); });
      stopped.catch(() => {});
      rmSync(left, { recursive: true, force: true });
      const last = all.findLastIndex((one) => wanted.has(one));
      for (const one of all.slice(0, last + 1)) {
        if (one.kind !== "base" && !wanted.has(one)) continue;
        const began = Date.now();
        try { await Promise.race([one.does(), stopped]); } catch (error) {
          console.error(`FAILED  ${one.name}`);
          await leave(one.name, error).catch((why) => console.error(`Nothing of it could be kept: ${why.message}`));
          throw error;
        }
        console.log(`ok  ${((Date.now() - began) / 1000).toFixed(1).padStart(5)} s  ${one.name}`);
      }
    },
  };
}
