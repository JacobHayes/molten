// Stands in for the harness in the checks, so that a run does the same thing each time. It is a real client of
// the tools it is given: what it changes is changed, and what is refused is refused by the node. It knows one kind
// of connection, which calls no provider, and writes its answer in pieces as a model does.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const file = (path) => readFileSync(join(root, path), "utf8");

export const describeKinds = () => [{
  kind: "native", title: "A model by API", secret: "optional", models: "fetched",
  fields: [{ name: "api", required: true, values: ["openai-completions"] }, { name: "baseUrl", required: false }, { name: "model", required: true }],
  note: "The stand-in for the checks.",
}, { kind: "machine", title: "Agent program on a machine", secret: "none", models: "fetched", fields: [], note: "The stand-in for the checks." }];

export const checkConnection = async (connection) => (connection.model === "stub-wrong" ? { ok: false, reason: "the provider did not take the key" } : { ok: true, models: [{ id: "stub-1", name: "Stub One" }, { id: "stub-2", name: "Stub Two" }], model: connection.model ?? null });

export function createBackend(connection) {
  return {
    async run({ system = "", prompt, files = [], history = [], mcpUrl, signal, onEvent = () => {} }) {
      // In pieces, with a pause, so that whoever watches sees it grow. A run that is stopped says no more.
      const say = async (words) => {
        for (const piece of words.match(/[\s\S]{1,40}/g) ?? []) {
          if (signal?.aborted) throw new Error("stopped");
          onEvent({ type: "text", text: piece });
          // One that is asked to ends by being stopped alone, however slow the machine is.
          if (/until you are stopped/i.test(prompt) && !signal?.aborted) await new Promise((r) => signal.addEventListener("abort", r, { once: true }));
          if (/slowly/i.test(prompt)) await new Promise((r) => setTimeout(r, 400));
        }
      };
      // What a provider, an agent's program or a model that goes on too long ends a run with, in their own words.
      const ends = ENDS.find(([asked]) => asked.test(prompt))?.[1];
      if (ends) {
        if (ends.text) await say(ends.text);
        onEvent({ type: "stop", stopReason: ends.stopReason });
        return { text: "", usage: { inputTokens: 1, outputTokens: 1 }, ...ends };
      }
      let text;
      try {
        text = await answer({ system, prompt, files, history, mcpUrl, connection, say, onEvent });
        await say(text);
      } catch (error) {
        if (!signal?.aborted) throw error;
        onEvent({ type: "stop", stopReason: "cancelled" });
        return { stopReason: "cancelled", text: "", usage: undefined };
      }
      const usage = { inputTokens: prompt.length, outputTokens: text.length };
      onEvent({ type: "usage", ...usage });
      onEvent({ type: "stop", stopReason: "end_turn" });
      return { stopReason: "end_turn", text, usage };
    },
  };
}

/** The raw words that must never reach a person as they are: each has an address or an id of the provider's in it. */
export const RAW = {
  credit: "the provider answered 402: This request requires more credits, or fewer max_tokens. You requested up to 64000 tokens, but can only afford 211. To increase, visit https://openrouter.ai/settings/credits and upgrade to a paid account (402)",
  declined: "API Error: Claude Code is unable to respond to this request, which appears to violate our Usage Policy (https://www.anthropic.com/legal/aup). Try rephrasing the request or attempting a different approach. Request ID: req_011CXstandin000000000000",
};
const ENDS = [
  [/out of credit/i, { stopReason: "error", error: RAW.credit }],
  [/something the model declines/i, { stopReason: "end_turn", text: RAW.declined }],
  [/go on for ever/i, { stopReason: "max_turn_requests", text: "Next I will look at the third of the" }],
];

