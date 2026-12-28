// Which provider connection pays for a run, and what a connection may be.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** The kinds that run a program on the machine Molten runs on. Only the install's owner makes those. */
export const ON_HOST = new Set(["claude-code", "codex", "acp"]);

/**
 * The connection for a run that `asker` asks in a forge, of all there are: the one they prefer here, else one of
 * their own for this forge, else the one that its owner lends the forge. Never somebody else's that was not lent.
 */
export function pick(connections, forge, asker) {
  const live = connections.filter((c) => c.fields.status === "Live" && c.fields.forge === forge.id);
  const own = live.filter((c) => c.fields.owner === asker).sort((a, b) => a.fields.created - b.fields.created);
  const lent = live.find((c) => c.id === forge.fields.connection && c.fields.lent);
  return own.find((c) => c.id === forge.fields.prefers?.[asker]) ?? (forge.fields.prefers?.[asker] === lent?.id ? lent : null) ?? own[0] ?? lent ?? null;
}

const privateV4 = (a) => /^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(a);
const privateV6 = (a) => { const s = a.toLowerCase(); return s === "::1" || s === "::" || s.startsWith("fc") || s.startsWith("fd") || s.startsWith("fe80") || (s.startsWith("::ffff:") && privateV4(s.slice(7))); };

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
  if (found.some(({ address }) => (isIP(address) === 6 ? privateV6(address) : privateV4(address)))) throw new Error("the provider's address is on this machine's own network, which a connection may not name");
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
    const { api, baseUrl, model, maxTokens, maxTurns, decide, decideModel } = said;
    await reachable(baseUrl, { local });
    return { kind, api, baseUrl, model, maxTokens, maxTurns, decide, decideModel, secret: unseal(sealed, row.id) || undefined };
  }
  return { ...said, kind };
}
