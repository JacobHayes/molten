// What is on a server, for whoever looks after it: its forges, their apps and everybody there, and what goes when a forge or a
// person is deleted. The command (`cli/server.mjs`) and the screens (`shell/js/owners.js`, `removals.js`) read the same records of
// `quicksilver_system`, each by its own caller's rules, and say of them what is here. So does any program that asks the API.
//
// Records are rows as the node lists them: `{ id, fields }`.

const open = (forges) => forges.filter(({ fields }) => fields.status === "Open").sort((a, b) => a.fields.title.localeCompare(b.fields.title) || (a.id < b.id ? -1 : 1));
// The id of a share is `<forge>.<app>`, and no forge's id has a dot.
const placeOf = ({ id }) => ({ forge: id.slice(0, id.indexOf(".")), app: id.slice(id.indexOf(".") + 1) });

/** Every forge: `[{ id, name, people, apps, away }]`, where the last two are how many are in use and put away. */
export const forgesOn = ({ forges }) => open(forges).map(({ id, fields: { title, members, apps, away } }) => ({ id, name: title, people: Object.keys(members).length, apps: apps.length, away: away.length }));

/**
 * Every forge with its apps: `[{ id, name, people, apps: [{ name, title, open, guests }] }]`. `open` is "members", "shared" (with so
 * many `guests`), "public" or "away".
 */
export function appsOn({ install, forges, shares }) {
  const guests = new Map(shares.map(({ id, fields }) => [id, Object.keys(fields.people ?? {}).length]));
  return open(forges).map(({ id, fields: { title, members, apps, away, titles, public_apps: open = [] } }) => ({
    id, name: title, people: Object.keys(members).length,
    apps: [...apps, ...away].sort().map((name) => {
      const shared = guests.get(`${id}.${name}`) ?? 0;
      return { name, title: titles?.[name] ?? null, open: away.includes(name) ? "away" : install?.public_apps && open.includes(name) ? "public" : shared ? "shared" : "members", guests: shared };
    }),
  }));
}

/**
 * Everybody who is in a forge, is a guest of an app, owns the server or has a way in: `[{ id, name, names, owner, forges: [{ id, name,
 * role }], guest_of: [{ forge, app }], passkeys: { on, count, hosts }, tailscale: { on, linked }, can_sign_in }]`. `names` is all
 * that they are called in one place or another. `on` is whether the server takes that way now, and `can_sign_in` whether they
 * have one that it takes, without a link from somebody.
 */
export function peopleOn({ install, forges, shares, ways, persons }) {
  const takes = { passkeys: !!install?.passkeys, tailscale: (install?.proxies ?? []).length > 0 || !!install?.direct };
  const found = new Map();
  const person = (id, name) => {
    if (!found.has(id)) found.set(id, { id, name: null, names: [], owner: false, forges: [], guest_of: [], passkeys: { on: takes.passkeys, count: 0, hosts: [] }, tailscale: { on: takes.tailscale, linked: false } });
    const one = found.get(id);
    if (name && !one.names.includes(name)) one.names.push(name);
    return one;
  };
  for (const id of install?.owners ?? []) person(id).owner = true;
  for (const { id, fields: { title, members, names } } of open(forges)) for (const [who, role] of Object.entries(members)) person(who, names[who]).forges.push({ id, name: title, role });
  for (const share of shares) for (const who of Object.keys(share.fields.people ?? {})) person(who, share.fields.names?.[who]).guest_of.push(placeOf(share));
  // Nobody is told of a record that is erased, so who follows them still has the ways in of somebody who was deleted.
  const gone = new Set(persons.filter(({ fields }) => fields.status === "Gone").map(({ id }) => id));
  for (const { fields: { status, who, provider, host } } of ways) {
    if (status !== "Linked" || !who || gone.has(who)) continue;
    const one = person(who);
    if (provider === "tailscale") one.tailscale.linked = true;
    if (provider !== "passkey") continue;
    one.passkeys.count += 1;
    if (!one.passkeys.hosts.includes(host)) one.passkeys.hosts.push(host);
  }
  for (const { id, fields } of persons) if (!gone.has(id)) person(id, fields.name);
  return [...found.values()].map((one) => ({ ...one, name: one.names[0] ?? null, can_sign_in: (takes.passkeys && one.passkeys.count > 0) || (takes.tailscale && one.tailscale.linked) }));
}

// In the order they are said: one of it, and more.
const KINDS = {
  owner: ["place as an owner of the server"], passkeys: ["passkey", "passkeys"], logins: ["Tailscale login", "Tailscale logins"], links: ["sign-in link", "sign-in links"],
  memberships: ["place in a forge that stays", "places in forges that stay"], guest_of: ["app shared with them", "apps shared with them"], people: ["person in it", "people in it"],
  apps: ["app", "apps"], records: ["record in the apps", "records in the apps"], app_files: ["file in the apps", "files in the apps"], shares: ["app that is shared outside it", "apps that are shared outside them"], guests: ["guest of those", "guests of those"],
  agent_keys: ["agent key or grant", "agent keys and grants"], connections: ["model connection, with its key", "model connections, with their keys"], chats: ["chat", "chats"], runs: ["model run", "model runs"], files: ["file in chats", "files in chats"], feedback: ["piece of feedback", "pieces of feedback"],
};

/** What a counted `Removal` takes: `{ what, lines: [{ n, of }], word }`. `word` is what somebody types to agree to it. */
export function goes({ title, forge, person, forges, counts }) {
  const named = (id, called) => `the forge ${called} (${id})`;
  const along = person ? Object.entries(forges).map(([id, called]) => named(id, called)) : [];
  return {
    what: `${forge ? named(forge, title) : title ? `${title} (${person})` : person}${along.length ? `, and with them ${along.join(" and ")}` : ""}`,
    lines: Object.entries(KINDS).filter(([kind]) => counts[kind] > 0).map(([kind, [one, more]]) => ({ n: counts[kind], of: counts[kind] === 1 ? one : more })),
    word: (title || person || forge).trim(),
  };
}
