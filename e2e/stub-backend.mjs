// Stands in for the model in the end-to-end check, so that a turn does the same thing each time. It is a real
// client of the tools it is given: what it changes is changed, and what is refused is refused by the node.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const file = (path) => readFileSync(join(root, path), "utf8");

export async function run({ prompt, mcpUrl }) {
  let calls = 0;
  const tool = async (name, args) => {
    const answer = await fetch(mcpUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++calls, method: "tools/call", params: { name, arguments: args } }) });
    const { result } = await answer.json();
    return { ok: !result.isError, text: result.content.map((c) => c.text).join("\n") };
  };

  if (/build .*chores/i.test(prompt)) {
    const made = await tool("construct_app", { temper: file("apps/chores/chores.blood"), why: "A shared list of chores." });
    if (!made.ok) return `I could not build it: ${made.text}`;
    await tool("set_app_interface", { app: "chores", files: { "index.html": file("apps/chores/page.html") }, why: "The list itself." });
    await tool("set_app_interface", { app: "chores", page: "glance", title: "Chores to do", kind: "widget", files: { "index.html": file("apps/chores/widget.html") }, why: "What is open, at a glance." });
    return "I built Chores. It is on your home screen.";
  }
  if (/build .*palette/i.test(prompt)) {
    const made = await tool("construct_app", { temper: file("apps/palette/palette.blood"), why: "Themes of the place's own." });
    if (!made.ok) return `I could not build it: ${made.text}`;
    await tool("set_app_interface", { app: "palette", files: { "index.html": file("apps/palette/page.html") }, why: "The themes, and a way to write one." });
    return "I built Palette. Write a theme there, and pick it under Manage this place.";
  }
  const called = prompt.match(/build an app called (\w+)/i);
  if (called) {
    const made = await tool("construct_app", { temper: file("apps/chores/chores.blood").replace('name: "chores"', `name: "${called[1]}"`), why: "They asked for it." });
    return made.ok ? `I built ${called[1]}.` : `I could not build it: ${made.text}`;
  }
  const add = prompt.match(/add "(.+)"/i);
  if (add) {
    const made = await tool("use_app", { app: "chores", thing: "Chore", move: "add", input: { title: add[1] }, why: "They asked for it." });
    return made.ok ? `Added "${add[1]}".` : "You may not add chores here.";
  }
  const peek = prompt.match(/look into (\w+)/i);
  if (peek) {
    const seen = await tool("inspect_app", { app: peek[1] });
    return seen.ok ? `Here is ${peek[1]}.` : `I cannot reach ${peek[1]} from this place.`;
  }
  return "I only know a few tricks.";
}
