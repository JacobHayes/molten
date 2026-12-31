// What a model is handed of a file, through every way in: each wire API against a provider of our own, and an ACP agent.
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { look, partsOf, readOut } from "./files.mjs";
import { createBackend } from "./index.mjs";
import { ofAgent, saidOf } from "./takes.mjs";
import { aDocx, aPdf, aPng, aScan, aWav, aZip, bodyOf, fakeMcp, serve } from "./testing.mjs";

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

/**
 * Run one prompt at a provider that turns down whatever `turnsDown(body)` says, in the words `says`, and give the bodies
 * it was sent. `model` is what it says of its model in its list, `takes` what the connection's owner says.
 */
async function at(api, turn, { turnsDown = () => false, script = () => say[api], model, says = "unsupported content", takes, runs = 1 } = {}) {
  const bodies = [];
  const server = await serve(async (request, response) => {
    if (request.url === "/models") return response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ data: [{ id: "m", ...model }] }));
    if (!/\/(messages|responses|completions)$/.test(request.url)) return response.writeHead(404).end();
    const body = JSON.stringify(await bodyOf(request));
    bodies.push(body);
    if (turnsDown(body)) return response.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: says } }));
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.end(script(bodies.length).map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""));
  });
  try {
    const backend = createBackend({ kind: "native", api, baseUrl: server.url, model: "m", secret: "k", takes });
    const notes = [];
    let result;
    for (let n = 0; n < runs; n++) result = await backend.run({ prompt: "What are these?", ...turn, onEvent: (event) => { if (event.type === "note") notes.push(event.text); } });
    return { bodies, notes, result };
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
    assert.ok(seen.some((block) => block.type === "resource_link" && block.name === "boiler.pdf"), "and is there for the agent to open");
    const blind = await ask(null);
    assert.ok(blind.every((block) => block.type !== "image"));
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
  assert.equal((await readOut(zip)).isError, true);
  assert.equal((await look(aWav(), { name: "notes.txt" })).sort, "audio");
  const scan = await look(aPdf(["", ""]), { name: "scan.pdf" });
  assert.equal(scan.sort, "pdf");
  assert.equal((await readOut(scan)).isError, true, "a PDF of pictures has no words to read out");
  assert.equal((await look(Buffer.from("%PDF-1.7 and then nothing"), { name: "broken.pdf" })).text, "");
});

