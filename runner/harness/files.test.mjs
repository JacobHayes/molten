// What a model is handed of a file, through every way in: each wire API against a provider of our own, and an ACP agent.
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { look, partsOf, readOut } from "./files.mjs";
import { createBackend } from "./index.mjs";
import { aPdf, aPng, bodyOf, fakeMcp, serve } from "./testing.mjs";

const picture = aPng();
const given = async () => [
  await look(picture, { name: "hall.png", type: "image/png", ref: "attachment/p" }),
  await look(aPdf(["The boiler code is 7319"]), { name: "boiler.pdf", type: "application/pdf", ref: "attachment/d" }),
  await look(Buffer.from("the cat is called Miso"), { name: "cat.txt", type: "text/plain", ref: "attachment/t" }),
];
const b64 = picture.toString("base64");

// How each wire API says "done", and asks for the tool.
const say = {
  "anthropic-messages": [{ type: "message_start", message: {} }, { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ok" } }, { type: "message_delta", delta: { stop_reason: "end_turn" } }],
  "openai-responses": [{ type: "response.output_text.delta", delta: "ok" }, { type: "response.completed", response: { status: "completed" } }],
  "openai-completions": [{ choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }] }],
};
const call = {
  "anthropic-messages": [{ type: "message_start", message: {} }, { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "c1", name: "leave_note", input: {} } }, { type: "message_delta", delta: { stop_reason: "tool_use" } }],
  "openai-responses": [{ type: "response.output_item.done", item: { type: "function_call", call_id: "c1", name: "leave_note", arguments: "{}" } }, { type: "response.completed", response: { status: "completed" } }],
  "openai-completions": [{ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "leave_note", arguments: "{}" } }] }, finish_reason: "tool_calls" }] }],
};

/** Run one prompt at a provider that turns down whatever `turnsDown(body)` says, and give the bodies it was sent. */
async function at(api, turn, { turnsDown = () => false, script = () => say[api] } = {}) {
  const bodies = [];
  const server = await serve(async (request, response) => {
    const body = JSON.stringify(await bodyOf(request));
    bodies.push(body);
    if (turnsDown(body)) return response.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: "unsupported content" } }));
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.end(script(bodies.length).map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""));
  });
  try {
    return { bodies, result: await createBackend({ kind: "native", api, baseUrl: server.url, model: "m", secret: "k" }).run({ prompt: "What are these?", ...turn }) };
  } finally {
    await server.close();
  }
}

for (const api of Object.keys(say)) {
  test(`${api}: a picture goes as a picture, and a text and a PDF are there to read`, async () => {
    const { bodies, result } = await at(api, { files: await given() });
    assert.equal(result.stopReason, "end_turn", result.error);
    assert.ok(bodies[0].includes(b64), "the picture's bytes");
    assert.ok(bodies[0].includes("the cat is called Miso"));
    // Where the provider takes a PDF it has the file itself, and otherwise its words.
    assert.ok(bodies[0].includes("7319") || bodies[0].includes("JVBERi"));
    assert.ok(bodies[0].includes("What are these?"));
  });

  test(`${api}: a model that turns pictures and PDFs down gets the words, and is told which picture it was not shown`, async () => {
    const { bodies, result } = await at(api, { files: await given() }, { turnsDown: (body) => body.includes(b64) || body.includes("JVBERi") });
    assert.equal(result.stopReason, "end_turn", result.error);
    const last = bodies.at(-1);
    assert.ok(!last.includes(b64));
    for (const words of ["7319", "Miso", "hall.png"]) assert.ok(last.includes(words), words);
  });

  test(`${api}: a picture that a tool gives is seen by the model`, async () => {
    const mcp = await fakeMcp({ picture });
    try {
      const { bodies, result } = await at(api, { mcpUrl: mcp.url }, { script: (n) => (n === 1 ? call[api] : say[api]) });
      assert.equal(result.stopReason, "end_turn", result.error);
      assert.ok(bodies[1].includes(b64));
      const blind = await at(api, { mcpUrl: mcp.url }, { script: (n) => (n === 1 ? call[api] : say[api]), turnsDown: (body) => body.includes(b64) });
      assert.equal(blind.result.stopReason, "end_turn", blind.result.error);
    } finally {
      await mcp.close();
    }
  });
}

test("a provider that turns the question itself down is an error all the same", async () => {
  const { result } = await at("openai-completions", { files: await given() }, { turnsDown: () => true });
  assert.equal(result.stopReason, "error");
});

test("an ACP agent gets a picture where it says it takes one, and otherwise words", async () => {
  const agent = join(dirname(fileURLToPath(import.meta.url)), "fake-agent.mjs");
  const mcp = await fakeMcp();
  const ask = async (sees) => {
    const env = { FAKE_AGENT: JSON.stringify({ http: true, ...(sees ? { sees } : {}) }) };
    const result = await createBackend({ kind: "acp", command: process.execPath, args: [agent], env }).run({ system: "Be brief.", prompt: "What are these?", files: await given(), mcpUrl: mcp.url });
    return JSON.parse(result.text).blocks;
  };
  try {
    const seen = await ask({ image: true });
    assert.deepEqual(seen.filter((block) => block.type === "image").map((block) => [block.mimeType, block.data]), [["image/png", b64]]);
    assert.ok(seen.every((block) => block.type !== "resource"), "a PDF goes as its words to an agent that is not known to take one");
    const blind = await ask(null);
    assert.ok(blind.every((block) => block.type === "text"));
    for (const words of ["7319", "Miso", "hall.png", "What are these?"]) assert.ok(blind.map((block) => block.text).join("\n").includes(words), words);
  } finally {
    await mcp.close();
  }
});

test("a file is what its bytes are, whatever it is called", async () => {
  assert.equal((await look(picture, { name: "notes.txt", type: "text/plain" })).type, "image/png");
  assert.equal((await look(Buffer.from("<b>hi</b>"), { name: "x.png", type: "image/png" })).sort, "text");
  const zip = await look(Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0xff]), { name: "a.zip" });
  assert.equal(zip.sort, "other");
  assert.equal(readOut(zip).isError, true);
  const scan = await look(aPdf(["", ""]), { name: "scan.pdf" });
  assert.equal(scan.sort, "pdf");
  assert.equal(readOut(scan).isError, true, "a PDF of pictures has no words to read out");
  assert.equal((await look(Buffer.from("%PDF-1.7 and then nothing"), { name: "broken.pdf" })).text, "");
});

test("a long text is not put into the prompt whole, and all of it can be read on", async () => {
  const words = Array.from({ length: 20_000 }, (_, i) => `word${i}`).join(" ");
  const long = await look(Buffer.from(words), { name: "long.txt", ref: "attachment/l" });
  const prompt = partsOf("Sum it up", [long, long, long, long, long]).map((part) => part.text).join("");
  assert.ok(prompt.length < 120_000);
  let read = "";
  while (read.length < words.length) {
    const said = readOut(long, read.length).content[0].text;
    const some = said.slice(said.indexOf("\n\n") + 2).replace(/\n\n\(Go on with from \d+\.\)$/, "");
    assert.ok(some.length > 0);
    read += some;
  }
  assert.equal(read, words);
});

test("a picture that is too large for a model is said to be, and is not sent", async () => {
  const big = { ...(await look(picture, { name: "big.png" })), size: 9_000_000 };
  assert.ok(partsOf("?", [big], { image: 3_000_000 }).every((part) => part.type === "text"));
});
