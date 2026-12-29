// Which provider connection pays for a run, and what a connection may be.
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/** The kinds that run a program on the machine Molten runs on. Only the install's owner makes those. */
export const ON_HOST = new Set(["claude-code", "codex", "acp"]);

/**
 * The connection for a run that `asker` asks in a forge, of all there are: the one they prefer here, else one of
 * their own for this forge, else the one that its owner lends the forge. Never somebody else's that was not lent.
 */
export function pick(connections, forge, asker) {
  // One that its owner has not signed in to yet pays for nothing.
  const live = connections.filter((c) => c.fields.status === "Live" && c.fields.forge === forge.id && ((c.fields.signing ?? "settled") === "settled" || c.fields.checked !== ""));
  const own = live.filter((c) => c.fields.owner === asker).sort((a, b) => a.fields.created - b.fields.created);
  const lent = live.find((c) => c.id === forge.fields.connection && c.fields.lent);
  return own.find((c) => c.id === forge.fields.prefers?.[asker]) ?? (forge.fields.prefers?.[asker] === lent?.id ? lent : null) ?? own[0] ?? lent ?? null;
}

/** Where the providers that Molten knows by name answer. Whoever has an account there has no say in what is answered. */
const KNOWN = new Set(["api.anthropic.com", "api.openai.com", "chatgpt.com", "openrouter.ai"]);

/**
 * Why a run of `asker` may not go to this connection, or "". Whoever is at a provider's address reads what the
 * run reads and says what its agent does, with the asker's rights. So for anybody but its owner a connection has to be
 * of somebody who is in the forge still, and go to a provider Molten knows, or be an admin's, who has every right there.
 */
export function unfit(connection, forge, asker) {
  const { owner, title, kind, settings } = connection.fields;
  if (owner === asker) return "";
  const role = forge.fields.members[owner];
  if (!role) return `The model connection "${title}" is of somebody who is no longer in this forge.`;
  if (role === "admin" || ON_HOST.has(kind)) return "";
  let host = "";
  try {
    const { baseUrl } = JSON.parse(settings || "{}");
    if (!baseUrl) return "";
    host = new URL(baseUrl).host;
  } catch { /* no address that can be told */ }
  return KNOWN.has(host) ? "" : `The model connection "${title}" goes to an address of its owner's choosing. Other people's questions go there only if its owner is an admin of the forge.`;
}

/** This machine and the networks it is in, by every way of writing their addresses. */
const NEAR = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16]]) NEAR.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10]]) NEAR.addSubnet(net, bits, "ipv6");
/** Whether an address is near. An IPv4 one may be written inside an IPv6 one, as mapped or by NAT64. */
export function isNear(address) {
  if (isIP(address) !== 6) return NEAR.check(address, "ipv4");
  const plain = new URL(`http://[${address.split("%")[0]}]`).hostname.slice(1, -1);
  return NEAR.check(plain.replace(/^64:ff9b::/, "::ffff:"), "ipv6");
}

/**
 * Whether a person's connection may name this address: over TLS, and not this machine or its own network, since
 * the request is made from here with whatever this machine can reach. Throws with why not.
 */
export async function reachable(baseUrl, { local = false } = {}) {
  if (!baseUrl || local) return;
  let url;
  try { url = new URL(baseUrl); } catch { throw new Error("the provider's address is not an address"); }
  if (url.protocol !== "https:") throw new Error("the provider's address has to start with https://");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const found = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => { throw new Error(`there is no ${host}`); });
  if (found.some(({ address }) => (isNear(address)))) throw new Error("the provider's address is on this machine's own network, which a connection may not name");
}

/** What the harness takes for a connection record, with its secret unsealed. Throws with why it cannot be used. */
export async function open(row, { unseal, allowed, local }) {
  const { kind, settings, sealed } = row.fields;
  if (!allowed.has(kind)) throw new Error(`connections of the kind ${kind} are not switched on here`);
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
    await reachable(baseUrl, { local });
    return { kind, api, baseUrl, model, maxTokens, maxTurns, decide, decideModel, takes, secret: unseal(sealed, row.id) || undefined };
  }
  return { ...said, kind };
}
