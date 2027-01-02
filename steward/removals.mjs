// Deleting a forge or a person, with all that is theirs.
//
// Whoever may asks for it with a `Removal` (a server's owner or operator, or a forge's admin for that forge), which the steward answers with what that comes to, or why it cannot be.
// Once they agree to that, the steward does it. Each step finds for itself what is still there, and nothing is taken for
// done that was not looked at, so what a stop breaks off goes on from its beginning at the next start.
//
// The order matters. A forge is closed first: nobody is in it then, and the gateway, the runner, the courier and the
// tender let go of it, each by what it hears of the record. Its tenant goes next, with its apps and all they hold.
// What Quicksilver itself keeps of it goes after that, and its own record last, since a start that finds it knows that
// there is more to do. A person's sessions end before their ways to sign in go, and again after, until nothing of theirs was there in between.
//
// Nobody is told of a record that is erased. So what somebody follows has a last move first, that says it is over.
import { dropForge } from "../cli/outbound.mjs";
import { OWN_AT_NODE } from "../system/address.mjs";
import { keyOf, renewalOf } from "../system/keys.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 86_400_000;

/** What belongs to a forge, or to a person, by what its record says: whose it is, and where. */
const OWNED = { Share: [null, "forge"], AgentKey: ["who", "forge"], Chat: ["owner", "forge"], Run: ["user", "forge"], Attachment: ["owner", "forge"], Feedback: [null, "forge"], Connection: ["owner", "forge"], WayIn: ["who"], DeviceLink: ["who"] };

