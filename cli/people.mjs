// What `quicksilver person list` lists: everybody on an install, for whoever runs the server.
//
// It is read from the records on the disk as `quicksilver app list` is (`apps.mjs`). Of a way to sign in it says that there
// is one and where it is good, and never the login, the key or what a device is called.
import { ownRecords, reading } from "./apps.mjs";

/**
 * Everybody who is in a forge, is a guest of an app, owns the server or has a way in: `[{ id, name, owner, forges: [{ id, name, role }],
 * guest_of: [{ forge, app }], passkeys: { on, count, hosts }, tailscale: { on, linked }, can_sign_in }]`. `on` is whether the
 * server takes that way now, and `can_sign_in` whether they have one that it takes, without a link from somebody.
 */
export function people(install) {
  const { server, forges, shares, ways, known } = reading(ownRecords(install), (all) => ({
    server: all('SELECT "owners", "passkeys", "proxies", "direct" FROM "Install"')[0],
    forges: all('SELECT "id", "title", "members", "names" FROM "Forge" WHERE "status" = \'Open\' ORDER BY "created", "id"'),
    shares: all('SELECT "forge", "app", "people", "names" FROM "Share" ORDER BY "created", "id"'),
    ways: all(`SELECT "who", "provider", "host" FROM "WayIn" WHERE "status" = 'Linked' ORDER BY "host"`),
    known: all('SELECT "id", "name" FROM "Person" WHERE "status" <> \'Gone\' ORDER BY "created", "id"'),
  }));
  const takes = { passkeys: !!server?.passkeys, tailscale: !!server && (JSON.parse(server.proxies).length > 0 || !!server.direct) };
  const found = new Map();
  const person = (id, name) => {
    if (!found.has(id)) found.set(id, { id, name: null, owner: false, forges: [], guest_of: [], passkeys: { on: takes.passkeys, count: 0, hosts: [] }, tailscale: { on: takes.tailscale, linked: false } });
    const one = found.get(id);
    one.name ??= name || null;
    return one;
  };
  for (const id of server ? JSON.parse(server.owners) : []) person(id).owner = true;
  for (const { id, title, members, names } of forges) {
    const called = JSON.parse(names);
    for (const [who, role] of Object.entries(JSON.parse(members))) person(who, called[who]).forges.push({ id, name: title, role });
  }
  for (const { forge, app, people: guests, names } of shares) {
    const called = JSON.parse(names);
    for (const who of Object.keys(JSON.parse(guests))) person(who, called[who]).guest_of.push({ forge, app });
  }
  for (const { who, provider, host } of ways) {
    const one = person(JSON.parse(who));
    if (provider === "tailscale") one.tailscale.linked = true;
    if (provider !== "passkey") continue;
    one.passkeys.count += 1;
    if (!one.passkeys.hosts.includes(host)) one.passkeys.hosts.push(host);
  }
  for (const { id, name } of known) person(id, name);
  return [...found.values()].map((one) => ({ ...one, can_sign_in: (takes.passkeys && one.passkeys.count > 0) || (takes.tailscale && one.tailscale.linked) }));
}

const waysOf = ({ passkeys, tailscale }) => [
  ...(passkeys.count ? [`${passkeys.count} ${passkeys.count === 1 ? "passkey" : "passkeys"} at ${passkeys.hosts.join(" and ")}${passkeys.on ? "" : " (off)"}`] : []),
  ...(tailscale.linked ? [`Tailscale${tailscale.on ? "" : " (off)"}`] : []),
].join(", ") || "nothing";

export function peopleLines(all) {
  if (!all.length) return ["There is nobody yet."];
  const rows = [["name", "id", "server", "forges", "guest of", "signs in with"], ...all.map((one) => [
    one.name ?? "(no name)", one.id, one.owner ? "owner" : "-", one.forges.map(({ name, role }) => `${name} (${role})`).join(", ") || "-",
    one.guest_of.map(({ forge, app }) => `${forge}/${app}`).join(", ") || "-", waysOf(one),
  ])];
  const wide = rows[0].map((_, at) => Math.max(...rows.map((row) => row[at].length)));
  const locked = all.filter((one) => !one.can_sign_in).length;
  return [
    ...rows.map((row) => row.map((cell, at) => cell.padEnd(wide[at])).join("  ").trimEnd()),
    ...(locked ? ["", `${locked} of ${all.length} could not sign in again without a link.`] : []),
  ];
}
