// `quicksilver forge delete` and `person delete`. The steward deletes (`steward/removals.mjs`). This asks it, says what goes, and
// waits for it, so Quicksilver has to run.
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { OWN_AT_NODE } from "../system/address.mjs";
import { reading } from "./apps.mjs";
import { call, keyOf, mint, ownership, Trouble } from "./install.mjs";

// What the system may do, for as long as a deletion takes.
const asSystem = (install) => mint(keyOf(install), { subject: "quicksilver-setup", roles: ["system"], ttl: 3600 });

async function move(install, token, id, name, input = {}) {
  const said = await call(install.at.node, token, "POST", `${OWN_AT_NODE}/Removal('${id}')/App.${name}`, input);
  if (said.status !== 200) throw new Trouble(`nothing was deleted: ${said.body?.why ?? said.status}`);
}

/** What a deletion says once it is one of these, or after `ms` in which it was not. */
async function becomes(install, token, id, states, ms, late) {
  for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 200))) {
    const said = await call(install.at.node, token, "GET", `${OWN_AT_NODE}/Removal('${id}')`);
    if (said.status === 200 && states.includes(said.body.fields.status)) return said.body.fields;
    if (Date.now() > end) throw new Trouble(late);
  }
}

/** How many records and files the apps of a forge hold. The steward reads none of them, so they are counted on the disk. */
function heldBy(install, forge) {
  const apps = reading(join(install.data, "sql/_registry.db"), (all) => all('SELECT "name" FROM "__temper_automatons" WHERE "tenant" = ? AND "deleted" = 0 AND "version" > 0 ORDER BY "name"', forge));
  return apps.map(({ name }) => {
    const file = join(install.data, "sql", forge, `${name}.db`);
    if (!existsSync(file)) return { name, records: 0, files: 0 };
    return reading(file, (all) => {
      const tables = all("SELECT \"name\" FROM sqlite_master WHERE type = 'table'").map((table) => table.name);
      const count = (table) => all(`SELECT count(*) AS n FROM "${table.replaceAll('"', '""')}"`)[0].n;
      return { name, records: tables.filter((table) => !table.startsWith("__") && !table.startsWith("sqlite_")).reduce((sum, table) => sum + count(table), 0), files: tables.includes("__blobs") ? count("__blobs") : 0 };
    });
  });
}

/** Ask what deleting `{ forge }` or `{ person, with_forges }` comes to: `{ id, title, counts, forges, apps }`. Says why if it cannot be. */
export async function ask(install, { forge = "", person = null, with_forges }) {
  await ownership(install); // says it when nothing runs there
  const token = asSystem(install), id = randomBytes(12).toString("hex");
  await move(install, token, id, "ask", { forge, person, with_forges });
  const said = await becomes(install, token, id, ["Counted", "Refused"], 60_000, "nothing was deleted: the steward, which does it, did not answer. `quicksilver server logs steward` says why");
  if (said.status === "Refused") throw new Trouble(`nothing was deleted. ${said.why}${person && !with_forges && Object.keys(said.forges).length ? " (--with-forges deletes the forges that only they are in)" : ""}`);
  return { ...said, id, apps: Object.keys(said.forges).flatMap((one) => heldBy(install, one).map((app) => ({ forge: one, ...app }))) };
}

/** Go on with it, and wait until it is done. */
export async function agree(install, { id }) {
  const token = asSystem(install);
  await move(install, token, id, "agree");
  const said = await becomes(install, token, id, ["Done", "Refused"], 15 * 60_000, "it is not done yet. Quicksilver goes on with it, also after a restart. `quicksilver server logs steward` says how it goes");
  if (said.status === "Refused") throw new Trouble(`nothing was deleted. ${said.why}`);
}

// In the order they are said: one of it, and more.
const KINDS = {
  owner: ["place as an owner of the server"], passkeys: ["passkey", "passkeys"], logins: ["Tailscale login", "Tailscale logins"], links: ["sign-in link", "sign-in links"],
  memberships: ["place in a forge that stays", "places in forges that stay"], guest_of: ["app shared with them", "apps shared with them"], people: ["person in it", "people in it"],
  apps: ["app", "apps"], records: ["record in them", "records in them"], held: ["file in them", "files in them"], shares: ["app that is shared outside it", "apps that are shared outside them"], guests: ["guest of those", "guests of those"],
  agent_keys: ["agent key or grant", "agent keys and grants"], connections: ["model connection, with its key", "model connections, with their keys"], chats: ["chat", "chats"], runs: ["model run", "model runs"], files: ["file in chats", "files in chats"], feedback: ["piece of feedback", "pieces of feedback"],
};

/** All that goes, a line each. */
export function goes({ title, forge, person, forges, counts, apps }) {
  const sum = (what) => apps.reduce((n, app) => n + app[what], 0);
  const all = { ...counts, records: sum("records"), held: sum("files") };
  const lines = Object.entries(KINDS).filter(([kind]) => all[kind] > 0).map(([kind, [one, more]]) => `  ${String(all[kind]).padStart(7)} ${all[kind] === 1 ? one : more}`);
  return [
    `Deletes ${forge ? `the forge ${title} (${forge})` : `${title || "somebody with no name"} (${person})`}${person && Object.keys(forges).length ? `, and with them ${Object.entries(forges).map(([id, called]) => `the forge ${called} (${id})`).join(" and ")}` : ""}:`,
    ...(lines.length ? lines : ["  nothing else"]),
  ];
}
