// Files into model runs, end to end: a person attaches files in a browser by picking, pasting and dropping them, and
// what the provider is sent has them. The harness is the real one, and the provider is one of our own on this machine
// that keeps each request it got. Then: who can open the files afterwards, on a phone too, and an agent that reads a
// file of the Files app with its `read_file` tool.
//
//   node e2e/attachments.mjs
//
// Pictures go to MOLTEN_SHOTS if it is set.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { chromium, devices } from "playwright";
import { raise, until } from "../apps/agent/dev.mjs";
import { aDocx, aPdf, aPng, aWav, aZip, bodyOf } from "../runner/harness/testing.mjs";
import { atNode, OWN_AT_NODE } from "../system/address.mjs";

const port = Number(process.env.MOLTEN_E2E_PORT ?? 18050);
const shots = process.env.MOLTEN_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const step = (text) => console.log(`ok  ${text}`);

// ---- The provider: it says ok, or calls `read_file` when it is asked to read a file and has not yet
const bodies = [];
const provider = createServer(async (request, response) => {
  if (request.url.endsWith("/models")) return response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ data: [{ id: "stub-1" }] }));
  if (!request.url.endsWith("/chat/completions")) return response.writeHead(404).end();
  const body = await bodyOf(request);
  bodies.push(body);
  const said = body.messages.findLast((m) => m.role === "user");
  const words = typeof said.content === "string" ? said.content : said.content.map((part) => part.text ?? "").join("\n");
  // It hears nothing, and says so as a provider does.
  if (body.messages.some((m) => Array.isArray(m.content) && m.content.some((part) => part.type === "input_audio"))) return response.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: "audio input is not supported" } }));
  const [, ref, inside] = /read the file (\S+)(?: at (\S+))?/i.exec(words) ?? [];
  const last = body.messages.at(-1);
  const delta = ref && last.role !== "tool" ? { tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "read_file", arguments: JSON.stringify({ ref, ...(inside ? { inside } : {}) }) } }] } : { content: "I have it." };
  response.writeHead(200, { "Content-Type": "text/event-stream" });
  response.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: delta.content ? "stop" : "tool_calls" }] })}\n\ndata: [DONE]\n\n`);
});
await new Promise((done) => provider.listen(Number(process.env.MOLTEN_E2E_SERVICE_PORT ?? port + 4), "127.0.0.1", done));
process.env.MOLTEN_ALLOW_LOCAL_PROVIDERS = "1";
const up = await raise({ port, files: true, connected: false, harness: resolve(import.meta.dirname, "../runner/harness/index.mjs") });
let browser;
const HOME = `${up.stack.url.gateway}/apps/molten/ui/#/f/home`;
const shot = async (page, name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
const stage = (page) => page.frameLocator("main.stage > div > iframe");
const strip = (page) => page.frameLocator("[data-slot-ask] > iframe");
async function browserOf(link, options = { viewport: { width: 1180, height: 820 } }) {
  const page = await (await browser.newContext(options)).newPage();
  page.on("pageerror", (error) => { throw error; });
  page.setDefaultTimeout(15_000);
  await page.goto(link);
  return page;
}
/** The one request that the provider got for a question, by its words. */
const sent = (words) => until(`the provider being asked "${words}"`, () => bodies.find((body) => JSON.stringify(body.messages.at(-1)).includes(words)));
/** Give a page's box files, as a paste (`clipboardData`) or a drop over its frame does. */
const paste = (box, files) => box.evaluate((node, all) => {
  const data = new DataTransfer();
  for (const { name, type, bytes } of all) data.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], name, { type }));
  node.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}, files.map((file) => ({ name: file.name, type: file.mimeType, bytes: file.buffer.toString("base64") })));
async function drop(page, file) {
  await page.evaluate(({ name, type, bytes }) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], name, { type }));
    const over = (target, kind) => target.dispatchEvent(new DragEvent(kind, { dataTransfer: data, bubbles: true, cancelable: true }));
    over(document.body, "dragenter");
    const at = document.querySelector("main.stage > div > iframe").getBoundingClientRect();
    const sheet = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
    for (const kind of ["dragenter", "dragover", "drop"]) over(sheet, kind);
  }, { name: file.name, type: file.mimeType, bytes: file.buffer.toString("base64") });
}

const picture = { name: "hall.png", mimeType: "image/png", buffer: aPng([20, 120, 200], 64, 48) };
const text = { name: "cat.txt", mimeType: "text/plain", buffer: Buffer.from("The cat is called Miso.") };
const pdf = { name: "boiler.pdf", mimeType: "application/pdf", buffer: aPdf(["The boiler code is 7319"]) };
const code = { name: "sum.py", mimeType: "", buffer: Buffer.from("print(40 + 2)") };

