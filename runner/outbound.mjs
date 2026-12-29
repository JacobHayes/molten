// Requests to addresses that a person chose, such as a model provider's.
//
// The kernel has the rule for where a request may go, which holds what apps call: the public internet, and what whoever
// runs this server listed (`molten outbound`). This asks the kernel's own program for it, so that there is one rule and
// one list, and connects to the addresses that were judged. A name that leads somewhere else a moment later leads nowhere.
import { execFile } from "node:child_process";
import { request as overHttp } from "node:http";
import { request as overTls } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";

/** Statuses whose answer has no body, which a `Response` insists on. */
const BARE = new Set([204, 205, 304]);

/**
 * `program` is the kernel's `temper-blood` and `list` the file of what may be reached besides the public internet.
 * Answers with `within(forge)`, the two things that are done for a connection of that forge:
 *
 *   `judge(url)`  where a request to it may go, `{ addresses, listed }`, or an error that says why nowhere
 *   `fetch(url, { method, headers, body, signal })`  a `fetch` that goes there and follows no redirect
 */
export function outbound({ program, list }) {
  const within = (forge) => {
    async function judge(address) {
      let url;
      try { url = new URL(address); } catch { throw new Error("the provider's address is not an address"); }
      const said = await new Promise((done, failed) => {
        execFile(program, ["outbound", "--allow", list, "--tenant", forge, url.href], { timeout: 15_000 }, (error, out) => {
          try { done(JSON.parse(out)); } catch { failed(new Error(`the provider's address could not be checked: ${error?.message ?? "no answer"}`)); }
        });
      });
      if (said.refused) throw new Error(`the provider's address is refused: ${said.refused}`);
      // What goes there has a key and people's questions in it.
      if (url.protocol !== "https:" && !said.listed) throw new Error("the provider's address has to start with https://");
      return { ...said, url };
    }
    async function send(address, { method = "GET", headers = {}, body, signal } = {}) {
      signal?.throwIfAborted();
      const { addresses, url } = await judge(address);
      const at = addresses.map((one) => ({ address: one, family: isIP(one) }));
      // The one lookup was the kernel's. A connection is not kept for the next request, which is judged for itself.
      const lookup = (host, options, done) => (options.all ? done(null, at) : done(null, at[0].address, at[0].family));
      return new Promise((done, failed) => {
        const asking = (url.protocol === "https:" ? overTls : overHttp)(url, { method, headers: { "User-Agent": "molten", ...headers }, lookup, agent: false, signal }, (answer) => {
          if (answer.statusCode >= 300 && answer.statusCode < 400 && answer.headers.location) {
            answer.destroy();
            return failed(new Error("the provider sends its callers on to another address, which is not followed"));
          }
          const bare = BARE.has(answer.statusCode);
          if (bare) answer.resume();
          done(new Response(bare ? null : Readable.toWeb(answer), { status: answer.statusCode, headers: Object.entries(answer.headers).flatMap(([name, value]) => [value].flat().map((one) => [name, one])) }));
        });
        asking.on("error", failed);
        asking.end(body);
      });
    }
    return { judge, fetch: send };
  };
  return { within };
}
