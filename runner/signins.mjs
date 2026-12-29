// Signing in at OpenAI, for a connection that is paid for with a person's ChatGPT plan, and keeping it signed in.
//
// The steps go over the connection's record (`Connection` in system/molten.blood), since that is all a browser and
// the runner have between them:
//
//   its owner asks         add_signing_in, or sign_in later: the runner begins, and keeps what proves later that the answer is to this
//   the runner answers     sign_in_at      with the address at OpenAI, which the owner opens in their browser
//   OpenAI sends the browser back to 127.0.0.1, which is the browser's own machine:
//     where Molten runs on it too, the runner listens there and is done;
//     anywhere else nothing answers, and the owner hands on the address that the browser was sent to: came_back
//   the runner ends it     signed_in       with the credentials, sealed to its own key, or `not_signed_in` with why
//
// The address that comes back is of no use to anybody else: OpenAI gives nothing for it without the verifier, which
// never leaves this process. A runner that was started anew has none of its own, so it begins again.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import * as chatgpt from "./harness/openai-chatgpt.mjs";
import { seal } from "./sealing.mjs";

const AUTH = "openai-chatgpt";
const PATH = "/auth/callback";
/** How long somebody may take to sign in. */
const PATIENCE = 30 * 60_000;
/** Credentials are renewed when they are good for less than a run may take. */
const AHEAD = 11 * 60_000;

/** The settings of a connection say that it is signed in to, and not reached with a key. */
export const signsIn = (row) => { try { return row.fields.kind === "native" && JSON.parse(row.fields.settings || "{}").auth === AUTH; } catch { return false; } };

/** What its credentials are sealed for. Not what a key is, so that they are never sent anywhere as if they were one. */
const boundTo = (id) => `${id}/signed-in`;

/**
 * `molten(method, path, body)` asks the node as the runner. `openai` may name a stand-in: `{ endpoints, baseUrl }`,
 * and `port` is where the browser is sent back to on its own machine, if that one is free.
 */
