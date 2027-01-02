// The keys of connections, which the node keeps (`system/keys.mjs`). The runner puts them there and never has them
// again: a request to a provider goes through the node, which writes the key in where the request names it and passes
// the answer on as it comes. The node also holds each request to where one may go, the public internet and what whoever
// runs this server listed (`quicksilver outbound list`), and each key to the address that it is for.
import { request } from "node:http";
import { Readable } from "node:stream";
import { OWN_AT_NODE } from "../system/address.mjs";
import { keyOf, pinOf, renewalOf } from "../system/keys.mjs";

/** Statuses whose answer has no body, which a `Response` insists on. */
const BARE = new Set([204, 205, 304]);
/** The most bytes that the node sends on in one request (`SEND_MAX` of the kernel's `pkg/serve/http.blood`). */
const SEND_MOST = 32 * 1024 * 1024;
/** How a request names a key that the node is to write in. */
export const named = (handle) => `{{${handle}}}`;

/** `node` is the node's address and `token()` the runner's token there. */
export function keeper({ node, token }) {
  const at = `${node}${OWN_AT_NODE}`;
  let versions = null; // of the keys that are there, by name
  const gone = new Set(); // the names of keys whose connection was removed, which nothing is put under any more
  const turns = new Map(); // name -> the end of what is done to that key, one thing at a time
  let listing = Promise.resolve(); // the last list that was asked for
  let next = null; // the one after it, which has not begun

  async function ask(method, path, headers = {}, body) {
    const answer = await fetch(`${at}/${path}`, { method, headers: { Authorization: `Bearer ${token()}`, ...headers }, body });
    const said = await answer.json().catch(() => null);
    if (!answer.ok) throw Object.assign(new Error(said?.why ?? said?.reason ?? said?.error ?? `the node answered ${answer.status}`), { status: answer.status, code: said?.code, current: said?.current });
    return said;
  }
  async function list() {
    const { keys, seal_to } = await ask("GET", "vault");
    versions = new Map(keys.map((key) => [key.handle, key.version]));
    return { seal_to, held: new Map(versions) };
  }
  /** What is there now. The runner is not the only one who puts keys there. Those who ask at once share a list that begins after they asked. */
  const anew = () => (next ??= listing.catch(() => {}).then(() => { next = null; return (listing = list()); }));

  function inTurn(handle, work) {
    const turn = (turns.get(handle) ?? Promise.resolve()).catch(() => {}).then(work);
    turns.set(handle, turn);
    const over = () => { if (turns.get(handle) === turn) turns.delete(handle); };
    turn.then(over, over);
    return turn;
  }
  /** Do what puts a key there, unless its connection was removed meanwhile. */
  const keep = (handle, work) => inTurn(handle, () => {
    if (gone.has(handle)) throw Object.assign(new Error("this connection was removed"), { removed: true });
    return work();
  });
  /** Do something to a key at the version that it has. Where that was another one than was thought, it is done once more. */
  async function change(handle, work) {
    if (!versions) await list();
    const done = (version) => work(version).then((said) => { versions.set(handle, said.version ?? version + 1); });
    await done(versions.get(handle) ?? 0).catch((error) => { if (error.current === undefined) throw error; return done(error.current); });
  }

  /** Keep a key that the runner was given itself, for one address. */
  const put = (handle, secret, address) => keep(handle, () => change(handle, (version) => ask("POST", `vault/${handle}`, { "Content-Type": "text/plain", "x-temper-vault-version": String(version), "x-temper-vault-for": pinOf(address) }, secret)));

  /** Hand on the key of a new connection as its owner's browser sealed it. One that is there already stays as it is. */
  async function take(id, sealed, address) {
    if (!address) throw new Error("a connection with a key says its provider's address");
    const pin = pinOf(address);
    await keep(keyOf(id), () => ask("POST", `vault/${keyOf(id)}`, { "Content-Type": "application/vnd.temper.sealed", "x-temper-vault-version": "0", "x-temper-vault-for": pin }, sealed).catch((error) => {
      if (error.code === "bad_seal") throw new Error("its key was sealed for another server or in another way, and has to be entered again");
      if (error.current === undefined) throw error;
    }));
    versions?.set(keyOf(id), versions.get(keyOf(id)) ?? 1);
  }

  /** Take the keys of a connection that was removed out of the vault, whoever put them there, and let none be put there again. */
  async function forget(id) {
    const handles = [keyOf(id), renewalOf(id)];
    for (const handle of handles) gone.add(handle);
    // One that is on its way there this moment comes first, and goes too.
    await Promise.all(handles.map((handle) => inTurn(handle, async () => {
      const { held } = await anew();
      if (!held.has(handle)) return;
      await change(handle, (version) => ask("DELETE", `vault/${handle}`, { "x-temper-vault-version": String(version) }));
      versions.delete(handle);
    })));
  }

  /**
   * A `fetch` for a connection of `forge`, which goes through the node and follows no redirect. `fill` has the keys
   * that the body names written in too, as they are in the headers.
   */
  const within = (forge) => (address, { method = "GET", headers = {}, body, signal, fill = false } = {}) => new Promise((done, failed) => {
    signal?.throwIfAborted();
    if (Buffer.byteLength(body ?? "") > SEND_MOST) throw new Error(`the question and the files with it come to more than the ${SEND_MOST / 1024 / 1024} MB that are sent at once`);
    const said = JSON.stringify({ url: String(address), method, headers: { "User-Agent": "quicksilver", ...headers }, tenant: forge, ...(fill ? { fill_body: true } : {}) });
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
    // The code of a broken connection is not passed on: a provider's own refusals are known by theirs.
    asking.on("error", (error) => failed(signal?.aborted ? signal.reason : new Error(`the node could not be asked (fetch failed): ${error.message}`, { cause: error })));
    asking.end(body);
  });

  return { sealTo: async () => (await list()).seal_to, put, take, forget, within };
}

/** Why the node sent nothing, or had no answer, in words for the owner of a connection. */
function refusal(said, status) {
  const why = said?.why ?? said?.reason ?? `the node answered ${status}`;
  if (said?.code === "no_such_key") return "its key is not there or is for another address, and has to be entered again";
  if (said?.code === "address_not_allowed") return `the provider's address is refused: ${why}`;
  if (said?.code === "no_room") return "the server has no room for another request now";
  if (said?.code === "not_reached") return `the provider could not be reached (fetch failed): ${why}`;
  return why;
}