test("a long text is not put into the prompt whole, and all of it can be read on", async () => {
  const words = Array.from({ length: 20_000 }, (_, i) => `word${i}`).join(" ");
  const long = await look(Buffer.from(words), { name: "long.txt", ref: "attachment/l" });
  const prompt = partsOf("Sum it up", [long, long, long, long, long]).map((part) => part.text).join("");
  assert.ok(prompt.length < 120_000);
  let read = "";
  while (read.length < words.length) {
    const said = (await readOut(long, { from: read.length })).content[0].text;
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

const sound = aWav();
const heard = async () => [await look(sound, { name: "memo.wav", ref: "attachment/s" }), await look(picture, { name: "hall.png" })];

test("what a provider says of its model decides what it is sent, and a file it does not take is said to be left out", async () => {
  const files = [...await given(), ...await heard()];
  const some = await at("openai-completions", { files }, { model: { architecture: { input_modalities: ["text", "audio"] } } });
  assert.equal(some.bodies.length, 1);
  assert.ok(some.bodies[0].includes(sound.toString("base64")));
  assert.ok(!some.bodies[0].includes(b64) && !some.bodies[0].includes("JVBERi") && some.bodies[0].includes("7319"));
  assert.equal(some.notes.length, 2, "a person is told of both pictures");
  const all = await at("openai-completions", { files }, { model: { capabilities: { vision: false } }, takes: { image: true, audio: false } });
  assert.ok(all.bodies[0].includes(b64) && !all.bodies[0].includes(sound.toString("base64")), "the owner of the connection has the last word");
});

test("a model that turns one sort of file down is asked once more without it, and not sent it the next time", async () => {
  const { bodies, notes, result } = await at("openai-completions", { files: await heard() }, { turnsDown: (body) => body.includes("input_audio"), says: "Invalid value: 'input_audio'. Supported values are: 'text', 'image_url'.", runs: 2 });
  assert.equal(result.stopReason, "end_turn", result.error);
  assert.deepEqual(bodies.map((body) => [body.includes("input_audio"), body.includes(b64)]), [[true, true], [false, true], [false, true]]);
  assert.equal(notes.length, 2);
});

test("an office document goes as it is where it is taken, and otherwise as what is written in it", async () => {
  const manual = await look(aDocx(["The boiler code is 7319"], { "word/media/hall.png": picture }), { name: "manual.docx", ref: "attachment/w" });
  assert.equal(manual.sort, "office");
  const own = await at("openai-responses", { files: [manual] }, { takes: { office: true } });
  assert.ok(own.bodies[0].includes(manual.bytes.toString("base64")));
  const other = await at("openai-responses", { files: [manual] });
  assert.ok(!other.bodies[0].includes(manual.bytes.toString("base64")) && other.bodies[0].includes("7319"));
  assert.equal(other.notes.length, 0);
  assert.equal((await readOut(manual, { inside: "word/media/hall.png" })).content.at(-1).data, b64, "a picture in it can be looked at");
});

test("a spreadsheet keeps its columns, its dates and its rows", async () => {
  const sheet = await look(aZip({
    "xl/workbook.xml": '<workbook><sheets><sheet name="Q1" r:id="r1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="r1" Type="x/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/sharedStrings.xml": "<sst><si><t>North &amp; South</t></si></sst>",
    "xl/styles.xml": '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
    "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row r="3"><c r="A3" t="s"><v>0</v></c><c r="C3" s="1"><v>46095</v></c><c r="D3"><v>1.5</v></c></row></sheetData></worksheet>',
  }), { name: "q.xlsx" });
  assert.ok(sheet.text.includes("3\tNorth & South\t\t2026-03-14\t1.5"), sheet.text);
});

test("a zip is listed, and what is in it is read, zips and documents in it too", async () => {
  const zip = await look(aZip({ "readme.md": "The zebra is called Otto.", "docs/manual.docx": aDocx(["Paint it green"]), "deep.zip": aZip({ "a.txt": "down here" }) }), { name: "bundle.zip", ref: "attachment/z" });
  const { bodies } = await at("anthropic-messages", { files: [zip] });
  assert.ok(bodies[0].includes("docs/manual.docx"));
  const read = async (inside) => { const said = await readOut(zip, { inside }); return [said.isError, said.content[0].text]; };
  assert.ok((await read("readme.md"))[1].includes("Otto"));
  assert.ok((await read("docs/manual.docx"))[1].includes("Paint it green"));
  assert.ok((await read("deep.zip!/a.txt"))[1].includes("down here"));
  assert.equal((await read("nope.txt"))[0], true);
});

test("a file that unpacks to far more than it is does not get to", async () => {
  const bomb = await look(aZip({ "big.txt": Buffer.alloc(40 * 1024 * 1024) }), { name: "bomb.zip" });
  assert.equal((await readOut(bomb, { inside: "big.txt" })).isError, true);
});

test("the picture of a scanned page shows what is on the paper, the way up it is shown", async () => {
  // Black on the left half, white on the right.
  const pixels = Uint8Array.from({ length: 300 * 400 }, (_, i) => (i % 300 < 150 ? 0 : 255));
  const shades = async (turn) => {
    const { bytes } = (await look(aScan(300, 400, pixels, turn), { name: "scan.pdf" })).scans[0];
    const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
    const lines = inflateSync(bytes.subarray(41, 41 + bytes.readUInt32BE(33)));
    const at = (x, y) => lines[y * (width * 3 + 1) + 1 + x * 3];
    return { size: [width, height], left: at(5, height >> 1), right: at(width - 5, height >> 1), top: at(width >> 1, 5), foot: at(width >> 1, height - 5) };
  };
  const upright = await shades(0);
  assert.deepEqual([upright.size, upright.left, upright.right], [[300, 400], 0, 255]);
  const turned = await shades(90);
  assert.deepEqual([turned.size, turned.top, turned.foot], [[400, 300], 0, 255]);
});

test("a scan goes as pictures of its pages to a model that takes no PDF", async () => {
  const scan = { ...(await look(aPdf([""]), { name: "scan.pdf" })), scans: [{ page: 1, bytes: picture }] };
  const { bodies } = await at("openai-completions", { files: [scan] }, { model: { architecture: { input_modalities: ["text", "image"] } } });
  assert.ok(bodies[0].includes(b64) && !bodies[0].includes("JVBERi"));
  assert.equal((await readOut(scan)).content.at(-1).data, b64);
});

test("each provider's own words for what a model takes are understood", () => {
  const no = { supported: false };
  const said = (model) => { const { image, pdf, audio, video } = saidOf(model); return [image, pdf, audio, video]; };
  assert.deepEqual(said({ capabilities: { image_input: { supported: true }, pdf_input: no } }), [true, false, undefined, undefined]); // Anthropic
  assert.deepEqual(said({ architecture: { input_modalities: ["text", "image", "file"] } }), [true, true, false, false]); // OpenRouter
  assert.deepEqual(said({ input_modalities: ["text", "image", "audio"] }), [true, undefined, true, false]); // the ChatGPT plan, which does not speak of files
  assert.deepEqual(said({ capabilities: ["completion", "vision"] }), [true, undefined, false, undefined]); // Ollama
  assert.deepEqual(said({ supports_image_in: true, supports_video_in: false }), [true, undefined, undefined, false]); // Moonshot
  assert.equal(saidOf({ id: "m", object: "model" }), null);
});

test("an agent that says it takes sound gets it, and only one whose adapter is known gets a PDF as it is", () => {
  const can = { image: true, audio: true, embeddedContext: true };
  assert.ok(ofAgent("acp", can).audio > 0);
  assert.equal(ofAgent("acp", can).pdf, 0);
  assert.equal(ofAgent("codex", can).pdf, 0);
  assert.ok(ofAgent("claude-code", can).pdf > 0);
  assert.equal(ofAgent("claude-code", { image: true }).pdf, 0);
  assert.ok(ofAgent("acp", can, { pdf: true }).pdf > 0);
});

test("the files that one question takes along come to less than the node sends on at once", async () => {
  // Three of the largest there are: written as base64 they are 32 MB, which leaves the question itself no room.
  const large = await Promise.all([1, 2, 3].map((n) => look(Buffer.concat([aPdf([`Page ${n}`]), Buffer.alloc(8 * 1024 * 1024 - 4096)]), { name: `${n}.pdf`, type: "application/pdf", ref: `attachment/${n}` })));
  const parts = partsOf("Sum it up", large, { pdf: 32 * 1024 * 1024 });
  assert.equal(parts.filter((part) => part.type === "pdf").length, 2);
  assert.ok(JSON.stringify(parts).length < 28 * 1024 * 1024);
});
