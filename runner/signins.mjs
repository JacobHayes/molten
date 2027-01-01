// Signing in at OpenAI, for a connection that is paid for with a person's ChatGPT plan, and keeping it signed in.
//
// The steps go over the connection's record (`Connection` in system/quicksilver.blood), since that is all a browser and
// the runner have between them:
//
//   its owner asks         add_signing_in, or sign_in later: the runner begins, and keeps what proves later that the answer is to this
//   the runner answers     sign_in_at      with the address at OpenAI, which the owner opens in their browser
//   OpenAI sends the browser back to 127.0.0.1, which is the browser's own machine:
//     where Quicksilver runs on it too, the runner listens there and is done;
//     anywhere else nothing answers, and the owner hands on the address that the browser was sent to: came_back
//   the runner ends it     signed_in       with whose account it is, or `not_signed_in` with why
//
// The address that comes back is of no use to anybody else: OpenAI gives nothing for it without the verifier, which
// never leaves this process. A runner that was started anew has none of its own, so it begins again.
//
// What is secret about a sign-in, the token to ask with and the one to renew it with, goes to the node's vault as soon
// as OpenAI gives it (`keys.mjs`), and is only named from then on.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { keyOf, renewalOf } from "../system/keys.mjs";
import * as chatgpt from "./harness/openai-chatgpt.mjs";
import { named } from "./keys.mjs";

const AUTH = "openai-chatgpt";
const PATH = "/auth/callback";
/** How long somebody may take to sign in. */
const PATIENCE = 30 * 60_000;
/** Credentials are renewed when they are good for less than a run may take. */
const AHEAD = 11 * 60_000;

/** The settings of a connection say that it is signed in to, and not reached with a key. */
export const signsIn = (row) => { try { return row.fields.kind === "native" && JSON.parse(row.fields.settings || "{}").auth === AUTH; } catch { return false; } };

/** What of the credentials is no secret, which the connection's record holds. */
const accountOf = ({ clientId, hostId, subject, email, expiresAt, scopes }) => ({ clientId, hostId, subject, email, expiresAt, scopes });

/**
 * `quicksilver(method, path, body)` asks the node as the runner. `openai` may name a stand-in: `{ endpoints, baseUrl
 * }`, and `port` is where the browser is sent back to on its own machine, if that one is free.
 * What the vault does not take is tried again after `again` milliseconds, then after four times as long, three times.
 */
