// What `quicksilver app list` lists: the forges of an install and the apps in each, for whoever runs the server.
//
// It is read from the records on the disk and changes none of them, so it is the same whether Quicksilver runs or not. No
// token could ask the node for all of it: which apps are open to whom is for a forge's own people to read.
//
// The node does not say how it reads an app's rules. It keeps the digest of what it read, so the kernel's `admit`
// reads the same source the newest way, and another digest, or a refusal, says that the app is still read an older way.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { madeOf } from "../steward/steward.mjs";
import { SYSTEM, SYSTEM_TENANT, shareOf } from "../system/address.mjs";
import { kernel, short, Trouble } from "./install.mjs";

/** What `look` finds in a database of the records, which the node may be writing to. */
export function reading(file, look) {
  const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
  try { return look((sql, ...values) => db.prepare(sql).all(...values)); } finally { db.close(); }
}

/** The database of Quicksilver's own records in an install. */
export function ownRecords(install) {
  const own = join(install.data, "sql", SYSTEM_TENANT, `${SYSTEM}.db`);
  if (!existsSync(own)) throw new Trouble(`there are no records in ${short(install.data)}. Name the data folder with --data`);
  return own;
}

/** Which way an app's rules are read: `{ rules: "newest" | "older" }`, with `refused`, the kernel's words, if it would not take them the newest way. */
async function readingOf({ source, modules, digest }, bin) {
  const dir = mkdtempSync(join(tmpdir(), "quicksilver-apps-"));
  try {
    mkdirSync(join(dir, "app"));
    for (const [file, text] of Object.entries(modules)) {
      writeFileSync(join(dir, "app", file), file.endsWith(".wasm") ? Buffer.from(text, "base64") : text);
      // A source may name a module by its digest, and `admit` finds one by its file.
      source = source.replaceAll(createHash("sha256").update(text).digest("hex"), `@${file}`);
    }
    writeFileSync(join(dir, "app", "source"), source);
    const said = await new Promise((done, failed) => execFile(join(bin, "temper-blood"), ["admit", join(dir, "app", "source")], { encoding: "utf8", maxBuffer: 64e6 }, (error, out) => (error && error.code !== 1 ? failed(new Trouble(`the kernel could not read an app's rules: ${error.message}`)) : done(out))));
    const now = /^Bundle ([0-9a-f]+)$/m.exec(said)?.[1];
    if (now) return { rules: now === digest ? "newest" : "older" };
    return { rules: "older", refused: said.replace(/^NOT ADMITTED: /, "").replace(/\nrefused in \d+ ms\s*$/, "").trim() };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/**
 * Every forge of an install with its apps: `[{ id, name, people, apps: [{ name, title, version, from, open, guests, rules, refused? }] }]`.
 * `from` is "template" for a copy that is as its template made it, "changed template" for one that the forge changed since,
 * and "forge" for an app of its own. `open` is "members", "shared" (with so many `guests`), "public" or "away".
 */
export async function apps(install) {
  const own = ownRecords(install);
  const { bin } = kernel();
  const { forges, guests, allowed } = reading(own, (all) => ({
    forges: all('SELECT "id", "title", "members", "titles", "apps", "away", "made", "public_apps" FROM "Forge" WHERE "status" = \'Open\' ORDER BY "created", "id"')
      .map(({ id, ...fields }) => ({ id, ...Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, name === "title" ? value : JSON.parse(value)])) })),
    guests: new Map(all('SELECT "id", "people" FROM "Share"').map(({ id, people }) => [id, Object.keys(JSON.parse(people)).length])),
    allowed: all('SELECT "public_apps" FROM "Install"').some((one) => one.public_apps),
  }));
  return reading(join(install.data, "sql/_registry.db"), async (all) => {
    // Read whole before anything is waited for, since the database is closed then.
    const found = forges.map((forge) => ({ forge, there: all('SELECT "name", "version", "bundle_hash" AS "digest", "spec_source" AS "source", "modules", "surface" FROM "__temper_automatons" WHERE "tenant" = ? AND "deleted" = 0 AND "version" > 0 ORDER BY "name"', forge.id)
      .map((app) => ({ ...app, modules: JSON.parse(app.modules), pages: [...(app.surface === null ? [] : [{ name: "", body: app.surface }]), ...all('SELECT "page" AS "name", "title", "kind", "body" FROM "__surfaces" WHERE "tenant" = ? AND "name" = ?', forge.id, app.name)] })) }));
    const said = [];
    for (const { forge, there } of found) {
      const list = [];
      for (const app of there) {
        const made = forge.made[app.name];
        const from = made === undefined ? "forge" : JSON.stringify(madeOf(app.source, app.pages)) === made ? "template" : "changed template";
        const shared = guests.get(shareOf(forge.id, app.name)) ?? 0;
        const open = forge.away.includes(app.name) ? "away" : allowed && forge.public_apps.includes(app.name) ? "public" : shared ? "shared" : "members";
        list.push({ name: app.name, title: forge.titles[app.name] ?? null, version: app.version, from, open, guests: shared, ...await readingOf(app, bin) });
      }
      said.push({ id: forge.id, name: forge.title, people: Object.keys(forge.members).length, apps: list });
    }
    return said;
  });
}

/** Every forge of an install: `[{ id, name, people, apps, away }]`, where the last two are how many are in use and put away. */
export const forges = (install) => reading(ownRecords(install), (all) => all('SELECT "id", "title", "members", "apps", "away" FROM "Forge" WHERE "status" = \'Open\' ORDER BY "created", "id"'))
  .map(({ id, title, members, apps, away }) => ({ id, name: title, people: Object.keys(JSON.parse(members)).length, apps: JSON.parse(apps).length, away: JSON.parse(away).length }));

export function forgesLines(all) {
  if (!all.length) return ["There is no forge yet."];
  const rows = [["id", "name", "people", "apps", "put away"], ...all.map((one) => [one.id, one.name, one.people, one.apps, one.away].map(String))];
  const wide = rows[0].map((_, at) => Math.max(...rows.map((row) => row[at].length)));
  return rows.map((row) => row.map((cell, at) => cell.padEnd(wide[at])).join("  ").trimEnd());
}

const FROM = { template: "copy of a template", "changed template": "copy, changed here", forge: "the forge's own" };
const people = (n) => `${n} ${n === 1 ? "person" : "people"}`;
const openTo = ({ open, guests }) => ({ members: "members only", shared: `shared with ${people(guests)}`, public: "public", away: "nobody: put away" })[open];

export function appsLines(forges) {
  if (!forges.length) return ["There is no forge yet."];
  return forges.flatMap((forge, i) => {
    const rows = [["app", "version", "made from", "open to", "rules read"], ...forge.apps.map((app) => [app.name, String(app.version), FROM[app.from], openTo(app), app.rules === "newest" ? "the newest way" : "an OLDER way"])];
    const wide = rows[0].map((_, at) => Math.max(...rows.map((row) => row[at].length)));
    return [
      ...(i ? [""] : []), `${forge.id}  ${forge.name}, ${people(forge.people)}`,
      ...(forge.apps.length ? rows.map((row) => `  ${row.map((cell, at) => cell.padEnd(wide[at])).join("  ").trimEnd()}`) : ["  no apps"]),
      ...forge.apps.filter((app) => app.refused).map((app) => `  ${app.name} is refused the newest way: ${app.refused.split("\n")[0]}`),
    ];
  });
}
