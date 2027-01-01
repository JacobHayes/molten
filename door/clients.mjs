// The programs that ask to be let in: what one may say of itself, and where an answer to it may go.
//
// A program names itself with an address of its own that has a document about it (a Client ID Metadata Document), or has
// one written for it here first (Dynamic Client Registration, RFC 7591). Both say a name, which is theirs to choose, and where
// answers may go, which is what a person can go by.
import { execFile } from "node:child_process";
import { request } from "node:https";
import { join } from "node:path";
import { promisify } from "node:util";
import { kernel } from "../cli/install.mjs";

/** Something that the program asking did wrong, by its name in OAuth. */
export class Refused extends Error {
  constructor(code, why) { super(why); this.code = code; }
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** Whether an address is of the very device that the browser is on. */
export const isLocal = (url) => url.protocol === "http:" && LOOPBACK.has(url.hostname);
/** What a browser acts on by itself, and hands to no program. */
const ITS_OWN = new Set(["http:", "ws:", "wss:", "ftp:", "file:", "data:", "blob:", "about:", "javascript:", "vbscript:", "view-source:", "filesystem:", "chrome:"]);

/** Whether an answer may go to this address at all: over TLS, to the device itself, or to a program that owns the scheme. */
function mayAnswer(text) {
  if (typeof text !== "string" || text.length > 1000 || !URL.canParse(text)) return false;
  const url = new URL(text);
  if (url.hash || text.includes("#") || url.username || url.password) return false;
  return url.protocol === "https:" || isLocal(url) || !ITS_OWN.has(url.protocol);
}

/** Who a program says it is, if that is enough. */
function read(said) {
  const redirects = said?.redirect_uris;
  if (!Array.isArray(redirects) || redirects.length === 0 || redirects.length > 20 || !redirects.every(mayAnswer)) {
    throw new Refused("invalid_redirect_uri", "redirect_uris has 1 to 20 addresses, each with https, of this device (http://127.0.0.1), or with a scheme of the program's own");
  }
  const named = typeof said.client_name === "string" ? said.client_name.replace(/[\p{C}\s]+/gu, " ").trim() : "";
  return { name: [...named].slice(0, 60).join(""), redirects };
}

/** Whether `asked` is one of the addresses of a program. A program on the device takes whichever port is free (RFC 8252, 7.3). */
export const isListed = (redirects, asked) => redirects.some((one) => {
  if (one === asked) return true;
  if (!URL.canParse(asked) || asked.includes("#")) return false;
  const [a, b] = [new URL(one), new URL(asked)];
  if (!isLocal(a) || !isLocal(b)) return false;
  a.port = b.port = "";
  return a.href === b.href;
});

/** What a program sent to be written down, or a refusal. It has no secret, whatever it asked for: it proves itself with PKCE. */
export const registered = (said) => read(said);

const MOST = 64 * 1024;
const KEPT_MS = 60 * 60_000;
const run = promisify(execFile);

/**
 * Answers with what finds out who the program at an address is. The address is anybody's to name, so it is held to the rule for what
 * apps may reach: the public internet, and what whoever runs the server listed in the file `allow`.
 */
export function clientAt({ allow }) {
  const kept = new Map(); // address -> { at, client }
  async function fetched(id) {
    const { stdout } = await run(join(kernel().bin, "temper-blood"), ["outbound", "--allow", allow, id], { timeout: 5000 });
    const { addresses = [] } = JSON.parse(stdout);
    if (addresses.length === 0) throw new Error("its address is not on the public internet");
    // The connection goes to an address that was judged, whatever the name leads to a moment later.
    const lookup = (_, { all }, done) => { const found = addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })); return all ? done(null, found) : done(null, found[0].address, found[0].family); };
    return new Promise((done, failed) => {
      const asked = request(id, { lookup, agent: false, headers: { Accept: "application/json" }, signal: AbortSignal.timeout(5000) }, (answer) => {
        if (answer.statusCode !== 200) { answer.resume(); return failed(new Error(`it answered ${answer.statusCode}`)); }
        const parts = [];
        let size = 0;
        answer.on("data", (part) => { size += part.length; if (size > MOST) asked.destroy(new Error("it is too long")); else parts.push(part); });
        answer.on("end", () => { try { done(JSON.parse(Buffer.concat(parts).toString())); } catch { failed(new Error("it is not JSON")); } });
        answer.on("error", failed);
      });
      asked.on("error", failed).end();
    });
  }
  return async (id) => {
    const had = kept.get(id);
    if (had && Date.now() - had.at < KEPT_MS) return had.client;
    const url = URL.canParse(id) ? new URL(id) : null;
    if (!url || url.protocol !== "https:" || url.pathname === "/" || url.hash || url.username || url.password || id.length > 1000) throw new Refused("invalid_client", "this is no program that Quicksilver knows");
    const said = await fetched(id).catch((error) => { throw new Refused("invalid_client", `what the program says of itself at ${url.host} could not be read: ${error.message}`); });
    if (said?.client_id !== id) throw new Refused("invalid_client", `what is at ${url.host} is about another program`);
    // With a list, the single one is what it likes best (the MCP working group's SEP-3149).
    const proves = Array.isArray(said.token_endpoint_auth_methods_supported) ? said.token_endpoint_auth_methods_supported : [said.token_endpoint_auth_method ?? "none"];
    if (!proves.includes("none")) throw new Refused("invalid_client", "this program insists on proving itself with a key, which Quicksilver does not take");
    const client = read(said);
    if (kept.size >= 500) kept.delete(kept.keys().next().value);
    kept.set(id, { at: Date.now(), client });
    return client;
  };
}
