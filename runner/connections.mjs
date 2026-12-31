// Which provider connection pays for a run, and what a connection may be.

import { keyOf } from "../system/keys.mjs";
import { named } from "./keys.mjs";

/**
 * The connections that a run of `user` in a forge may be paid for with, the one it goes to first: the one they prefer here,
 * else one of their own for this forge, else the one that its owner lends the forge. Never somebody else's that was not lent.
 */
export function choices(connections, forge, user) {
  // One that its owner has not signed in to yet pays for nothing.
  const live = connections.filter((c) => c.fields.status === "Live" && c.fields.forge === forge.id && ((c.fields.signing ?? "settled") === "settled" || c.fields.checked !== ""));
  const own = live.filter((c) => c.fields.owner === user).sort((a, b) => a.fields.created - b.fields.created);
  const lent = live.find((c) => c.id === forge.fields.connection && c.fields.lent);
  const all = [...own, ...(lent && lent.fields.owner !== user ? [lent] : [])];
  const first = all.find((c) => c.id === forge.fields.prefers?.[user]);
  return first ? [first, ...all.filter((c) => c !== first)] : all;
}

/** The one of those that a run goes to: the one that its user asked for with this run (`asked`), or the first. Null if there is none. */
export const pick = (connections, forge, user, asked = "") => choices(connections, forge, user).find((c) => !asked || c.id === asked) ?? null;

/** Where the providers that Quicksilver knows by name answer. Whoever has an account there has no say in what is answered. */
const KNOWN = new Set(["api.anthropic.com", "api.openai.com", "chatgpt.com", "openrouter.ai"]);

/**
 * Why a run of `user` may not go to this connection, or "". Whoever is at a provider's address reads what the run reads
 * and says what its agent does, with the user's rights. So for anybody but its owner a connection has to be of somebody
 * who is in the forge still, and go to a provider Quicksilver knows, or be an admin's, who has every right there.
 */
export function unfit(connection, forge, user) {
  const { owner, title, kind, settings } = connection.fields;
  if (owner === user) return "";
  const role = forge.fields.members[owner];
  if (!role) return `The model connection "${title}" is of somebody who is no longer in this forge.`;
  if (role === "admin") return "";
  if (kind === "machine") return `The model connection "${title}" runs on a machine of its owner's choosing. Other people's questions go there only if its owner is an admin of the forge.`;
  let host = "";
  try {
    const { baseUrl } = JSON.parse(settings || "{}");
    if (!baseUrl) return "";
    host = new URL(baseUrl).host;
  } catch { /* no address that can be told */ }
  return KNOWN.has(host) ? "" : `The model connection "${title}" goes to an address of its owner's choosing. Other people's questions go there only if its owner is an admin of the forge.`;
}

/**
 * What the harness takes for a connection record. Throws with why it cannot be used. What goes to its provider is sent
 * with `fetch` of `keys.mjs`, and `secret` only names the key there. A key that is still on its way is handed on first.
 * `reaches` is `machines.mjs`'s, and `run` what it is opened for, as `{ person, id }`.
 */
export async function open(row, { keys, quicksilver, allowed, reaches, run }) {
  const { kind, settings, sealed, keyed } = row.fields;
  if (!allowed.has(kind)) throw new Error(`there are no connections of the kind ${kind} here`);
  let said;
  try { said = JSON.parse(settings || "{}"); } catch { throw new Error("the connection's settings are not JSON"); }
  if (kind === "native") {
    // A person says where the provider is and which model, and nothing about this machine.
    // `decide` and `decideModel` say who answers decide calls with this connection (`decide/index.mjs`).
    // `takes` is what they say of the files its model takes (`harness/takes.mjs`).
    const { api, auth, baseUrl, model, maxTokens, maxTurns, decide, decideModel, takes } = said;
    // What somebody signed in with goes to the provider they signed in at and to no address of their choosing.
    // `signins.mjs` puts the token in.
    if (auth === "openai-chatgpt") return { kind, api: "openai-responses", auth, model, maxTurns, decideModel, takes };
    if (sealed && !keyed) {
      await keys.take(row.id, sealed, baseUrl);
      await quicksilver("POST", `Connection('${encodeURIComponent(row.id)}')/App.keyed`, {});
    }
    return { kind, fetch: keys.within(row.fields.forge), api, baseUrl, model, maxTokens, maxTurns, decide, decideModel, takes, secret: sealed || keyed ? named(keyOf(row.id)) : undefined };
  }
  // What a program on a machine is started with is for that machine to look at (`harness/remote.mjs`).
  return { ...said, kind, ...reaches(row.fields, said, run?.person ?? row.fields.owner, run?.id) };
}