export function followSignIns({ molten, sealing, openai = {}, port = 1455, signal, log }) {
  const { endpoints = chatgpt.ENDPOINTS, baseUrl } = openai;
  // This installation's id at OpenAI, which stays as long as the runner's key does.
  const hash = createHash("sha256").update(`molten host ${sealing.publicJwk.n}`).digest("hex");
  const hostId = `urn:uuid:${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
  const begun = new Map(); // connection id -> { pending, credentials, timer }
  const held = new Map(); // connection id -> its credentials as they are now, which the record may be behind
  const turns = new Map(); // connection id -> the end of what is done with its credentials, one thing at a time
  const move = (id, name, input) => molten("POST", `Connection('${encodeURIComponent(id)}')/App.${name}`, input);
  const sealed = (id, credentials) => seal(sealing.publicJwk, JSON.stringify(credentials), boundTo(id));

  // ---- Where the browser comes back to, when it is on this machine

  let listener = null; // { port, server }, or a promise of it, while somebody is signing in

  async function listen() {
    listener ??= (async () => {
      const server = createServer(async (request, response) => {
        const came = new URL(request.url, "http://127.0.0.1");
        const id = came.pathname === PATH && [...begun].find(([, one]) => one.pending.state === came.searchParams.get("state"))?.[0];
        const say = (status, words) => response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" }).end(words);
        if (!id) return say(404, "No sign-in waits here. Start it again in Molten.");
        const why = await finish(id, came.toString());
        say(why ? 400 : 200, why ? `The sign-in did not work: ${why}\nGo back to Molten and start it again.` : "You are signed in. Close this tab and go back to Molten.");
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

  /** The credentials that a connection holds, or null. */
  const holds = (row) => {
    if (held.has(row.id)) return held.get(row.id);
    try { return JSON.parse(sealing.unseal(row.fields.sealed, boundTo(row.id))); } catch { return null; }
  };

  async function begin(row) {
    const at = await listen();
    const before = holds(row);
    // The ID token of the last time would go into the address, and that is kept in a record. Without it OpenAI asks
    // which account it is.
    const credentials = before && { ...before, idToken: null };
    const { url, pending } = chatgpt.beginSignIn({ hostId, appName: "Molten", redirectUri: `http://127.0.0.1:${at}${PATH}`, credentials, endpoints });
    const timer = setTimeout(() => { over(row.id); move(row.id, "not_signed_in", { why: "Nobody signed in within half an hour." }).catch(() => {}); }, PATIENCE);
    timer.unref();
    begun.set(row.id, { pending, credentials, timer });
    await move(row.id, "sign_in_at", { url });
  }

  /** End a sign-in with the address the browser was sent back to. Answers with why it did not work, or "". */
  async function finish(id, callback) {
    const one = begun.get(id);
    if (!one) return "it was over already.";
    over(id);
    try {
      const credentials = await chatgpt.finishSignIn({ pending: one.pending, callback, credentials: one.credentials, endpoints });
      await move(id, "signed_in", { sealed: await sealed(id, credentials) });
      held.set(id, credentials);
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
    if (status !== "Live") { over(row.id); held.delete(row.id); return; }
    if (!signsIn(row) || !["asked", "open", "answered"].includes(signing)) return;
    if (signing === "open" && begun.has(row.id)) return;
    const key = `${row.id}/${row.position}`;
    if (doing.has(key)) return;
    doing.add(key);
    (async () => {
      if (signing !== "answered") { over(row.id); return begin(row); }
      if (!begun.has(row.id)) return move(row.id, "not_signed_in", { why: "Molten was started anew while you signed in." });
      let callback;
      try { callback = callbackOf(sealing.unseal(row.fields.answer, row.id)); } catch { callback = null; }
      if (callback) return finish(row.id, callback);
      over(row.id);
      return move(row.id, "not_signed_in", { why: "That was not the address of the page that did not open." });
    })().catch((error) => log(`connection ${row.id}: its sign-in did not go on: ${error.message}`)).finally(() => doing.delete(key));
  }

  // ---- Using what was signed in

  /** Keep what came of a renewal. Until the node has it a restart loses the sign-in, so a node that is away is asked again. */
  async function keep(id, credentials) {
    const input = { sealed: await sealed(id, credentials) };
    for (let wait = 200; ; wait *= 4) {
      try { return await move(id, "keep", input); } catch (error) {
        if (wait > 4000) return log(`connection ${id}: its renewed sign-in was not kept: ${error.message}`);
        await new Promise((done) => setTimeout(done, wait));
      }
    }
  }

  /**
   * An opened connection with its token for now in place of a key, renewed first where it is due. A renewal spends the
   * token before it, so two of one connection never go at once, and what comes of it is kept at the node.
   */
  function ready(row, opened) {
    const turn = (turns.get(row.id) ?? Promise.resolve()).catch(() => {}).then(async () => {
      let credentials = holds(row);
      if (!credentials) throw new Error("nobody is signed in to it, and its owner does that in Settings");
      if (chatgpt.stale(credentials, Date.now() + AHEAD)) {
        try {
          credentials = await chatgpt.refresh(credentials, { endpoints });
        } catch (error) {
          log(`connection ${row.id}: its sign-in could not be renewed: ${error.message}`);
          // A provider that could not be reached is one thing, and one that wants a new sign-in another.
          throw error.code ? new Error("its sign-in has ended, and its owner signs in again in Settings") : new Error(`its sign-in could not be renewed: ${error.message}`);
        }
        held.set(row.id, credentials);
        await keep(row.id, credentials);
      }
      return { ...opened, ...(baseUrl ? { baseUrl } : {}), endpoints, secret: JSON.stringify(credentials), account: credentials.email ?? "" };
    });
    turns.set(row.id, turn);
    return turn;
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
