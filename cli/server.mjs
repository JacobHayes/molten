// What whoever runs a server does for it as its owners do on their screens: list its forges, apps and people, say who is in a forge as
// what, and delete a forge or a person. Each is a read or a move of `quicksilver_system`, as on a screen, and here it is made with the
// role `system`, for which whoever can read the gateway's key may sign. So Quicksilver has to run.
import { randomBytes } from "node:crypto";
import { OWN_AT_NODE } from "../system/address.mjs";
import { appsOn, forgesOn, goes, peopleOn } from "../system/server.mjs";
import { call, keyOf, mint, ownership, rowsOf, table, Trouble } from "./install.mjs";

export const newId = () => randomBytes(12).toString("hex");

/** Make a move of a record of Quicksilver's own. Its fields after it. */
export async function move(install, record, id, name, input = {}) {
  const said = await call(install.at.node, mint(keyOf(install), { subject: "quicksilver-setup", roles: ["system"] }), "POST", `${OWN_AT_NODE}/${record}('${encodeURIComponent(id)}')/App.${name}`, input);
  if (said.status === 404) throw new Trouble(`nothing was changed: there is no ${record} ${id}`);
  if (said.status !== 200) throw new Trouble(`nothing was changed: ${said.body?.why ?? said.status}`);
  return said.body.fields;
}

// ---- What there is

/** The records that the lists are made of. Says it when nothing runs there. */
async function all(install, ...records) {
  const own = await ownership(install);
  const rows = await Promise.all(records.map((record) => rowsOf(install, record)));
  return { install: own, ...Object.fromEntries(records.map((record, i) => [{ Forge: "forges", Share: "shares", WayIn: "ways", Person: "persons" }[record], rows[i]])) };
}
export const forges = async (install) => forgesOn(await all(install, "Forge"));
export const apps = async (install) => appsOn(await all(install, "Forge", "Share"));
export const people = async (install) => peopleOn(await all(install, "Forge", "Share", "WayIn", "Person"));

/** Somebody by their id, so that nothing is made for a person who is not there. */
export async function somebody(install, id) {
  const found = (await people(install)).find((one) => one.id === id);
  if (!found) throw new Trouble(`there is nobody with the id ${id}. \`quicksilver person list\` lists them`);
  return found;
}

/** Who is in a forge: `[{ id, name, role }]`. */
export async function members(install, id) {
  const forge = (await all(install, "Forge")).forges.find((one) => one.id === id && one.fields.status === "Open");
  if (!forge) throw new Trouble(`there is no forge ${id}. \`quicksilver forge list\` lists them`);
  const { members, names } = forge.fields;
  return Object.entries(members).map(([who, role]) => ({ id: who, name: names[who], role })).sort((a, b) => a.name.localeCompare(b.name));
}

const counted = (n) => `${n} ${n === 1 ? "person" : "people"}`;

export const forgesLines = (all) => (all.length ? table([["id", "name", "people", "apps", "put away"], ...all.map((one) => [one.id, one.name, one.people, one.apps, one.away])]) : ["There is no forge yet."]);

const openTo = ({ open, guests }) => ({ members: "members only", shared: `shared with ${counted(guests)}`, public: "public", away: "nobody: put away" })[open];
export const appsLines = (forges) => (forges.length ? forges.flatMap((forge, i) => [
  ...(i ? [""] : []), `${forge.id}  ${forge.name}, ${counted(forge.people)}`,
  ...(forge.apps.length ? table([["app", "called", "open to"], ...forge.apps.map((app) => [app.name, app.title ?? "-", openTo(app)])]).map((line) => `  ${line}`) : ["  no apps"]),
]) : ["There is no forge yet."]);

export const membersLines = (all) => table([["id", "name", "role"], ...all.map((one) => [one.id, one.name, one.role])]);

const waysOf = ({ passkeys, tailscale }) => [
  ...(passkeys.count ? [`${passkeys.count} ${passkeys.count === 1 ? "passkey" : "passkeys"} at ${passkeys.hosts.join(" and ")}${passkeys.on ? "" : " (off)"}`] : []),
  ...(tailscale.linked ? [`Tailscale${tailscale.on ? "" : " (off)"}`] : []),
].join(", ") || "nothing";

export function peopleLines(all) {
  if (!all.length) return ["There is nobody yet."];
  const locked = all.filter((one) => !one.can_sign_in).length;
  return [
    ...table([["name", "id", "server", "forges", "guest of", "signs in with"], ...all.map((one) => [
      one.name ?? "(no name)", one.id, one.owner ? "owner" : "-", one.forges.map(({ name, role }) => `${name} (${role})`).join(", ") || "-",
      one.guest_of.map(({ forge, app }) => `${forge}/${app}`).join(", ") || "-", waysOf(one),
    ])]),
    ...(locked ? ["", `${locked} of ${all.length} could not sign in again without a link.`] : []),
  ];
}

// ---- Deleting. The steward does it (`steward/removals.mjs`): this asks it, says what goes, and waits for it.

/** What a deletion says once it is one of these, or after `ms` in which it was not. */
async function becomes(install, id, states, ms, late) {
  const token = mint(keyOf(install), { subject: "quicksilver-setup", roles: ["system"], ttl: 3600 });
  for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 200))) {
    const said = await call(install.at.node, token, "GET", `${OWN_AT_NODE}/Removal('${id}')`);
    if (said.status === 200 && states.includes(said.body.fields.status)) return said.body.fields;
    if (Date.now() > end) throw new Trouble(late);
  }
}

/** Ask what deleting `{ forge }` or `{ person, with_forges }` comes to: the `Removal`, with its `id`. Says why if it cannot be. */
export async function ask(install, { forge = "", person = null, with_forges }) {
  await ownership(install); // says it when nothing runs there
  const id = newId();
  await move(install, "Removal", id, "ask", { forge, person, with_forges });
  const said = await becomes(install, id, ["Counted", "Refused"], 60_000, "nothing was deleted: the steward, which does it, did not answer. `quicksilver server logs steward` says why");
  if (said.status === "Refused") throw new Trouble(`nothing was deleted. ${said.why}${person && !with_forges && Object.keys(said.forges).length ? " (--with-forges deletes the forges that only they are in)" : ""}`);
  return { ...said, id };
}

/** Go on with it, and wait until it is done. */
export async function agree(install, { id }) {
  await move(install, "Removal", id, "agree");
  const said = await becomes(install, id, ["Done", "Refused"], 15 * 60_000, "it is not done yet. Quicksilver goes on with it, also after a restart. `quicksilver server logs steward` says how it goes");
  if (said.status === "Refused") throw new Trouble(`nothing was deleted. ${said.why}`);
}

/** All that goes, a line each. */
export function goesLines(removal) {
  const { what, lines } = goes(removal);
  return [`Deletes ${what}:`, ...(lines.length ? lines.map(({ n, of }) => `  ${String(n).padStart(7)} ${of}`) : ["  nothing else"])];
}