async function answer({ system, prompt, files, history, mcpUrl, connection, say, onEvent }) {
  let calls = 0;
  const tool = async (name, args) => {
    // As a harness says it: the text that came before this was said on the way, and is not the answer.
    onEvent({ type: "tool_call", id: `call-${calls + 1}`, title: name, status: "in_progress", input: args });
    const answer = await fetch(mcpUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++calls, method: "tools/call", params: { name, arguments: args } }) });
    const { result } = await answer.json();
    return { ok: !result.isError, text: result.content.map((c) => c.text ?? `[${c.type}, ${c.mimeType}, ${c.data?.length}]`).join("\n") };
  };

  if (/build .*chores/i.test(prompt)) {
    const made = await tool("construct_app", { temper: file("templates/chores/chores.blood"), why: "A shared list of chores." });
    if (!made.ok) return `I could not build it: ${made.text}`;
    await tool("set_app_interface", { app: "chores", files: { "index.html": file("templates/chores/page.html") }, why: "The list itself." });
    await tool("set_app_interface", { app: "chores", page: "glance", title: "Chores to do", kind: "widget", files: { "index.html": file("templates/chores/widget.html") }, why: "What is open, at a glance." });
    return "I built Chores. It is on your home screen.";
  }
  if (/build .*palette/i.test(prompt)) {
    const made = await tool("construct_app", { temper: file("templates/palette/palette.blood"), why: "Themes of the forge's own." });
    if (!made.ok) return `I could not build it: ${made.text}`;
    await tool("set_app_interface", { app: "palette", files: { "index.html": file("templates/palette/page.html") }, why: "The themes, and a way to write one." });
    return "I built Palette. Write a theme there, and pick it under Manage this forge.";
  }
  const called = prompt.match(/build an app called (\w+)(?: titled "(.+?)")?( that an admin may delete)?/i);
  if (called) {
    const source = file("templates/chores/chores.blood").replace('name: "chores"', `name: "${called[1]}"`).replace("@temper.statement(", called[3] ? '@temper.statement("permit role(admin) on automaton delete")\n@temper.statement(' : "@temper.statement(");
    const made = await tool("construct_app", { temper: source, why: "They asked for it." });
    if (made.ok && called[2]) await tool("set_app_interface", { app: called[1], files: { "index.html": `<!doctype html><title>${called[2]}</title><h1>${called[2]}</h1>` }, why: "Its page." });
    return made.ok ? `I built ${called[1]}.` : `I could not build it: ${made.text}`;
  }
  // The files that came with the question, as the runner handed them over, and what `read_file` says of one.
  if (/what came with this/i.test(prompt)) return files.map((f) => `${f.name}: ${f.sort}, ${f.size} bytes, ${createHash("sha256").update(f.bytes).digest("hex").slice(0, 12)}${f.text ? `, "${f.text.slice(0, 60)}"` : ""}`).join("\n") || "Nothing.";
  const named = prompt.match(/read the file (\S+)/i);
  if (named) return (await tool("read_file", { ref: named[1] })).text;
  const command = prompt.match(/run `(.+?)` on (.+)/i);
  if (command) return (await tool("run_on_machine", { command: command[1], machine: command[2], reason: "They asked for it." })).text;
  // What the agent was told about the forge's apps before it used a tool.
  if (/which apps do you know/i.test(prompt)) return system.split("\n").filter((line) => line.startsWith("- `")).join("\n") || "None.";
  const gone = prompt.match(/delete (\w+)/i);
  if (gone) {
    const done = await tool("delete_app", { app: gone[1], name: gone[1] });
    return done.ok ? `${gone[1]} is deleted.` : `Shall I delete ${gone[1]} for good? ${done.text}`;
  }
  // Several records in one call.
  const several = prompt.match(/add these: (.+)/i);
  if (several) {
    const made = await tool("use_app", { app: "chores", thing: "Chore", move: "add", many: [...several[1].matchAll(/"(.+?)"/g)].map((m) => ({ input: { title: m[1] } })), why: "They asked for them." });
    return made.ok ? `That is done, or waits for a yes: ${made.text}` : `I could not: ${made.text}`;
  }
  // A model that says what it is about to do before each tool, and then answers, or says nothing more.
  const aloud = prompt.match(/think aloud and add "(.+?)"( and say no more)?/i);
  if (aloud) {
    await say("I will look at where I am first.");
    await tool("find_app", {});
    await say(aloud[2] ? `Here is "${aloud[1]}", added as you asked.` : "Now I will add it.");
    const made = await tool("use_app", { app: "chores", thing: "Chore", move: "add", input: { title: aloud[1] }, why: "They asked for it." });
    return aloud[2] ? "" : made.ok ? `Added "${aloud[1]}".` : "You may not add chores here.";
  }
  const add = prompt.match(/add "(.+)"/i);
  if (add) {
    const made = await tool("use_app", { app: "chores", thing: "Chore", move: "add", input: { title: add[1] }, why: "They asked for it." });
    return made.ok ? `Added "${add[1]}".` : "You may not add chores here.";
  }
  const peek = prompt.match(/look into ([\w/]+)/i);
  if (peek) {
    const seen = await tool("inspect_app", { app: peek[1] });
    return seen.ok ? `Here is ${peek[1]}.` : `I cannot reach ${peek[1]} from this forge.`;
  }
  if (/who pays/i.test(prompt)) return `This is paid for with ${connection.model}, key ${connection.secret ?? "none"}.`;
  if (/what did .* ask/i.test(prompt)) return `Before this: ${history.filter((h) => h.role === "user").map((h) => h.text).join(" | ") || "nothing"}.`;
  const show = prompt.match(/show me (\w+)/i);
  if (show) return SHOWS[show[1]] ?? "I have no such thing to show.";
  return "I only know a few tricks.";
}

/** Answers that put each kind of rich output in front of whoever draws them, with something hostile in each. */
const SHOWS = {
  markdown: "# A heading\n\nSome **bold** and a [link](https://example.com) and `code`.\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<img src=x onerror=\"parent.postMessage({hacked:1},'*')\">\n\n[bad](javascript:alert(1))",
  mermaid: "Here it is:\n\n```mermaid\ngraph TD\n  A[Ask] --> B[Run]\n  B --> C[Answer]\n```",
  svg: "```svg\n<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 100 40\"><script>parent.postMessage({hacked:1},'*')</script><rect width=\"100\" height=\"40\" fill=\"teal\"/><text x=\"10\" y=\"25\" fill=\"white\">drawn</text></svg>\n```",
  html: "```html\n<button id=\"b\">Press</button><p id=\"o\">not yet</p><script>b.onclick=()=>{o.textContent='pressed'};try{parent.quicksilver.move('Chore','x','add',{title:'hacked'})}catch(e){}</script>\n```",
};
