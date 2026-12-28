// The runner: takes up what people ask the agent, has a model work on it with the node's own tools, and writes
// what it does and what it answers back as moves of the turn.
//
// A turn is a record of Molten's own automaton. The runner follows them as the role `runner`, which may do no more
// than take turns up, note steps, end them, and bind an app that an agent built to the place it was built in.
// The agent itself works as the person who asked: its token has their role in the turn's place and no other, so
// the node's policy decides what it may do, and a move it refuses is noted as refused.
//
// The model never has that token. It reaches the node's MCP connector through `toolGate`, which adds the token and
// lets a call through only if it is about an app of the turn's place.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const TURN_MS = 10 * 60_000;
const AT_ONCE = 3;
/** The tools that read and change nothing, which are not worth a line in the turn unless they are refused. */
const QUIET = new Set(["whoami", "find_app", "inspect_app", "construction_manual", "app_history"]);
/** The tools that are about one app, and the argument that names it. */
const ABOUT = { inspect_app: "app", use_app: "app", evolve_app: "app", set_app_interface: "app", app_history: "app", delete_app: "app", set_app_hook: "app", replicate_app: "from" };
const MAKES = { construct_app: "app", replicate_app: "name" };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (text, most) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);

/**
 * `mint({ subject, roles, agent, agentKind, ttl })` signs a token the node takes. `backend.run({ system,
 * prompt, mcpUrl, signal })` has a model answer `prompt` with the tools at `mcpUrl`, and gives its last words.
 */