try {
  await up.connect(up.ada, { baseUrl: `http://127.0.0.1:${provider.address().port}/v1` });
  browser = await chromium.launch();
  const ada = await browserOf(await up.deviceLink(up.ada));
  await strip(ada).locator("#strip-form input[name=text]").waitFor();

  // ---- From the strip on the home screen, by the picker
  await strip(ada).locator("#strip-picker").setInputFiles([picture, text]);
  await strip(ada).locator('.chip[data-state="there"]').nth(1).waitFor();
  await shot(ada, "files-01-strip");
  await strip(ada).getByRole("textbox", { name: "Ask the agent" }).fill("What are these two?");
  await strip(ada).getByRole("button", { name: "Ask", exact: true }).click();
  const first = JSON.stringify((await sent("What are these two?")).messages.at(-1));
  assert.ok(first.includes(picture.buffer.toString("base64")), "the picture's own bytes reached the provider");
  assert.ok(first.includes("The cat is called Miso."), "and the text's words");
  await strip(ada).locator(".turn [data-file]").nth(1).waitFor();
  assert.equal(await strip(ada).locator("#strip-files .chip").count(), 0, "what was asked with is no longer waiting");
  step("files picked in the strip go to the provider with the question");

  // ---- In the app's page: pasted and dropped, one of them taken off again
  await ada.goto(`${HOME}/agent`);
  const box = stage(ada).getByRole("textbox", { name: "Ask the agent" });
  await box.waitFor();
  await paste(box, [pdf]);
  await drop(ada, code);
  await stage(ada).locator('#files .chip[data-state="there"]').nth(1).waitFor();
  await paste(box, [text]);
  await stage(ada).getByRole("button", { name: `Take off ${text.name}` }).click();
  await box.fill("And these?");
  await stage(ada).getByRole("button", { name: "Ask", exact: true }).click();
  const second = await sent("And these?");
  const now = JSON.stringify(second.messages.at(-1));
  for (const words of [pdf.buffer.toString("base64"), "print(40 + 2)"]) assert.ok(now.includes(words), words.slice(0, 40));
  assert.ok(!now.includes("Miso"), "what was taken off stays out");
  assert.ok(JSON.stringify(second.messages.slice(0, -1)).includes("attachment/"), "and the files from before are named, to be read again");
  step("files pasted and dropped on the page go too, and one that was taken off does not");

  // ---- What is said of one that is too large, or of too many
  await paste(box, [{ name: "film.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(8 * 1024 * 1024 + 1) }]);
  await stage(ada).locator('#files .chip[data-state="failed"]').waitFor();
  await stage(ada).getByRole("button", { name: "Take off film.bin" }).click();
  await paste(box, Array.from({ length: 11 }, (_, i) => ({ ...text, name: `n${i}.txt` })));
  await stage(ada).locator("#error").waitFor();
  assert.equal(await stage(ada).locator("#files .chip").count(), 10);
  for (let i = 0; i < 10; i++) await stage(ada).locator("#files .chip").first().getByRole("button", { name: /^Take off/ }).click();
  step("a file that is too large and one too many are said to be, and nothing else is lost");

  // ---- Afterwards they are in the conversation: a small picture, and the file itself on a press
  const chip = (page, name) => stage(page).locator(".turn .chip", { hasText: name });
  await chip(ada, picture.name).locator("img").waitFor();
  await chip(ada, picture.name).click();
  await stage(ada).locator("#viewer img").waitFor();
  assert.deepEqual(await stage(ada).locator("#viewer img").evaluate((img) => img.decode().then(() => [img.naturalWidth, img.naturalHeight])), [64, 48]);
  await shot(ada, "files-02-viewer");
  await stage(ada).getByRole("button", { name: "Close", exact: true }).click();
  await chip(ada, code.name).click();
  await stage(ada).locator("#viewer pre", { hasText: "print(40 + 2)" }).waitFor();
  await stage(ada).getByRole("button", { name: "Close", exact: true }).click();
  await shot(ada, "files-03-thread");
  step("what was attached is in the conversation and opens there");

  // ---- Somebody else opens them once the conversation is shared with them, on a phone, and not before
  await up.join("p-bo", "Bo", "viewer");
  const runs = (await up.ask(up.person(up.ada), "GET", "tdata/Run?$top=50")).rows;
  const attached = runs.flatMap((run) => run.fields.files);
  const [{ id: kept }] = attached.filter((file) => file.name === picture.name);
  const bytesAs = (who) => fetch(`${up.stack.url.node}${OWN_AT_NODE}/Attachment('${kept}')/$value`, { headers: { Authorization: `Bearer ${up.token(up.person(who))}` } });
  assert.notEqual((await bytesAs("p-bo")).status, 200);
  await stage(ada).locator("#people").click();
  await stage(ada).locator('[data-person="p-bo"] [data-right="ask"]').check();
  const bo = await browserOf(await up.deviceLink("p-bo"), devices["iPhone 15"]);
  await strip(bo).locator("#strip").waitFor();
  await bo.goto(`${HOME}/agent`);
  await chip(bo, picture.name).locator("img").waitFor();
  assert.ok(Buffer.from(await (await bytesAs("p-bo")).arrayBuffer()).equals(picture.buffer));
  await stage(bo).locator("#picker").setInputFiles([{ ...text, name: "from-the-phone.txt", buffer: Buffer.from("Bo wrote this on a phone.") }]);
  await stage(bo).locator('#files .chip[data-state="there"]').waitFor();
  await stage(bo).getByRole("textbox", { name: "Ask the agent" }).fill("Read mine");
  await shot(bo, "files-04-phone");
  await stage(bo).getByRole("button", { name: "Ask", exact: true }).click();
  assert.ok(JSON.stringify(await sent("Read mine")).includes("Bo wrote this on a phone."));
  // What Bo attached is there for Ada, who keeps the conversation.
  await chip(ada, "from-the-phone.txt").click();
  await stage(ada).locator("#viewer pre", { hasText: "Bo wrote this" }).waitFor();
  await stage(ada).getByRole("button", { name: "Close", exact: true }).click();
  await stage(ada).locator('[data-person="p-bo"] [data-right="read"]').isVisible() || await stage(ada).locator("#people").click();
  await stage(ada).locator('[data-person="p-bo"] [data-right="read"]').uncheck();
  await until("Bo being let read it no more", async () => (await bytesAs("p-bo")).status !== 200);
  step("the people of a conversation open its files, from a phone too, for as long as they are in it");

  // ---- A file that the forge keeps already, read by the agent as the person it works for
  const id = randomBytes(8).toString("hex");
  const pass = await up.ask(up.person(up.ada), "POST", `tdata/File('${id}')/$value`, { input: { name: "plan.pdf", folder: "", kind: "application/pdf", size: 1 } }, "files");
  const put = await fetch(`${up.stack.url.node}${atNode("home", "files")}/File('${id}')/$value`, { method: "PUT", headers: { Authorization: pass.headers.authorization, "Idempotency-Key": pass.headers["idempotency-key"], "Content-Type": "application/octet-stream" }, body: aPdf(["The plan is to paint it green"]) });
  assert.equal(put.status, 200);
  await box.fill(`Read the file files/File/${id}`);
  await stage(ada).getByRole("button", { name: "Ask", exact: true }).click();
  const read = await until("the provider being told what the file says", () => bodies.find((body) => body.messages.at(-1).role === "tool" && JSON.stringify(body.messages.at(-1)).includes("paint it green")));
  assert.ok(read.tools.some((tool) => tool.function.name === "read_file"));
  step("an agent reads a file of the Files app by its ref");

  // ---- The same file picked from a list instead of named, on the home screen and in the page
  const [mapId, folderId] = [randomBytes(8).toString("hex"), randomBytes(8).toString("hex")];
  await up.ask(up.person(up.ada), "POST", `tdata/Folder('${folderId}')/App.add`, { name: "House", parent: "" }, "files");
  await up.ask(up.person(up.ada), "POST", `tdata/File('${mapId}')/App.write`, { name: "rooms.md", folder: folderId, kind: "text/markdown", text: "The study faces north." }, "files");
  const picking = ada.getByRole("dialog", { name: /^Pick files/ });
  await stage(ada).getByRole("button", { name: "Choose from Files" }).click();
  await picking.getByRole("checkbox", { name: /plan\.pdf/ }).check();
  await picking.getByRole("button", { name: "House" }).click();
  await picking.getByRole("checkbox", { name: /rooms\.md/ }).check();
  await shot(ada, "files-05-choose");
  await picking.getByRole("button", { name: "Add 2 files" }).click();
  await stage(ada).locator("#files .chip").nth(1).waitFor();
  const asked = async (words) => (await up.ask(up.person(up.ada), "GET", "tdata/Run?$top=50")).rows.find((run) => run.fields.text === words).fields.files;
  await stage(ada).locator("#wide").check();
  await box.fill("What of these, across the forge?");
  await stage(ada).getByRole("button", { name: "Ask", exact: true }).click();
  let got = JSON.stringify((await sent("What of these, across the forge?")).messages.at(-1));
  for (const words of [aPdf(["The plan is to paint it green"]).toString("base64"), "The study faces north."]) assert.ok(got.includes(words), words.slice(0, 40));
  assert.deepEqual((await asked("What of these, across the forge?")).map((file) => file.app), ["files", "files"], "an agent that reaches Files is told where they are");
  await stage(ada).locator("#wide").uncheck();
  await stage(ada).getByRole("button", { name: "Choose from Files" }).click();
  await picking.getByRole("searchbox").fill("room");
  await picking.getByRole("checkbox", { name: /rooms\.md/ }).check();
  await picking.getByRole("button", { name: "Add", exact: true }).click();
  await box.fill("And in here alone?");
  await stage(ada).getByRole("button", { name: "Ask", exact: true }).click();
  assert.ok(JSON.stringify((await sent("And in here alone?")).messages.at(-1)).includes("The study faces north."), "an agent that does not reach Files has a copy");
  assert.deepEqual((await asked("And in here alone?")).map((file) => file.app), [""]);
  const refused = await stage(ada).locator("body").evaluate((_, unpicked) => molten.files.bytes({ id: unpicked }).then(() => "", (no) => no.code), folderId);
  assert.equal(refused, "not_picked", "a page reads no file that nobody picked for it");
  step("files that the forge keeps are picked from a list, and the page reads no other");

  const phone = await browserOf(await up.deviceLink(up.ada), devices["iPhone 15"]);
  await strip(phone).getByRole("button", { name: "Choose from Files" }).click();
  const onPhone = phone.getByRole("dialog", { name: /^Pick files/ });
  await onPhone.getByRole("checkbox", { name: /plan\.pdf/ }).check();
  await shot(phone, "files-06-choose-phone");
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "nothing is wider than the phone");
  await onPhone.getByRole("button", { name: "Add", exact: true }).click();
  await strip(phone).locator("#strip-files .chip", { hasText: "plan.pdf" }).waitFor();
  await shot(phone, "files-07-strip-phone");
  step("and on a phone, from the strip");

  // ---- What a model does not take is left out, and the person is told; what is inside a file is read
  await paste(box, [{ name: "memo.wav", mimeType: "audio/wav", buffer: aWav() }, { name: "guide.docx", mimeType: "", buffer: aDocx(["The valve is behind the panel"]) }, { name: "all.zip", mimeType: "application/zip", buffer: aZip({ "notes/today.txt": "Call the plumber at nine" }) }]);
  await stage(ada).locator('#files .chip[data-state="there"]').nth(2).waitFor();
  await box.fill("What do these say?");
  await stage(ada).getByRole("button", { name: "Ask", exact: true }).click();
  await stage(ada).locator("li[data-note]", { hasText: "memo.wav" }).waitFor();
  await shot(ada, "files-08-left-out");
  const said = bodies.findLast((body) => JSON.stringify(body.messages.at(-1)).includes("What do these say?"));
  got = JSON.stringify(said.messages.at(-1));
  assert.ok(!got.includes("input_audio") && got.includes("The valve is behind the panel") && got.includes("notes/today.txt"));
  const zip = (await asked("What do these say?")).find((file) => file.name === "all.zip");
  await box.fill(`Read the file attachment/${zip.id} at notes/today.txt`);
  await stage(ada).getByRole("button", { name: "Ask", exact: true }).click();
  await until("the provider being told what is in the zip", () => bodies.find((body) => body.messages.at(-1).role === "tool" && JSON.stringify(body.messages.at(-1)).includes("Call the plumber at nine")));
  step("sound that the model turns down is left out and said to be, and office files and zips are read");

  // ---- What it takes is found out, and its owner says otherwise in Settings
  await ada.goto(`${HOME}/-/settings`);
  await ada.getByText("Files it takes").click();
  await ada.locator('[data-takes="pdf"][data-yes]').waitFor();
  await shot(ada, "files-09-takes");
  await ada.locator('[data-takes="pdf"] select').selectOption("no");
  await ada.locator('[data-takes="pdf"][data-by="owner"]').waitFor();
  await ada.goto(`${HOME}/agent`);
  await box.waitFor();
  await paste(box, [pdf]);
  await box.fill("And as words?");
  await stage(ada).getByRole("button", { name: "Ask", exact: true }).click();
  got = JSON.stringify((await sent("And as words?")).messages.at(-1));
  assert.ok(got.includes("7319") && !got.includes(pdf.buffer.toString("base64")));
  step("what a model takes is shown in Settings, and its owner's word counts");

  console.log("\nFiles go into model runs, end to end.");
} finally {
  await browser?.close();
  await up.stop();
  provider.close();
}
