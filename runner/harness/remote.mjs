// An agent program that runs on somebody's machine, driven from here: both ends of what the runner and the machine say
// to each other over a live channel (`system/channel.mjs`). The machine starts the program with the sign-in that it has
// there and drives it as `createBackend` does (`drive`), and whatever the program asks of Quicksilver's tools comes
// back here and is asked from here (`runThere`), so the machine holds neither the run's rights nor its address.
//
//   to the machine   { turn: { settings, system, prompt, files, history, model } }   { check: { settings } }
//                    { cancel: true }   { answer: { id, status, body } }
//   from it          { event }   { ask: { id, message } }   { result }
//
// `settings` say how the program is started, and nothing of how it signs in: that is its own, on the machine. A turn that is answered
// from here says how it went in the same words whatever it was that answered (`index.mjs`).
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { checkConnection, createBackend } from "./index.mjs";
import { connectionTo } from "./programs.mjs";

const FAR_MS = 5000;
/** A file as `files.mjs` gives it, with its bytes as text for the way, and as it was. */
const each = (file, bytes) => ({ ...file, ...(file.bytes ? { bytes: bytes(file.bytes) } : {}), ...(file.scans ? { scans: file.scans.map((one) => ({ ...one, bytes: bytes(one.bytes) })) } : {}), members: undefined });
const pack = (file) => each(file, (bytes) => Buffer.from(bytes).toString("base64"));
const unpack = (file) => each(file, (text) => Buffer.from(text, "base64"));

// ---- In the runner

/** What the machine is told of a connection: how its owner has the program started, and which files its model takes. */
const settingsOf = ({ command, args, mcp, home, executable, takes }) => ({ command, args, mcp, home, executable, takes });

/**
 * Ask a machine for something and hear it through. `connection.reach` opens the channel, or throws with `plain`, a sentence for
 * a person, where the machine cannot be reached. Resolves to its `result`.
 */
async function there(connection, message, { mcpUrl, signal, onEvent = () => {} } = {}) {
  let done;
  const result = new Promise((over) => { done = over; });
  const failed = (error) => ({ ok: false, stopReason: "error", text: "", error: error.message, reason: error.message, ...(error.kind ? { errorCode: error.kind, code: error.kind } : {}), ...(error.plain ? { plain: error.plain } : {}) });
  const stopped = { stopReason: "cancelled", text: "" };
  if (signal?.aborted) return stopped;
  let talk;
  const cancel = () => {
    talk?.send({ cancel: true });
    setTimeout(() => done(stopped), talk ? FAR_MS : 0).unref();
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    talk = await connection.reach({
      onLost: (error) => done(failed(error)),
      onMessage: async ({ event, ask, result }) => {
        if (event) onEvent(event);
        if (result) done(result);
        if (!ask) return;
        const answer = await fetch(mcpUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ask.message) })
          .then(async (said) => ({ status: said.status, body: await said.text() }), (error) => ({ status: 502, body: JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32000, message: error.message } }) }));
        talk.send({ answer: { id: ask.id, ...answer } });
      },
    });
    if (signal?.aborted) cancel();
    else talk.send(message);
    return await result;
  } catch (error) {
    return failed(error);
  } finally {
    signal?.removeEventListener("abort", cancel);
    talk?.close();
  }
}

export async function runThere(connection, { system, prompt, files = [], history, mcpUrl, model, signal, onEvent = () => {} }) {
  let ended = false;
  const tell = (event) => { ended ||= event.type === "stop"; try { onEvent(event); } catch { /* A listener's fault is not the run's. */ } };
  const result = await there(connection, { turn: { settings: settingsOf(connection), system, prompt, files: files.map(pack), history, model, tools: !!mcpUrl } }, { mcpUrl, signal, onEvent: tell });
  if (!ended) tell({ type: "stop", stopReason: result.stopReason, ...(result.error ? { error: result.error } : {}) });
  return result;
}

/** How long a machine may take to say whether a program works: it may have to fetch the program's adapter first. */
const CHECK_MS = 60_000;
export async function checkThere(connection) {
  const result = await there(connection, { check: { settings: settingsOf(connection) } }, { signal: AbortSignal.timeout(CHECK_MS) });
  return result.stopReason === "cancelled" ? { ok: false, reason: "the program did not answer in time" } : result;
}

// ---- On the machine

/**
 * Drive the program `id` for whoever is at the other end. Gives `{ hear(message), stop() }`: what the other end says goes to
 * `hear`, and `send` takes what goes there. `stop` ends the program, which nobody waits for any more.
 */
export function drive(id, send) {
  const stopping = new AbortController();
  const waiting = new Map(); // the number of a question about the tools -> whoever waits for its answer
  let next = 0;
  /** Where the program finds Quicksilver's tools: an address on this machine that passes each question to the other end. */
  async function tools() {
    const secret = randomBytes(24).toString("hex");
    const server = createServer(async (request, response) => {
      const say = ({ status, body }) => { response.writeHead(status, { "Content-Type": "application/json" }); response.end(body); };
      if (request.url !== `/t/${secret}`) return say({ status: 404, body: "{}" });
      if (request.method !== "POST") return say({ status: 405, body: "{}" });
      let raw = "";
      for await (const chunk of request.setEncoding("utf8")) raw += chunk;
      let message;
      try { message = JSON.parse(raw); } catch { return say({ status: 400, body: "{}" }); }
      const number = ++next;
      waiting.set(number, say);
      send({ ask: { id: number, message } });
    });
    await new Promise((done, failed) => server.once("error", failed).listen(0, "127.0.0.1", done));
    return { url: `http://127.0.0.1:${server.address().port}/t/${secret}`, close: () => { server.close(); server.closeAllConnections(); } };
  }
  async function turn({ settings, files = [], tools: withTools, ...asked }) {
    let gate = null;
    try {
      gate = withTools ? await tools() : null;
      return await createBackend(connectionTo(id, settings)).run({ ...asked, files: files.map(unpack), mcpUrl: gate?.url, signal: stopping.signal, onEvent: (event) => send({ event }) });
    } catch (error) {
      return { stopReason: "error", text: "", error: String(error.message ?? error) };
    } finally {
      gate?.close();
    }
  }
  const check = async ({ settings }) => { try { return await checkConnection(connectionTo(id, settings)); } catch (error) { return { ok: false, reason: String(error.message ?? error) }; } };
  return {
    hear(message) {
      if (message.turn) turn(message.turn).then((result) => send({ result }));
      if (message.check) check(message.check).then((result) => send({ result }));
      if (message.cancel) stopping.abort();
      if (message.answer) { waiting.get(message.answer.id)?.(message.answer); waiting.delete(message.answer.id); }
    },
    stop: () => stopping.abort(),
  };
}