export async function startRunner({ gateway, mcp, port, mint, backend, log = () => {} }) {
  const stopping = new AbortController();
  const gates = new Map(); // secret -> turn context
  const chats = new Map(); // chat -> Map<turn id, row>
  const taken = new Set();
  let running = 0;
  const waiting = [];

  let own = { token: null, until: 0 };
  const ownToken = () => {
    if (Date.now() > own.until) own = { token: mint({ subject: "molten-runner", roles: ["runner"], ttl: 300 }), until: Date.now() + 240_000 };
    return own.token;
  };

  /** One request about Molten's own records, as the runner. */
  async function molten(method, path, body) {
    const headers = { Authorization: `Bearer ${ownToken()}` };
    if (method === "POST") Object.assign(headers, { "Content-Type": "application/json", "Idempotency-Key": randomBytes(12).toString("hex") });
    const answer = await fetch(`${gateway}/api/automatons/molten/tdata/${path}`, { method, headers, body: body && JSON.stringify(body), signal: method === "GET" ? stopping.signal : undefined });
    const said = await answer.json().catch(() => null);
    if (!answer.ok) throw Object.assign(new Error(said?.why ?? said?.error ?? `Molten answered ${answer.status}`), { status: answer.status });
    return said;
  }
  const move = (turn, name, input = {}) => molten("POST", `Turn('${turn}')/App.${name}`, input);

  // ---- The gate between a model and the node's tools

  const text = (id, words, isError = false) => ({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: words }], isError } });

  /** Answer one MCP message of a turn's model: let it through to the connector as the asker's agent, or refuse it. */
  async function toolGate(ctx, message) {
    const forward = async () => {
      const answer = await fetch(mcp, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${ctx.token}` }, body: JSON.stringify(message) });
      return answer.status === 202 || answer.status === 204 ? null : answer.json();
    };
    if (message.method !== "tools/call") return forward();
    const { name, arguments: args = {} } = message.params ?? {};
    const about = ABOUT[name] ? String(args[ABOUT[name]] ?? "") : "";
    const note = (outcome, said) => { if (outcome !== "ok" || !QUIET.has(name)) ctx.note({ tool: String(name), app: about || String(args[MAKES[name]] ?? ""), outcome, said: short(said, 400) }); };

    if (name === "find_app") return text(message.id, JSON.stringify({ place: ctx.place.title, apps: [...ctx.apps] }));
    if (ABOUT[name] && !ctx.apps.has(about)) {
      const why = `There is no app \`${about}\` in ${ctx.place.title}. Its apps are: ${[...ctx.apps].join(", ") || "none yet"}.`;
      note("refused", why);
      return text(message.id, why, true);
    }
    const said = await forward();
    const result = said?.result;
    const words = result?.content?.map((c) => c.text ?? "").join("\n") ?? said?.error?.message ?? "";
    if (!result || result.isError) {
      // The node says in its own words why not. A caller whom the policy does not let is one thing, anything else another.
      note(/not_allowed|NoMatchingPermit|forbid/i.test(words) ? "refused" : "failed", words);
      return said;
    }
    const made = MAKES[name] && (result.structuredContent?.app ?? result.structuredContent?.name ?? args[MAKES[name]]);
    if (made) {
      ctx.apps.add(String(made));
      await ctx.built(String(made));
    }
    note("ok", String(args.why ?? (name === "use_app" ? `${args.thing} ${args.move}` : "")));
    return said;
  }

  const server = createServer(async (request, response) => {
    const ctx = gates.get(request.url.split("/")[2] ?? "");
    const answer = (status, body) => { response.writeHead(status, { "Content-Type": "application/json" }); response.end(body === null ? "" : JSON.stringify(body)); };
    if (!ctx) return answer(404, { error: "no such turn" });
    if (request.method !== "POST") return answer(405, { error: "this path takes POST" });
    try {
      let raw = "";
      for await (const chunk of request) raw += chunk;
      const said = await toolGate(ctx, JSON.parse(raw));
      answer(said === null ? 202 : 200, said);
    } catch (error) {
      answer(502, { jsonrpc: "2.0", id: null, error: { code: -32000, message: String(error.message ?? error) } });
    }
  });
  await new Promise((done, failed) => server.once("error", failed).listen(port, "127.0.0.1", done));

  // ---- One turn

  const guide = readFileSync(join(here, "guide.md"), "utf8");

  async function run(row) {
    const id = row.id;
    const { asker, place: placeId, chat, app, text: asked } = row.fields;
    try {
      await move(id, "start");
    } catch {
      return; // Somebody else took it up, or it has ended.
    }
    const secret = randomBytes(24).toString("hex");
    const ending = new AbortController();
    const timer = setTimeout(() => ending.abort(), TURN_MS);
    const beat = setInterval(() => move(id, "still").catch(() => {}), 45_000);
    // Steps are noted one after another, in the order they were made.
    let notes = Promise.resolve();
    try {
      const place = await molten("GET", `Place('${encodeURIComponent(placeId)}')`).catch(() => null);
      const role = place?.fields.members[asker];
      if (!role) throw new Error("You are not in this place.");
      const ctx = {
        place: { id: placeId, title: place.fields.title },
        apps: new Set(place.fields.apps),
        token: mint({ subject: asker, roles: [role], agent: "molten-agent", agentKind: "assistant", ttl: TURN_MS / 1000 + 60 }),
        note: (step) => { notes = notes.then(() => move(id, "note", step)).catch((error) => log(`turn ${id}: a step was not noted: ${error.message}`)); },
        built: async (name) => {
          // The place takes one app in at a time, and says so until the last one has settled.
          for (let tries = 0; tries < 40; tries++) {
            const done = await molten("POST", `Place('${encodeURIComponent(placeId)}')/App.built`, { app: name }).then(() => true, () => false);
            if (done) return;
            await sleep(50);
          }
          log(`turn ${id}: ${name} was built and is in no place`);
        },
      };
      gates.set(secret, ctx);
      const before = [...(chats.get(chat)?.values() ?? [])]
        .filter((t) => t.id !== id && t.fields.asker === asker && t.fields.status === "Done")
        .sort((a, b) => a.fields.created - b.fields.created).slice(-12)
        .map((t) => `They asked: ${t.fields.text}\nYou answered: ${t.fields.reply}`).join("\n\n");
      const system = [
        guide,
        `You are working for ${place.fields.names[asker]}, who is ${role} in the place "${place.fields.title}".`,
        `The apps in this place: ${[...ctx.apps].join(", ") || "none yet"}.`,
        app ? `They are looking at the app \`${app}\` as they ask.` : "They are on the place's home screen as they ask.",
        before && `Earlier in this conversation:\n\n${before}`,
      ].filter(Boolean).join("\n\n");
      const reply = await backend.run({ system, prompt: asked, mcpUrl: `http://127.0.0.1:${port}/t/${secret}`, signal: ending.signal });
      await notes;
      await move(id, "finish", { reply: short(String(reply ?? "").trim() || "Done.", 16000) });
    } catch (error) {
      await notes;
      const why = ending.signal.aborted ? "This took too long, so it was stopped." : String(error.message ?? error);
      log(`turn ${id} failed: ${why}`);
      await move(id, "abandon", { why: short(why || "The agent failed.", 400) }).catch(() => {});
    } finally {
      gates.delete(secret);
      clearTimeout(timer);
      clearInterval(beat);
    }
  }

  function pump() {
    while (running < AT_ONCE && waiting.length > 0) {
      const row = waiting.shift();
      running++;
      run(row).finally(() => { running--; pump(); });
    }
  }

  function take(rows) {
    for (const row of rows) {
      const chat = chats.get(row.fields.chat) ?? chats.set(row.fields.chat, new Map()).get(row.fields.chat);
      chat.set(row.id, row);
      if (row.fields.status !== "Asked" || taken.has(row.id)) continue;
      taken.add(row.id);
      waiting.push(row);
    }
    pump();
  }

  // ---- Following the turns

  (async () => {
    let after = null;
    let wait = 500;
    while (!stopping.signal.aborted) {
      try {
        if (after === null) {
          const start = await molten("GET", "$events?set=Turn&timeout_ms=0");
          let page = "Turn?$top=500";
          while (page) {
            const said = await molten("GET", page);
            take(said.rows);
            page = said.next ? `Turn${said.next}&$top=500` : null;
          }
          after = start.after;
        }
        const asked = Date.now();
        const said = await molten("GET", `$events?set=Turn&after=${after}`);
        after = said.after;
        take(said.rows);
        if (said.rows.length === 0 && Date.now() - asked < 1000) await sleep(1000);
        wait = 500;
      } catch (error) {
        if (stopping.signal.aborted) return;
        log(`the runner could not read the turns: ${error.message}`);
        await sleep(wait);
        wait = Math.min(wait * 2, 15_000);
      }
    }
  })();

  return {
    stop: async () => {
      stopping.abort();
      await new Promise((done) => server.close(done));
    },
  };
}
