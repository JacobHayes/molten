// How long a search takes, through a real node and gateway, by how many records there are and how long their texts are.
//
//   node e2e/search-speed.mjs            # 1,000, 20,000 and 100,000 records of each kind: about half an hour, 3 GB
//   QUICKSILVER_SPEED_SIZES=1000 node e2e/search-speed.mjs
//
// It is a measurement and no check: it prints a table and fails only if something is not answered. QUICKSILVER_E2E_PORT
// is the first of four ports. `cold` is the first search after everything was started again with the files out of
// memory.
import { execFileSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { atForge } from "../system/address.mjs";
import { file, forgeIn, open, root, start } from "./lib.mjs";

const port = Number(process.env.QUICKSILVER_E2E_PORT ?? 18050);
const sizes = (process.env.QUICKSILVER_SPEED_SIZES ?? "1000,20000,100000").split(",").map(Number);
const colds = Number(process.env.QUICKSILVER_SPEED_COLD ?? 5);

// ---- Texts with the words of real ones, as often as they are there, from the same seed each time

let seed = 7;
const random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
const vocabulary = readdirSync(join(root, "docs")).filter((name) => name.endsWith(".md")).flatMap((name) => file(`docs/${name}`).match(/[A-Za-z][a-z']+[,.]?/g) ?? []);
function text(bytes) {
  let said = "";
  while (said.length < bytes) said += `${vocabulary[Math.floor(random() * vocabulary.length)]} `;
  return said.slice(0, bytes).trim() || "note";
}
const short = () => 50 + Math.floor(random() * 251);
/** Half of them are under 2 KB, one in ten over 6 KB, and none over 20. */
const note = () => Math.min(20_000, Math.max(80, Math.round(2_000 * Math.exp(0.9 * normal()))));
const several = Array.from({ length: 8 }, (_, i) => `team${i}`);
/** What there is to search: the apps that hold it, and how long the text of record `i` is. */
const kinds = {
  short: { apps: ["short"], long: short },
  notes: { apps: ["long"], long: note },
  // 300 documents of 20 KB, however many the others are.
  mixed: { apps: ["mixed"], long: (i) => (i % 100 < 30 && i < 1000 ? 20_000 : random() < 0.8 ? short() : note()) },
  "8 apps": { apps: several, long: (i) => (i % 8 < 5 ? short() : note()) },
};
const asked = {
  "in no record": "zyxwvu",
  "in one record": "seldomword",
  "in most records": "the",
  "two words, common": "the app",
  "two letters, common": "th",
  "two letters, only inside words": "ld",
};

const up = await start(port);
try {
  const ada = await up.person();
  await ada.goto(up.stack.ownerLink);
  await ada.getByLabel("Your name").fill("Ada");
  await ada.getByLabel("Your first forge").fill("Library");
  await ada.getByRole("button", { name: "Set up" }).click();
  await ada.locator(".person", { hasText: "Ada" }).waitFor();
  const forge = forgeIn(ada);
  const me = await ada.evaluate(async () => (await (await fetch("/auth/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).json()).subject);
  const names = Object.values(kinds).flatMap((kind) => kind.apps);
  for (const name of names) await up.deploy({ forge, source: file("templates/notes/notes.blood"), name, main: "<!doctype html>" });
  await open(ada);
  for (const name of names) await ada.locator(`[data-app="${name}"]`).waitFor({ timeout: 60_000 });

  const token = () => ada.evaluate(async (tenant) => (await (await fetch("/auth/token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tenant, read_only: true }) })).json()).token, forge);
  let bearer;
  const search = async (apps, q, each = 5) => {
    const from = performance.now();
    const answer = await fetch(`${up.stack.url.gateway}${atForge(forge)}/search?${new URLSearchParams({ q, apps: apps.join(","), each, top: 200 })}`, { headers: { Authorization: `Bearer ${bearer}` } });
    const said = await answer.json();
    if (answer.status !== 200) throw new Error(`${answer.status} ${JSON.stringify(said)}`);
    return { ms: performance.now() - from, hits: said.hits.length, unread: said.unread };
  };
  /** Every app, as many requests as that takes. */
  const whole = async (apps, q) => {
    const from = performance.now();
    let hits = 0, answers = 0, longest = 0;
    for (let left = apps; left.length > 0;) {
      const said = await search(left, q);
      hits += said.hits; answers += 1; longest = Math.max(longest, said.ms); left = said.unread;
    }
    return { ms: performance.now() - from, hits, answers, longest };
  };
  const at = (list, part) => list.toSorted((a, b) => a - b)[Math.min(list.length - 1, Math.ceil(list.length * part) - 1)];
  const said = (ms) => (ms < 10 ? ms.toFixed(1) : String(Math.round(ms)));

  console.log("| Records | Texts | MB of text | Words asked for | Hits shown | Median ms | p95 ms | Longest single answer ms | Over 50 ms |");
  console.log("|---|---|---|---|---|---|---|---|---|");
  const written = Object.fromEntries(Object.keys(kinds).map((kind) => [kind, { count: 0, bytes: 0 }]));
  for (const size of sizes) {
    const writer = up.stack.token({ subject: me, tenant: forge, roles: ["admin"], ttl: 7200 });
    const begun = Date.now();
    for (const [kind, { apps, long }] of Object.entries(kinds)) {
      const so = written[kind];
      while (so.count < size) {
        await Promise.all(Array.from({ length: Math.min(32, size - so.count) }, async (_, k) => {
          const i = so.count + k;
          const title = text(20 + Math.floor(random() * 40));
          const body = i === 517 ? `${text(long(i) - 11)} seldomword` : text(long(i));
          so.bytes += title.length + body.length;
          const answer = await up.node(writer, "POST", `/tenants/${forge}/automatons/${apps[i % apps.length]}/tdata/Note('n${i}')/App.write`, { title, body });
          if (answer.status !== 200) throw new Error(`${answer.status} ${JSON.stringify(answer.body)}`);
        }));
        so.count = Math.min(size, so.count + 32);
      }
    }
    console.error(`written up to ${size} of each in ${Math.round((Date.now() - begun) / 1000)} s`);
    const row = (kind, words, all, how = "") => {
      const ms = all.map((one) => one.ms);
      console.log(`| ${size.toLocaleString("en")} | ${kind} | ${(written[kind].bytes / 1e6).toFixed(1)} | ${words}${how} | ${all[0].hits} | ${said(at(ms, 0.5))} | ${said(at(ms, 0.95))} | ${said(Math.max(...all.map((one) => one.longest)))} | ${at(ms, 0.95) > 50 ? (at(ms, 0.5) > 50 ? "yes" : "p95") : ""} |`);
    };
    for (const [kind, { apps }] of Object.entries(kinds)) {
      bearer = await token();
      for (const [words, q] of Object.entries(asked)) {
        await whole(apps, q);
        const all = [];
        for (const until = Date.now() + 8_000; all.length < 40 && (all.length < 10 || Date.now() < until);) all.push(await whole(apps, q));
        row(kind, words, all);
      }
      if (apps.length === 1) continue;
      // Each app by itself, four at a time, as the shell asks.
      const first = [], last = [];
      for (let n = 0; n < 30; n++) {
        const from = performance.now();
        const waiting = [...apps], came = [];
        await Promise.all(Array.from({ length: 4 }, async () => { for (let app; (app = waiting.shift());) { const one = await search([app], asked["in no record"]); came.push({ at: performance.now() - from, ...one }); } }));
        first.push({ ms: came[0].at, hits: 0, longest: came[0].ms });
        last.push({ ms: came.at(-1).at, hits: 0, longest: Math.max(...came.map((one) => one.ms)) });
      }
      row(kind, "in no record", first, ", an app at a time: the first answer");
      row(kind, "in no record", last, ", an app at a time: the last answer");
    }
    const cold = Object.fromEntries(Object.keys(kinds).map((kind) => [kind, []]));
    for (let n = 0; n < colds; n++) {
      await up.restart(() => {
        execFileSync("sync");
        execFileSync("/usr/bin/python3", ["-c", "import os,sys\nfor d,_,fs in os.walk(sys.argv[1]):\n  for f in fs:\n    p=os.path.join(d,f)\n    if os.path.isfile(p):\n      h=os.open(p,os.O_RDONLY); os.posix_fadvise(h,0,0,os.POSIX_FADV_DONTNEED); os.close(h)", up.data]);
      });
      bearer = await token();
      for (const [kind, { apps }] of Object.entries(kinds)) cold[kind].push(await whole(apps, asked["in one record"]));
    }
    for (const kind of Object.keys(kinds)) if (cold[kind].length > 0) row(kind, "in one record", cold[kind], ", cold");
    const kept = readdirSync(up.data, { recursive: true }).reduce((sum, name) => { try { return sum + statSync(join(up.data, name)).size; } catch { return sum; } }, 0);
    console.error(`${(kept / 1e6).toFixed(0)} MB on disk`);
  }
} finally {
  await up.stop();
}
