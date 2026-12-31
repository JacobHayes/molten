// The keys of connections, which the node keeps (`system/keys.mjs`). The runner puts them there and never has them again:
// a request to a provider goes through the node, which writes the key in where the request names it and passes the answer
// on as it comes. The node also holds each request to where one may go, the public internet and what whoever runs this
// server listed (`molten outbound`), and each key to the address that it is for.
import { request } from "node:http";
import { Readable } from "node:stream";
import { OWN_AT_NODE } from "../system/address.mjs";
import { keyOf, pinOf, renewalOf } from "../system/keys.mjs";

/** Statuses whose answer has no body, which a `Response` insists on. */
const BARE = new Set([204, 205, 304]);
/** How a request names a key that the node is to write in. */
export const named = (handle) => `{{${handle}}}`;

/** `node` is the node's address and `token()` the runner's token there. */
export function keeper({ node, token }) {
  const at = `${node}${OWN_AT_NODE}`;
  let versions = null; // of the keys that are there, by name

  async function ask(method, path, headers = {}, body) {
    const answer = await fetch(`${at}/${path}`, { method, headers: { Authorization: `Bearer ${token()}`, ...headers }, body });
    const said = await answer.json().catch(() => null);
    if (!answer.ok) throw Object.assign(new Error(said?.why ?? said?.reason ?? said?.error ?? `the node answered ${answer.status}`), { status: answer.status, code: said?.code, current: said?.current });
    return said;
  }
  async function list() {
    const { keys, seal_to } = await ask("GET", "vault");
    versions = new Map(keys.map((key) => [key.handle, key.version]));
    return seal_to;
  }
  /** Do something to a key at the version that it has. Where that was another one than was thought, it is done once more. */
  async function change(handle, work) {
    if (!versions) await list();
    const done = (version) => work(version).then((said) => { versions.set(handle, said.version ?? version + 1); });
    await done(versions.get(handle) ?? 0).catch((error) => { if (error.current === undefined) throw error; return done(error.current); });
  }

  /** Keep a key that the runner was given itself, for one address. */
  const put = (handle, secret, address) => change(handle, (version) => ask("POST", `vault/${handle}`, { "Content-Type": "text/plain", "x-temper-vault-version": String(version), "x-temper-vault-for": pinOf(address) }, secret));

  /** Hand on the key of a new connection as its owner's browser sealed it. One that is there already stays as it is. */
  async function take(id, sealed, address) {
    let pin;
    try { pin = pinOf(address); } catch { throw new Error("a connection with a key says its provider's address"); }
    await ask("POST", `vault/${keyOf(id)}`, { "Content-Type": "application/vnd.temper.sealed", "x-temper-vault-version": "0", "x-temper-vault-for": pin }, sealed).catch((error) => {
      if (error.code === "bad_seal") throw new Error("its key was sealed for another server or in another way, and has to be entered again");
      if (error.current === undefined) throw error;
    });
    versions?.set(keyOf(id), versions.get(keyOf(id)) ?? 1);
  }

  /** Take the keys of a connection that was removed out of the vault, whoever put them there. */
  async function forget(id) {
    await list();
    for (const handle of [keyOf(id), renewalOf(id)].filter((one) => versions.has(one))) {
      await change(handle, (version) => ask("DELETE", `vault/${handle}`, { "x-temper-vault-version": String(version) }));
      versions.delete(handle);
    }
  }

  /**
   * A `fetch` for a connection of `forge`, which goes through the node and follows no redirect. `fill` has the keys that
   * the body names written in too, as they are in the headers.
   */
  const within = (forge) => (address, { method = "GET", headers = {}, body, signal, fill = false } = {}) => new Promise((done, failed) => {
    signal?.throwIfAborted();
    const said = JSON.stringify({ url: String(address), method, headers: { "User-Agent": "molten", ...headers }, tenant: forge, ...(fill ? { fill_body: true } : {}) });
    // A header holds no letters but these. The node reads it as JSON.
    const plain = said.replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
    const asking = request(`${at}/send`, { method: "POST", headers: { Authorization: `Bearer ${token()}`, "x-temper-send": plain, "Content-Length": Buffer.byteLength(body ?? "") }, agent: false, signal }, (answer) => {
      const bare = BARE.has(answer.statusCode);
      if (bare) answer.resume();
      const response = new Response(bare ? null : Readable.toWeb(answer), { status: answer.statusCode, headers: Object.entries(answer.headers).flatMap(([name, value]) => [value].flat().map((one) => [name, one])) });
      if (!answer.headers["x-temper-sent"]) return response.json().catch(() => null).then((refused) => failed(new Error(refusal(refused, answer.statusCode))));
      if (answer.statusCode >= 300 && answer.statusCode < 400 && answer.headers.location) {
        answer.destroy();
        return failed(new Error("the provider sends its callers on to another address, which is not followed"));
      }
      done(response);
    });
    asking.on("error", failed);
    asking.end(body);
  });

  return { sealTo: list, put, take, forget, within };
}

/** Why the node sent nothing, or had no answer, in words for the owner of a connection. */
function refusal(said, status) {
  const why = said?.why ?? said?.reason ?? `the node answered ${status}`;
  if (said?.code === "no_such_key") return "its key is not there or is for another address, and has to be entered again";
  if (said?.code === "address_not_allowed") return `the provider's address is refused: ${why}`;
  if (said?.code === "not_reached") return `the provider could not be reached (fetch failed): ${why}`;
  return why;
}