export function followSignIns({ quicksilver, keys, openai = {}, port = 1455, again = 200, signal, log }) {
  const { endpoints = chatgpt.ENDPOINTS, baseUrl } = openai;
  // This installation's id at OpenAI, which stays as long as the node's key does.
  const hostId = async () => {
    const hash = createHash("sha256").update(`quicksilver host ${await keys.sealTo()}`).digest("hex");
    return `urn:uuid:${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
  };
  const begun = new Map(); // connection id -> { pending, account, timer }
  const offered = new Map(); // connection id -> the address that its owner was last given, also once that sign-in is over
  const held = new Map(); // connection id -> its account as it is now, which the record may be behind
  const turns = new Map(); // connection id -> the end of what is done with its tokens, one thing at a time
  const unkept = new Map(); // connection id -> what a renewal gave that the vault did not take yet
  const inTurn = (id, work) => {
    const turn = (turns.get(id) ?? Promise.resolve()).catch(() => {}).then(work);
    turns.set(id, turn);
    return turn;
  };
  const move = (id, name, input) => quicksilver("POST", `Connection('${encodeURIComponent(id)}')/App.${name}`, input);
  /** Put the tokens in the vault: first the one that there is no other way to have again. */
  async function put(id, { accessToken, refreshToken }) {
    if (refreshToken) await keys.put(renewalOf(id), refreshToken, endpoints.token);
    await keys.put(keyOf(id), accessToken, baseUrl ?? chatgpt.RESOURCE);
  }

  // ---- Where the browser comes back to, when it is on this machine

  let listener = null; // { port, server }, or a promise of it, while somebody is signing in

  async function listen() {
    listener ??= (async () => {
      const server = createServer(async (request, response) => {
        const came = new URL(request.url, "http://127.0.0.1");
        const id = came.pathname === PATH && [...begun].find(([, one]) => one.pending.state === came.searchParams.get("state"))?.[0];
        const say = (status, words) => response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" }).end(words);
        if (!id) return say(404, "No sign-in waits here. Start it again in Quicksilver.");
        const why = await finish(id, came.toString());
        say(why ? 400 : 200, why ? `The sign-in did not work: ${why}\nGo back to Quicksilver and start it again.` : "You are signed in. Close this tab and go back to Quicksilver.");
      });
      const on = (at) => new Promise((done, failed) => server.once("error", failed).listen(at, "127.0.0.1", () => { server.off("error", failed); done(); }));
      // Another program may be waiting for its own sign-in there. Any port will do, as OpenAI takes each.
      await on(port).catch(() => on(0));
      server.unref();
      return { port: server.address().port, server };
    })();
    return (await listener).port;
  }
  function over(id) {
    clearTimeout(begun.get(id)?.timer);
    begun.delete(id);
    if (begun.size > 0 || !listener) return;
    const was = listener;
    listener = null;
    was.then(({ server }) => server.close(), () => {});
  }
  signal.addEventListener("abort", () => { for (const id of [...begun.keys()]) over(id); });

  // ---- The steps

  /** The account that a connection is signed in to, or null. */
  const holds = (row) => {
    if (held.has(row.id)) return held.get(row.id);
    try { return JSON.parse(row.fields.account); } catch { return null; }
  };

  async function begin(row) {
    const at = await listen();
    const account = holds(row);
    const { url, pending } = chatgpt.beginSignIn({ hostId: account?.hostId ?? await hostId(), appName: "Quicksilver", redirectUri: `http://127.0.0.1:${at}${PATH}`, credentials: account, endpoints });
    const timer = setTimeout(() => { over(row.id); move(row.id, "not_signed_in", { why: "Nobody signed in within half an hour." }).catch(() => {}); }, PATIENCE);
    timer.unref();
    begun.set(row.id, { pending, account, timer });
    offered.set(row.id, url);
    await move(row.id, "sign_in_at", { url });
  }

  /** End a sign-in with the address the browser was sent back to. Answers with why it did not work, or "". */
  async function finish(id, callback) {
    const one = begun.get(id);
    if (!one) return "it was over already.";
    over(id);
    try {
      const credentials = await chatgpt.finishSignIn({ pending: one.pending, callback, credentials: one.account, endpoints });
      // A renewal of what it was signed in with before may be under way, and what that gives is not to go over this.
      await inTurn(id, async () => {
        await put(id, credentials);
        unkept.delete(id);
        const account = accountOf(credentials);
        held.set(id, account);
        await move(id, "signed_in", { account: JSON.stringify(account) });
      });
      return "";
    } catch (error) {
      log(`connection ${id}: nobody was signed in: ${error.message}`);
      const why = `${String(error.message ?? error).replace(/^./, (c) => c.toUpperCase()).replace(/\.*$/, "")}.`.slice(0, 500);
      await move(id, "not_signed_in", { why }).catch(() => {});
      return why;
    }
  }

  const doing = new Set(); // what is being done for a record as it stands, so that hearing of it twice does it once

  /** A connection is new here or has changed. */
  function heard(row) {
    const { status, signing } = row.fields;
    if (status !== "Live") { over(row.id); offered.delete(row.id); held.delete(row.id); unkept.delete(row.id); return; }
    if (!signsIn(row) || !["asked", "open", "answered"].includes(signing)) return;
    // One that is open and not begun is of a runner before this one. What this one opened may be heard of only after the
    // browser came back, and is not begun again then.
    if (signing === "open" && (begun.has(row.id) || offered.get(row.id) === row.fields.signing_says)) return;
    const key = `${row.id}/${row.position}`;
    if (doing.has(key)) return;
    doing.add(key);
    (async () => {
      if (signing !== "answered") { over(row.id); return begin(row); }
      if (!begun.has(row.id)) return move(row.id, "not_signed_in", { why: "Quicksilver was started anew while you signed in." });
      let callback;
      try { callback = callbackOf(row.fields.answer); } catch { callback = null; }
      if (callback) return finish(row.id, callback);
      over(row.id);
      return move(row.id, "not_signed_in", { why: "That was not the address of the page that did not open." });
    })().catch((error) => log(`connection ${row.id}: its sign-in did not go on: ${error.message}`)).finally(() => doing.delete(key));
  }

  // ---- Using what was signed in

  /**
   * Keep what came of a renewal. It spent the token before it, so until the vault has it there is no other way to go on: a
   * node that is away is asked again, and the next use begins with it. Throws while the vault does not have it.
   */
  async function keep(id, credentials) {
    unkept.set(id, credentials);
    for (let wait = again; ; wait *= 4) {
      try {
        if (unkept.has(id)) await put(id, credentials);
        unkept.delete(id);
        return await move(id, "keep", { account: JSON.stringify(accountOf(credentials)) });
      } catch (error) {
        if (error.removed) unkept.delete(id);
        if (error.removed || wait > again * 20) {
          log(`connection ${id}: its renewed sign-in was not kept: ${error.message}`);
          // The record only says how long it lasts. One that is behind has it renewed once more after a restart.
          if (error.removed || unkept.has(id)) throw new Error(`what its sign-in was renewed with was not kept: ${error.message}`);
          return;
        }
        await new Promise((done) => setTimeout(done, wait));
      }
    }
  }

  /**
   * An opened connection with the name of its token in place of a key's, renewed first where it is due. A renewal spends the
   * token before it, so two of one connection never go at once, and what comes of it is kept at the node.
   */
  function ready(row, opened) {
    return inTurn(row.id, async () => {
      if (unkept.has(row.id)) await keep(row.id, unkept.get(row.id));
      let account = holds(row);
      const fetch = keys.within(row.fields.forge);
      if (!account) throw new Error("nobody is signed in to it, and its owner does that in Settings");
      if (chatgpt.stale(account, Date.now() + AHEAD)) {
        let credentials;
        try {
          credentials = await chatgpt.refresh({ ...account, refreshToken: named(renewalOf(row.id)) }, { fetch, endpoints });
        } catch (error) {
          log(`connection ${row.id}: its sign-in could not be renewed: ${error.message}`);
          // A provider that could not be reached is one thing, and one that wants a new sign-in another.
          throw error.code ? new Error("its sign-in has ended, and its owner signs in again in Settings") : new Error(`its sign-in could not be renewed: ${error.message}`);
        }
        // What OpenAI did not give anew stays in the vault as it is.
        if (credentials.refreshToken === named(renewalOf(row.id))) credentials.refreshToken = null;
        account = accountOf(credentials);
        held.set(row.id, account);
        await keep(row.id, credentials);
      }
      return { ...opened, ...(baseUrl ? { baseUrl } : {}), fetch, endpoints, secret: JSON.stringify({ ...account, accessToken: named(keyOf(row.id)) }), account: account.email ?? "" };
    });
  }

  return { heard, ready };
}

/** The address a person handed on, as they copied it: whole, without `http://`, or only from its `?` on. Null for anything else. */
export function callbackOf(text) {
  const said = String(text ?? "").trim();
  const query = said.slice(said.indexOf("?"));
  if (!said.includes("?") || !/^\?\S+$/.test(query)) return null;
  const params = new URLSearchParams(query);
  return params.has("state") && (params.has("code") || params.has("error")) ? `http://127.0.0.1${PATH}${query}` : null;
}