export function startRemovals(steward, { outbound = "" } = {}) {
  const { call, every, one, makes, follow, stopping, log } = steward;

  /** What has to go well for the rest to go on. What is refused only because it was done before is found by looking, not here. */
  async function must(what, method, path, body) {
    const said = await call(method, path, body);
    if (!said.ok) throw new Error(`${what}: ${said.why}`);
    return said.body;
  }
  const move = (record, id, name, input = {}) => must(`${record}.${name}`, "POST", `${one(record, id)}/App.${name}`, input);
  const read = async (record, id) => {
    const said = await call("GET", one(record, id));
    if (said.status === 404) return null;
    if (!said.ok) throw new Error(`${record} was not read: ${said.why}`);
    return said.body.fields;
  };

  const openForges = async () => new Map((await every("Forge")).filter(({ fields }) => fields.status === "Open").map(({ id, fields }) => [id, fields]));
  const titled = (forges, ids) => Object.fromEntries(ids.map((id) => [id, forges.get(id)?.title ?? ""]));
  const aloneIn = (forges, who) => [...forges].filter(([, { members }]) => members[who] && Object.keys(members).length === 1).map(([id]) => id);

  /**
   * What Quicksilver keeps that is theirs, by type: `{ Chat: [{ id, fields }], ... }`. Of a person's chats, and the runs and files in them, those that
   * somebody else was let into stay: they are theirs too.
   */
  async function belongings({ forges = [], person = null }) {
    const all = Object.fromEntries(await Promise.all(Object.keys(OWNED).map(async (record) => [record, await every(record)])));
    const shared = new Set(all.Chat.filter(({ fields }) => fields.owner !== person || fields.readers.length + fields.users.length > 0).map(({ id }) => id));
    const stays = ({ chat, shared: inAnothers }) => (chat ? shared.has(chat) : !!inAnothers);
    return Object.fromEntries(Object.entries(OWNED).map(([record, [whose, where]]) => [record, all[record].filter(({ id, fields }) =>
      (where && forges.includes(fields[where])) || (person !== null && whose && fields[whose] === person && !(record === "Chat" ? shared.has(id) : stays(fields))))]));
  }

  async function erase(record, ids) {
    for (let from = 0; from < ids.length; from += 500) await must(`${record} was not erased`, "POST", `${OWN_AT_NODE}/erase`, { records: { [record]: ids.slice(from, from + 500) } });
  }

  /** Take the keys of these connections out of the vault. */
  async function dropKeys(ids) {
    if (ids.length === 0) return;
    const { keys } = await must("the keys were not read", "GET", `${OWN_AT_NODE}/vault`);
    const theirs = new Set(ids.flatMap((id) => [keyOf(id), renewalOf(id)]));
    for (const { handle, version } of keys.filter((key) => theirs.has(key.handle))) {
      const said = await call("DELETE", `${OWN_AT_NODE}/vault/${handle}`, undefined, undefined, undefined, { "x-temper-vault-version": String(version) });
      if (!said.ok && said.status !== 404) throw new Error(`a key was not deleted: ${said.why}`);
    }
  }

  /** End what goes on and erase all that `belongings` found. How many records that was. */
  async function eraseAll(found) {
    for (const { id, fields } of found.Run) if (fields.status === "Queued" || fields.status === "Running") await call("POST", `${one("Run", id)}/App.stop`, {}); // it may end by itself just now
    const connections = found.Connection.map(({ id }) => id);
    for (const { id, fields } of found.Connection) if (fields.status === "Live") await move("Connection", id, "remove");
    // The runner hears that they are removed, and puts no key of theirs there any more.
    if (found.Connection.some(({ fields }) => fields.status === "Live")) await sleep(500);
    await dropKeys(connections);
    let count = 0;
    for (const [record, rows] of Object.entries(found)) {
      await erase(record, rows.map(({ id }) => id));
      count += rows.length;
    }
    return count;
  }

  /** Who signed up and made this forge so, if somebody did. Of one who did before that was kept, it is the admin who has no other. */
  async function founderOf(forge, forges) {
    const { founders, founded } = await read("Install", "main");
    const said = Object.keys(founded).find((who) => founded[who] === forge);
    if (said) return said;
    const runs = (id, who) => forges.get(id)?.members[who] === "admin";
    return founders.find((who) => !founded[who] && runs(forge, who) && ![...forges.keys()].some((other) => other !== forge && runs(other, who)));
  }

  async function deleteForge(forge) {
    const there = await read("Forge", forge);
    if (there?.status === "Open") {
      const founder = await founderOf(forge, await openForges());
      if (founder) await move("Install", "main", "give_back", { who: founder });
      await move("Forge", forge, "close");
    }
    while (makes(forge)) await sleep(200);
    await must("its apps were not deleted", "DELETE", `/tenants/${forge}`);
    while ((await eraseAll(await belongings({ forges: [forge] }))) > 0);
    if (outbound) dropForge(outbound, forge);
    // An app that somebody was sending while the forge closed.
    await must("its apps were not deleted", "DELETE", `/tenants/${forge}`);
    await sleep(1000); // whoever follows the forge hears that it is closed
    await erase("Forge", [forge]);
    log(`the forge ${forge} was deleted`);
  }

  /** Delete somebody from everywhere but the forges that are theirs alone, which are gone by now. */
  async function deletePerson(who) {
    const install = await read("Install", "main");
    if (install.owners.includes(who)) await move("Install", "main", "remove_owner", { who });
    if (install.founders.includes(who)) await move("Install", "main", "give_back", { who });
    // The time is above every epoch that a person has by signing out, and above the one that an earlier try got to.
    let epoch = Math.max(Math.floor(Date.now() / 1000), ((await read("Person", who))?.epoch ?? 0) + 1);
    const bury = () => move("Person", who, "bury", { epoch: epoch++ });
    await bury();
    for (let found = 1; found > 0; ) {
      const theirs = await belongings({ person: who });
      found = await eraseAll(theirs);
      const connections = theirs.Connection.map(({ id }) => id);
      for (const { id, fields } of await every("Forge")) {
        const knows = [fields.members, fields.names, fields.prefers, fields.sizes].some((one) => who in (one ?? {})) || fields.left.includes(who);
        if (fields.status !== "Open" || !(knows || found > 0)) continue;
        await move("Forge", id, "forget", { who, connections });
        if (knows) found += 1;
      }
      for (const { id, fields } of await every("Share")) if (fields.people[who]) { await move("Share", id, "remove", { who }); found += 1; }
      // Whoever signed in while this went on is out again, and what they did then is found the next time round.
      await bury();
    }
    await erase("Person", [who]); // with what its log says they were called
    await bury();
    log(`the person ${who} was deleted`);
  }

  /** Why a person cannot be deleted, with the forges in the way, or null. */
  async function inTheWay({ person: who, with_forges: withForges }, forges) {
    const { owners } = await read("Install", "main");
    if (owners.includes(who) && owners.length < 2) return { why: "They are the only owner of this server. Make somebody else one first.", forges: {} };
    const last = [...forges].filter(([, { members }]) => members[who] === "admin" && Object.keys(members).length > 1 && Object.values(members).filter((role) => role === "admin").length < 2).map(([id]) => id);
    const named = (ids) => ids.map((id) => `${forges.get(id).title} (${id})`).join(", ");
    if (last.length > 0) return { why: `Others are in a forge that has no other admin: ${named(last)}. Make somebody else an admin there first.`, forges: titled(forges, last) };
    const alone = aloneIn(forges, who);
    if (alone.length > 0 && !withForges) return { why: `Nobody else is in ${named(alone)}. Say that ${alone.length > 1 ? "these forges go" : "this forge goes"} with them, or let somebody else in first.`, forges: titled(forges, alone) };
    return null;
  }

  /** Answer what somebody asked: what it comes to, or why it cannot be. */
  async function answer(id, asked) {
    const forges = await openForges(), who = asked.person;
    const refuse = (why, inWay = {}) => move("Removal", id, "refuse", { why, forges: inWay });
    if (asked.forge && !forges.has(asked.forge)) return refuse(`There is no forge ${asked.forge}.`);
    const going = asked.forge ? [asked.forge] : aloneIn(forges, who);
    const found = await belongings({ forges: going, person: who });
    const known = who && await read("Person", who);
    const people = new Set(going.flatMap((forge) => Object.keys(forges.get(forge).members))), guests = new Set(found.Share.flatMap(({ fields }) => Object.keys(fields.people)));
    const counts = {
      people: who ? 0 : people.size, guests: guests.size, apps: going.reduce((n, forge) => n + forges.get(forge).apps.length + forges.get(forge).away.length, 0),
      shares: found.Share.length, agent_keys: found.AgentKey.length, chats: found.Chat.length, runs: found.Run.length, files: found.Attachment.filter(({ fields }) => fields.status !== "Gone").length, connections: found.Connection.length, feedback: found.Feedback.length,
    };
    for (const forge of going) for (const held of (await must("what its apps hold was not counted", "GET", `/tenants/${forge}`)).automatons) {
      if (held.records === null) log(`what ${held.name} of ${forge} holds is not known`);
      counts.records = (counts.records ?? 0) + (held.records ?? 0);
      counts.app_files = (counts.app_files ?? 0) + (held.files ?? 0);
    }
    let title = forges.get(asked.forge)?.title ?? "";
    if (who) {
      const { owners } = await read("Install", "main");
      const elsewhere = [...forges].filter(([forge, { members }]) => members[who] && !going.includes(forge));
      const shares = (await every("Share")).filter(({ fields }) => fields.people[who] && !going.includes(fields.forge));
      const ways = (provider) => found.WayIn.filter(({ fields }) => fields.provider === provider).length;
      Object.assign(counts, { passkeys: ways("passkey"), logins: ways("tailscale"), links: found.DeviceLink.length, memberships: elsewhere.length, guest_of: shares.length, owner: owners.includes(who) ? 1 : 0 });
      if (!(known && known.status !== "Gone") && !going.length && Object.values(counts).every((n) => n === 0)) return refuse(`There is nobody with the id ${who}.`);
      title = [...forges.values()].map(({ names }) => names[who]).find(Boolean) ?? shares.map(({ fields }) => fields.names[who]).find(Boolean) ?? known?.name ?? "";
      const way = await inTheWay(asked, forges);
      if (way) return refuse(way.why, way.forges);
    }
    return move("Removal", id, "counted", { title, counts, forges: titled(forges, going) });
  }

  /** Do what was agreed to. */
  async function carryOut(id, agreed) {
    const going = Object.keys(agreed.forges), who = agreed.person;
    if (who) {
      const forges = await openForges();
      const way = await inTheWay(agreed, forges);
      if (way) return move("Removal", id, "refuse", way);
      const now = aloneIn(forges, who);
      // One that is closed is on its way out. Any other is still theirs alone, and there is none that they were not told of.
      if (now.some((forge) => !going.includes(forge)) || going.some((forge) => forges.has(forge) && !now.includes(forge))) return move("Removal", id, "refuse", { why: "Who is in their forges changed since this was counted. Ask anew.", forges: titled(forges, now) });
    }
    for (const forge of going) await deleteForge(forge);
    if (who) await deletePerson(who);
    await move("Removal", id, "done");
  }

  // One at a time, in the order they were asked for. One that does not go on lets the others by, and is tried again.
  let before = Promise.resolve();
  const taken = new Set(); // `<id> <status>` of what is under way or done
  function take(id, { status }) {
    const key = `${id} ${status}`;
    if (taken.has(key) || !["Asked", "Agreed"].includes(status)) return;
    taken.add(key);
    const attempt = (wait) => {
      before = before.then(async () => {
        if (stopping.aborted) return;
        try {
          const now = await read("Removal", id);
          if (now?.status === status) await (status === "Asked" ? answer : carryOut)(id, now);
        } catch (error) {
          if (stopping.aborted) return;
          log(`the deletion ${id} does not go on: ${error.message}`);
          setTimeout(attempt, wait, Math.min(wait * 2, 15_000)).unref();
        }
      });
    };
    attempt(500);
  }

  follow("Removal", async (rows) => {
    // What nobody agreed to, or is done, is of no use after a day.
    const old = rows.filter(({ fields }) => fields.status !== "Agreed" && Date.now() - Date.parse(fields.asked) > DAY).map(({ id }) => id);
    await erase("Removal", old);
    for (const { id, fields } of rows) if (!old.includes(id)) take(id, fields);
  });
}
