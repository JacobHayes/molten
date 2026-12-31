// The keys of model connections, in the vault that the node keeps for Quicksilver's own automaton. A browser seals a key to the
// node (`sealing.mjs`) for one connection and one address. Whoever carries it there, the runner included, cannot open it,
// and the node gives a key back to nobody: it puts it into the requests that the runner has it send there.
import { SYSTEM, SYSTEM_TENANT } from "./address.mjs";

/** What the key of a connection is called in the vault. No two connections have the same, whatever their ids are. */
export const keyOf = (id) => `connection_${/^[A-Za-z0-9]{1,64}$/.test(id) ? id : `_${Array.from(new TextEncoder().encode(id), (byte) => byte.toString(16).padStart(2, "0")).join("")}`}`;
/** And what one that is signed in to is renewed with. */
export const renewalOf = (id) => `${keyOf(id)}_renewal`;

/** The only place that the key for an address may be sent to: `https://api.example.com`. Throws if it is no address. */
export function pinOf(address) {
  let url = null;
  try { url = new URL(address); } catch { /* said below */ }
  // `localhost:11434/v1` reads as an address too, of a scheme called `localhost`.
  if (!["https:", "http:"].includes(url?.protocol)) throw new Error("the provider's address is not a whole address, which starts with https://");
  return url.origin;
}

/** What the key of a new connection is sealed for, so that it opens for nothing else. */
export const sealedFor = (id, address) => `${SYSTEM_TENANT}/${SYSTEM}/${keyOf(id)}#1 for ${pinOf(address)}`;
