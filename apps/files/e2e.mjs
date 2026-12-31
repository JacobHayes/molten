// The Files app end to end, in real browsers without a head, on a stack of its own where a forge installed Files
// from the catalog: files go in by the picker and by being dropped, a picture and files of several megabytes up to
// the most there may be, as bytes that the node keeps, and come out the same bytes through the gateway and in the
// page; a file too large is not sent, and one that could not be sent leaves nothing and goes at another try; a
// file that was kept in pieces still opens; folders, renaming, moving, deleting and bringing back; what each role
// may do, on the screen and at the node; each kind of preview; a folder picked from the computer comes with its
// folders and leaves as a zip; several files are chosen and moved or deleted at once, and that is taken back; a
// folder that went with its files comes back whole; a deleted file keeps its bytes for thirty days and comes back,
// and an editor or an admin deletes it for good, which frees them; what the shell hands over of a dropped folder
// lands with its folders; a picture keeps a small one of itself for lists; a
// note is made and written in the page, and found by what it says; a small text file that an agent writes is read by people and the other
// way round; another app's page and the widget on the home screen open a file by its
// reference; a phone in the dark has it all within its width; and the open folder and file are in the address, so
// the way back closes a file and goes up a folder, and a reload finds both.
//
//   node apps/files/e2e.mjs
//
// Pictures go to QUICKSILVER_SHOTS if it is set.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { chromium } from "playwright";
import { atGateway } from "../../system/address.mjs";
import { cases } from "../../e2e/cases.mjs";
import { raise, until } from "./dev.mjs";

const MOST = 8 * 1024 * 1024;
const shots = process.env.QUICKSILVER_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const up = await raise({ port: Number(process.env.QUICKSILVER_E2E_PORT ?? 18050), templates: ["chores"] });
let browser;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** A picture as a PNG. With `noise` it does not shrink, so it is as large as it is wide and tall. */
function png(width, height, noise = false) {
  const crc = (buf) => {
    let c = ~0;
    for (const byte of buf) { c ^= byte; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; }
    return ~c >>> 0;
  };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  head[9] = 2;
  const raw = noise ? randomBytes((width * 3 + 1) * height) : Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    if (!noise) for (let x = 0; x < width; x++) raw.set([(x * 255) / width, (y * 255) / height, 150], y * (width * 3 + 1) + 1 + x * 3);
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: noise ? 0 : 6 })), chunk("IEND", Buffer.alloc(0))]);
}
/** A second of silence as a WAV. */
function wav() {
  const data = Buffer.alloc(8000);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(8000, 24); head.writeUInt32LE(8000, 28); head.writeUInt16LE(1, 32); head.writeUInt16LE(8, 34); head.write("data", 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data.fill(128)]);
}
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");

const NOTES = "# Trip notes\n\nBring **boots** and a map.\n\n- tent\n- stove\n\n<img src=x onerror=\"document.title='ran'\">\n";
const sent = {
  "notes.md": { name: "notes.md", mimeType: "text/markdown", buffer: Buffer.from(NOTES) },
  "harbour.png": { name: "harbour.png", mimeType: "image/png", buffer: png(640, 420) },
  // Megabytes each, and the last is as large as a file may be.
  "big-photo.png": { name: "big-photo.png", mimeType: "image/png", buffer: png(1000, 800, true) },
  "survey.bin": { name: "survey.bin", mimeType: "application/octet-stream", buffer: randomBytes(5_300_000) },
  "full.bin": { name: "full.bin", mimeType: "", buffer: randomBytes(MOST) },
  "ticket.pdf": { name: "ticket.pdf", mimeType: "application/pdf", buffer: PDF },
  "voice.wav": { name: "voice.wav", mimeType: "audio/wav", buffer: wav() },
  "archive.bin": { name: "archive.bin", mimeType: "application/octet-stream", buffer: randomBytes(3000) },
};

async function browserOf(link, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, acceptDownloads: true, ...options });
  const page = await context.newPage();
  page.on("pageerror", (error) => { throw error; });
  page.setDefaultTimeout(20_000);
  await page.goto(link);
  return page;
}
async function joins(role, name, options) {
  const page = await browserOf(await up.inviteLink(role), options);
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Join" }).click();
  await page.locator(".person", { hasText: `${name} (you)` }).waitFor();
  return page;
}
const shot = async (page, name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
const stage = (page) => page.frameLocator("main.stage iframe");
const frame = async (page, selector = "main.stage iframe") => (await page.locator(selector).elementHandle()).contentFrame();
const openFiles = async (page) => { await page.goto(`${up.home}/${up.app}`); await stage(page).locator("#find").waitFor(); };
const row = (page, name) => stage(page).locator(`[data-file="${name}"]`);
const folder = (page, name) => stage(page).locator(`[data-folder="${name}"]`);
const menu = async (page, item) => { await item.locator(".more").click(); return stage(page).locator("#menu"); };
const pick = (page, label) => stage(page).getByRole("menuitem", { name: label, exact: true }).click();
/** What a move comes to when the page makes it as whoever is looking: "made", or the status it was refused with. */
const tries = async (page, record, id, name, input) => (await frame(page)).evaluate(([r, i, n, inp]) => quicksilver.move(r, i ?? quicksilver.newId(), n, inp).then(() => "made", (error) => error.status), [record, id, name, input]);
/** Download the file that is open and answer with its bytes. */
async function saved(page) {
  const [download] = await Promise.all([page.waitForEvent("download"), stage(page).locator("#v-download").click()]);
  return { name: download.suggestedFilename(), bytes: readFileSync(await download.path()) };
}
/** A file's bytes as the gateway gives them to somebody, or the status it refused them with. */
async function kept(id, who = up.person(up.ada)) {
  const answer = await fetch(`${up.stack.url.gateway}${atGateway("home", up.app)}/tdata/File('${id}')/$value`, { headers: { Authorization: `Bearer ${up.token(who, up.app)}` } });
  return answer.ok ? Buffer.from(await answer.arrayBuffer()) : answer.status;
}
/** The files in a zip that keeps them as they are, by their paths. */
function unzipped(zip) {
  const files = {};
  for (let at = 0; zip.readUInt32LE(at) === 0x04034b50;) {
    const [size, name] = [zip.readUInt32LE(at + 18), zip.readUInt16LE(at + 26)];
    const from = at + 30 + name + zip.readUInt16LE(at + 28);
    files[zip.subarray(at + 30, at + 30 + name).toString()] = zip.subarray(from, from + size);
    at = from + size;
  }
  return files;
}
const fits = async (page) => (await frame(page)).evaluate(() => document.documentElement.scrollWidth <= innerWidth);

const { base, part, then, run } = cases();

try {
  // What later cases have from earlier ones.
  let ada, bo, notes, cy, dee, twin, phone, goes;

  const all = async (record) => (await up.ask(up.person(up.ada), "GET", `tdata/${record}?$top=500&$select=${record === "Folder" ? "name,status,parent" : "name,status,size,kind,folder,owner,bytes,text,changed_by"}`, undefined, up.app)).rows;
  const named = async (name) => (await all("File")).filter((r) => r.fields.name === name);
  base("a picture and files of megabytes go in by the picker as bytes the node keeps, and one that is too large is not sent", async () => {
    browser = await chromium.launch();

    // ---- Files go in and come out
    ada = await browserOf(await up.deviceLink(up.ada));
    await ada.locator(".person", { hasText: "Ada" }).waitFor();
    await openFiles(ada);
    await stage(ada).locator("#empty").waitFor();
    await shot(ada, "01-empty");
    await stage(ada).locator("#picker").setInputFiles([...Object.values(sent), { name: "too-big.bin", mimeType: "application/octet-stream", buffer: randomBytes(MOST + 1) }]);
    for (const name of Object.keys(sent)) await row(ada, name).waitFor({ timeout: 90_000 });
    // The one that is too large is said to be, and nothing of it was sent.
    await stage(ada).locator('[data-sending="too-big.bin"][data-failed]').waitFor();
    assert.equal(await row(ada, "too-big.bin").count(), 0);
    assert.equal((await named("too-big.bin")).length, 0, "no record was made for a file that is too large");
    await shot(ada, "02-files");
    // The browser sent the bytes themselves, and the node keeps them: what the gateway gives back is what went in.
    for (const name of ["harbour.png", "big-photo.png", "survey.bin", "full.bin"]) {
      const [file] = await named(name);
      assert.equal(file.fields.status, "Kept");
      assert.equal(file.fields.bytes.size, sent[name].buffer.length, `${name} is kept with every byte`);
      assert.equal(file.fields.bytes.hash, sha(sent[name].buffer));
      assert.equal(sha(await kept(file.id)), sha(sent[name].buffer), `${name} comes back through the gateway as it went in`);
    }
    // A small text file is still its record, for an agent to read.
    assert.equal((await named("notes.md"))[0].fields.bytes, null);
  });

  // ---- What a page asks the shell for: how far a file is, and what is refused
  part("a page sends and reads a file through the shell, hears how far it is, and is refused what is too large", async () => {
    const asked = await (await frame(ada)).evaluate(async (most) => {
      const said = [];
      const bytes = crypto.getRandomValues(new Uint8Array(60_000));
      const made = await quicksilver.upload("File", quicksilver.newId(), new Blob([bytes]), { input: { name: "asked.bin", folder: "", kind: "", size: bytes.length }, onProgress: (sent, of) => said.push([sent, of]) });
      const back = new Uint8Array(await (await quicksilver.file("File", made.id, { type: "x/y" })).arrayBuffer());
      const refused = (work) => work.then(() => "made", (error) => error.code);
      return {
        size: made.fields.bytes.size, last: said.at(-1), rising: said.every(([sent], i) => i === 0 || sent >= said[i - 1][0]),
        same: back.length === bytes.length && back.every((b, i) => b === bytes[i]),
        large: await refused(quicksilver.upload("File", quicksilver.newId(), new Blob([new Uint8Array(most + 1)]), { input: { name: "large.bin", folder: "", kind: "", size: 0 } })),
        unnamed: await refused(quicksilver.upload("File", quicksilver.newId(), "x", { input: { name: "", folder: "", kind: "", size: 1 } })),
        missing: await quicksilver.file("File", quicksilver.newId()).then(() => 200, (error) => error.status),
        other: await refused(quicksilver.upload("Folder", quicksilver.newId(), "x")),
      };
    }, MOST);
    assert.equal(asked.size, 60_000);
    assert.deepEqual(asked.last, [60_000, 60_000], "the page hears how far a file is, to its end");
    assert.ok(asked.rising && asked.same, "and reads back what it sent");
    assert.equal(asked.large, "too_large", "the shell sends nothing of a file over the limit");
    assert.notEqual(asked.unnamed, "made", "the app's own move decides what a file may be");
    assert.equal(asked.missing, 404);
    assert.notEqual(asked.other, "made", "and a record type without a file takes none");
    assert.equal((await named("large.bin")).length + (await named("")).length, 0);
  });

  then("a large picture is shown and downloads as the same bytes", async () => {
    await menu(ada, row(ada, "asked.bin"));
    await pick(ada, "Delete");

    await row(ada, "big-photo.png").locator(".open").click();
    await until("the large picture being drawn", () => stage(ada).locator("#shown img").evaluate((img) => img.naturalWidth === 1000).catch(() => false));
    // A picture larger than the space for it is made to fit, whole.
    const fit = await stage(ada).locator("#shown").evaluate((shown) => {
      const [space, img] = [shown.getBoundingClientRect(), shown.querySelector("img").getBoundingClientRect()];
      return { inside: img.top >= space.top - 1 && img.bottom <= space.bottom + 1 && img.left >= space.left - 1 && img.right <= space.right + 1, scrolls: shown.scrollHeight > shown.clientHeight + 1, ratio: img.width / img.height };
    });
    assert.ok(fit.inside && !fit.scrolls, "a large picture is all in view");
    assert.ok(Math.abs(fit.ratio - 1000 / 800) < 0.02, "and keeps its shape");
    const back = await saved(ada);
    assert.equal(back.name, "big-photo.png");
    assert.equal(sha(back.bytes), sha(sent["big-photo.png"].buffer), "what comes out is what went in");
    await stage(ada).locator("#close").click();
  });

  // ---- Each kind of preview
  part("pictures, Markdown, sound and PDFs are shown in the page, and a file with no preview offers its download", async () => {
    await row(ada, "harbour.png").locator(".open").click();
    await until("the picture being drawn", () => stage(ada).locator("#shown img").evaluate((img) => img.naturalWidth === 640).catch(() => false));
    await shot(ada, "03-picture");
    await stage(ada).locator("#close").click();
    await row(ada, "notes.md").locator(".open").click();
    await stage(ada).locator("#shown article h1").waitFor();
    assert.equal(await stage(ada).locator("#shown article li").count(), 2, "Markdown is drawn as what it means");
    assert.equal(await stage(ada).locator("#shown article img").count(), 0, "and what is HTML in it stays text");
    assert.notEqual(await (await frame(ada)).title(), "ran");
    await shot(ada, "04-markdown");
    assert.equal((await saved(ada)).bytes.toString(), NOTES);
    await stage(ada).locator("#close").click();
    await row(ada, "voice.wav").locator(".open").click();
    await until("the sound being ready to play", () => stage(ada).locator("#shown audio").evaluate((a) => a.readyState >= 1 && a.duration > 0.5).catch(() => false));
    await stage(ada).locator("#close").click();
    await row(ada, "ticket.pdf").locator(".open").click();
    // Whether a PDF is drawn in the page is the browser's to say. Where it is not, the page offers other ways.
    await stage(ada).locator('#shown[data-as="pdf"]').getByRole("button", { name: "Download" }).waitFor();
    await shot(ada, "05-pdf");
    assert.equal(sha((await saved(ada)).bytes), sha(PDF));
    await stage(ada).locator("#close").click();
    await row(ada, "archive.bin").locator(".open").click();
    await stage(ada).locator('#shown[data-as="none"]').getByRole("button", { name: "Download" }).waitFor();
    // The arrows step through the files as they are listed.
    await stage(ada).locator("#next").click();
    await stage(ada).locator("#viewer-name", { hasText: "big-photo.png" }).waitFor();
    await stage(ada).locator("#close").click();
    for (const name of ["survey.bin", "full.bin"]) {
      await row(ada, name).locator(".open").click();
      assert.equal(sha((await saved(ada)).bytes), sha(sent[name].buffer), `${name} downloads as it went in`);
      await stage(ada).locator("#close").click();
    }
  });

  // ---- Dropped files, folders, renaming and moving
  part("a file dropped on the page lands in the open folder, and files are moved, renamed and found by name", async () => {
    await stage(ada).locator("#new-folder").click();
    await stage(ada).locator("#ask-name").fill("Trip");
    await stage(ada).locator("#ask-ok").click();
    await folder(ada, "Trip").locator(".open").click();
    await stage(ada).locator("#crumbs [aria-current]", { hasText: "Trip" }).waitFor();
    await (await frame(ada)).evaluate(() => {
      const carried = new DataTransfer();
      carried.items.add(new File(["packed,item\nyes,tent\n"], "packing.csv", { type: "text/csv" }));
      for (const type of ["dragenter", "dragover", "drop"]) dispatchEvent(new DragEvent(type, { dataTransfer: carried, bubbles: true, cancelable: true }));
    });
    await row(ada, "packing.csv").waitFor();
    assert.equal(await row(ada, "harbour.png").count(), 0, "a folder lists what is in it");
    // The folder that is open is in the address, so a reload comes back to it.
    assert.match(new URL(ada.url()).hash, /\?at=/);
    await ada.reload();
    await stage(ada).locator("#crumbs [aria-current]", { hasText: "Trip" }).waitFor();
    await row(ada, "packing.csv").waitFor();
    await stage(ada).locator("#crumbs button", { hasText: "Files" }).click();
    assert.equal(await row(ada, "packing.csv").count(), 0, "what was dropped went into the folder that was open");
    await menu(ada, row(ada, "harbour.png"));
    await pick(ada, "Move");
    await stage(ada).locator("#ask-folder").selectOption({ label: "Files / Trip" });
    await stage(ada).locator("#ask-ok").click();
    await row(ada, "harbour.png").waitFor({ state: "detached" });
    await menu(ada, row(ada, "notes.md"));
    await pick(ada, "Rename");
    await stage(ada).locator("#ask-name").fill("trip-notes.md");
    await stage(ada).locator("#ask-ok").click();
    await row(ada, "trip-notes.md").waitFor();
    // A name that is taken where the thing is: the question stays open and says so, and nothing is changed.
    await menu(ada, row(ada, "trip-notes.md"));
    await pick(ada, "Rename");
    await stage(ada).locator("#ask-name").fill("Voice.wav");
    await stage(ada).locator("#ask-ok").click();
    await stage(ada).locator("#ask-error").waitFor();
    assert.ok(await stage(ada).locator("#ask").evaluate((dialog) => dialog.open), "the question is still there");
    await stage(ada).locator("#ask-cancel").click();
    await stage(ada).locator("#new-folder").click();
    await stage(ada).locator("#ask-name").fill("trip");
    await stage(ada).locator("#ask-ok").click();
    await stage(ada).locator("#ask-error").waitFor();
    await stage(ada).locator("#ask-cancel").click();
    assert.equal(await stage(ada).locator("[data-folder]").count(), 1);
    assert.equal(await row(ada, "trip-notes.md").count(), 1);
    // A file that is added where its name is taken gets a name of its own.
    await stage(ada).locator("#picker").setInputFiles([sent["voice.wav"], sent["voice.wav"]]);
    await until("both copies being listed under names of their own", async () => new Set(await stage(ada).locator('[data-file^="voice"]').evaluateAll((rows) => rows.map((r) => r.dataset.file))).size === 3);
    // A file that could not be sent says so and goes at another try. An empty one says that it is.
    const cut = (route) => (route.request().method() === "POST" ? route.abort() : route.continue());
    await ada.route("**/api/tenants/*/automatons/**", cut);
    await stage(ada).locator("#picker").setInputFiles({ name: "empty.txt", mimeType: "text/plain", buffer: Buffer.alloc(0) });
    await stage(ada).locator('[data-sending="empty.txt"][data-failed]').waitFor({ timeout: 60_000 });
    assert.equal(await row(ada, "empty.txt").count(), 0);
    await ada.unroute("**/api/tenants/*/automatons/**", cut);
    await stage(ada).locator('[data-sending="empty.txt"]').getByRole("button").first().click();
    await row(ada, "empty.txt").locator(".open").click();
    await stage(ada).locator('#shown[data-as="text"] .none').waitFor();
    await stage(ada).locator("#close").click();
    // The bytes of a file do not arrive: nothing of it is kept, seen or not, and another try makes it once.
    const lose = (route) => (route.request().method() === "PUT" ? route.abort() : route.continue());
    await ada.route("**/api/tenants/*/automatons/**", lose);
    const chart = { name: "chart.bin", mimeType: "application/octet-stream", buffer: randomBytes(1_200_000) };
    await stage(ada).locator("#picker").setInputFiles(chart);
    await stage(ada).locator('[data-sending="chart.bin"][data-failed]').waitFor({ timeout: 60_000 });
    assert.equal((await named("chart.bin")).length, 0, "a file that did not arrive left no record");
    await ada.unroute("**/api/tenants/*/automatons/**", lose);
    await stage(ada).locator('[data-sending="chart.bin"]').getByRole("button").first().click();
    await row(ada, "chart.bin").waitFor({ timeout: 60_000 });
    const charts = await named("chart.bin");
    assert.equal(charts.length, 1);
    assert.equal(sha(await kept(charts[0].id)), sha(chart.buffer));
    await stage(ada).locator("#find").fill("harb");
    await row(ada, "harbour.png").waitFor();
    assert.equal(await stage(ada).locator("#list > li").count(), 1, "finding by name looks in every folder");
    // A picture has a small one of itself kept with it, which is what a list shows: nobody fetches the picture for it.
    await until("the picture having its small one", async () => (await up.read(up.person(up.ada), "File", (await named("harbour.png"))[0].id, up.app)).fields.small.startsWith("data:image/"));
    await row(ada, "harbour.png").locator(".kind.pic").waitFor();
    // A note is also found by what it says.
    await stage(ada).locator("#find").fill("boots");
    await row(ada, "trip-notes.md").waitFor();
    assert.equal(await row(ada, "harbour.png").count(), 0);
    await stage(ada).locator("#find").fill("");
    await shot(ada, "06-folders");
  });

  // ---- What each role may do
  then("a viewer reads, a participant adds and changes their own, and the node holds both to it", async () => {
    bo = await joins("viewer", "Bo", { colorScheme: "dark" });
    await openFiles(bo);
    await row(bo, "trip-notes.md").waitFor();
    assert.ok(await stage(bo).locator("#upload").isHidden(), "a viewer is offered no upload");
    assert.ok(await stage(bo).locator("#new-folder").isHidden());
    await shot(bo, "06b-viewer-dark");
    await menu(bo, row(bo, "trip-notes.md"));
    assert.equal(await stage(bo).getByRole("menuitem", { name: "Rename" }).count(), 0, "nor anything that changes a file");
    await pick(bo, "Open");
    await stage(bo).locator("#shown article h1").waitFor();
    assert.ok(await stage(bo).locator("#v-delete").isHidden());
    assert.equal((await saved(bo)).bytes.toString(), NOTES, "but reads and downloads every file");
    await stage(bo).locator("#close").click();
    notes = (await all("File")).find((r) => r.fields.name === "trip-notes.md");
    assert.equal(await tries(bo, "File", null, "write", { name: "x.txt", folder: "", kind: "text/plain", text: "x" }), 403, "and the node refuses a viewer what the page does not offer");
    assert.equal(await tries(bo, "File", notes.id, "trash", {}), 403);
    assert.equal(await (await frame(bo)).evaluate(() => quicksilver.upload("File", quicksilver.newId(), "x", { input: { name: "bo.bin", folder: "", kind: "", size: 1 } }).then(() => "made", (error) => error.status)), 403, "nor does it take a file from a viewer");
    assert.equal((await named("bo.bin")).length, 0);

    cy = await joins("participant", "Cy");
    await openFiles(cy);
    await stage(cy).locator("#picker").setInputFiles({ name: "cy-list.txt", mimeType: "text/plain", buffer: Buffer.from("milk\n") });
    await row(cy, "cy-list.txt").waitFor();
    await row(ada, "cy-list.txt").waitFor();
    assert.ok(await stage(cy).locator("#new-folder").isHidden(), "a participant adds files and keeps no folders");
    await menu(cy, row(cy, "trip-notes.md"));
    assert.equal(await stage(cy).getByRole("menuitem", { name: "Delete" }).count(), 0, "somebody else's file is not a participant's to change");
    await ada.keyboard.press("Escape");
    await cy.keyboard.press("Escape");
    assert.equal(await tries(cy, "File", notes.id, "rename", { name: "mine.md" }), 403);
    assert.equal(await tries(cy, "Folder", null, "add", { name: "Cy's", parent: "" }), 403);
    // The page sends a long text as a file of bytes, and the app holds to what a record keeps by itself.
    assert.equal(await tries(cy, "File", null, "write", { name: "long.txt", folder: "", kind: "text/plain", text: "x".repeat(32_001) }), 422);
    await menu(cy, row(cy, "cy-list.txt"));
    await pick(cy, "Rename");
    await stage(cy).locator("#ask-name").fill("shopping.txt");
    await stage(cy).locator("#ask-ok").click();
    await row(ada, "shopping.txt").waitFor();
    // What a participant deletes they can take back at once, or find under what is deleted. Not anybody else's.
    await menu(cy, row(cy, "shopping.txt"));
    await pick(cy, "Delete");
    await row(ada, "shopping.txt").waitFor({ state: "detached" });
    await stage(cy).locator("#note button").click();
    await row(ada, "shopping.txt").waitFor();
    await menu(cy, row(cy, "shopping.txt"));
    await pick(cy, "Delete");
    await row(cy, "shopping.txt").waitFor({ state: "detached" });
    await stage(cy).locator("#trash-link").click();
    assert.ok(await stage(cy).locator("#upload").isHidden(), "nothing is added among what is deleted");
    await menu(cy, row(cy, "shopping.txt"));
    await pick(cy, "Bring back");
    await row(ada, "shopping.txt").waitFor();
    await stage(cy).locator("#crumbs button").first().click();
    assert.equal(await tries(ada, "File", notes.id, "trash", {}), "made");
    assert.equal(await tries(cy, "File", notes.id, "restore", {}), 403);
    assert.equal(await tries(ada, "File", notes.id, "restore", {}), "made");
    await row(cy, "trip-notes.md").waitFor();
  });

  then("an editor deletes and brings back anybody's file, and removes a folder without losing what was in it", async () => {
    dee = await joins("editor", "Dee");
    await openFiles(dee);
    // Somebody who has the file open when it is deleted is told, and has it again when it is brought back.
    await row(bo, "shopping.txt").locator(".open").click();
    await stage(bo).locator("#shown pre").waitFor();
    await menu(dee, row(dee, "shopping.txt"));
    await pick(dee, "Delete");
    await row(dee, "shopping.txt").waitFor({ state: "detached" });
    await row(cy, "shopping.txt").waitFor({ state: "detached" });
    await stage(bo).locator('#shown[data-as="gone"]').waitFor();
    assert.ok(await stage(bo).locator("#v-download").isHidden());
    await stage(dee).locator("#trash-link").click();
    await menu(dee, row(dee, "shopping.txt"));
    await pick(dee, "Bring back");
    await row(cy, "shopping.txt").waitFor();
    await stage(bo).locator("#shown pre").waitFor();
    await stage(bo).locator("#close").click();
    await stage(dee).locator("#crumbs button").first().click();
    // A folder that is taken away takes nothing with it.
    // A folder that is taken away asks first if things are in it, and by itself takes nothing with it. Taking that
    // back makes the folder again with what was in it.
    await menu(dee, folder(dee, "Trip"));
    await pick(dee, "Remove folder");
    await stage(dee).locator("#ask-ok").click();
    await folder(dee, "Trip").waitFor({ state: "detached" });
    await row(dee, "harbour.png").waitFor();
    await row(ada, "packing.csv").waitFor();
    await stage(dee).locator("#note button").click();
    await folder(ada, "Trip").waitFor();
    await row(ada, "packing.csv").waitFor({ state: "detached" });
    await menu(dee, folder(dee, "Trip"));
    await pick(dee, "Remove folder");
    await stage(dee).locator("#ask-ok").click();
    await folder(dee, "Trip").waitFor({ state: "detached" });
    await row(ada, "packing.csv").waitFor();
  });

  // ---- A folder from the computer, several files at once, and a folder as a zip
  then("a folder is added with its folders and leaves as a zip, and several files are moved and deleted at once", async () => {
    const picked = mkdtempSync(join(tmpdir(), "quicksilver-files-picked-"));
    mkdirSync(join(picked, "Camp", "Maps"), { recursive: true });
    const camp = { "Camp/kit.txt": "tent\nstove\n", "Camp/Maps/north.txt": "north\n", "Camp/Maps/blob.dat": randomBytes(70_000), "Camp/README": "read me first\n" };
    for (const [path, bytes] of Object.entries(camp)) writeFileSync(join(picked, path), bytes);
    try {
      await stage(dee).locator("#folder-picker").setInputFiles(join(picked, "Camp"));
      await folder(ada, "Camp").locator(".open").click();
      await row(ada, "kit.txt").waitFor();
      await folder(ada, "Maps").locator(".open").click();
      await row(ada, "north.txt").waitFor();
      await row(ada, "blob.dat").waitFor({ timeout: 60_000 });
    } finally {
      rmSync(picked, { recursive: true, force: true });
    }
    // A small file that says nothing of what it is, is text if it reads as text: people see it and an agent reads it.
    assert.equal((await named("README"))[0].fields.text, "read me first\n");
    await stage(ada).locator("#crumbs button", { hasText: "Camp" }).click();
    await row(ada, "README").locator(".open").click();
    await stage(ada).locator('#shown[data-as="text"] pre').waitFor();
    await stage(ada).locator("#close").click();
    // The folder comes out as a zip with the same paths and bytes in it.
    await stage(ada).locator("#crumbs button", { hasText: "Files" }).click();
    await menu(ada, folder(ada, "Camp"));
    const [zipped] = await Promise.all([ada.waitForEvent("download"), pick(ada, "Download as a zip")]);
    assert.equal(zipped.suggestedFilename(), "Camp.zip");
    const inZip = unzipped(readFileSync(await zipped.path()));
    assert.deepEqual(Object.keys(inZip).sort(), Object.keys(camp).map((path) => path.slice("Camp/".length)).sort());
    for (const [path, bytes] of Object.entries(camp)) assert.equal(sha(inZip[path.slice("Camp/".length)]), sha(Buffer.from(bytes)), `${path} is in the zip as it went in`);
    // Several files are chosen and moved in one go, which can be taken back, and deleted in one go, which can too.
    await stage(ada).locator("#pick").click();
    for (const name of ["shopping.txt", "ticket.pdf", "archive.bin"]) await row(ada, name).locator(".open").click();
    await stage(ada).locator("#picked-move").click();
    await stage(ada).locator("#ask-folder").selectOption({ label: "Files / Camp" });
    await stage(ada).locator("#ask-ok").click();
    for (const name of ["shopping.txt", "ticket.pdf", "archive.bin"]) await row(dee, name).waitFor({ state: "detached" });
    assert.equal((await named("ticket.pdf"))[0].fields.folder, (await all("Folder")).find((f) => f.fields.name === "Camp" && f.fields.status === "Kept").id);
    await stage(ada).locator("#note button").click();
    for (const name of ["shopping.txt", "ticket.pdf", "archive.bin"]) await row(dee, name).waitFor();
    await menu(ada, row(ada, "ticket.pdf"));
    await pick(ada, "Select");
    await row(ada, "archive.bin").locator(".open").click();
    await stage(ada).locator("#picked-delete").click();
    await row(dee, "ticket.pdf").waitFor({ state: "detached" });
    await row(dee, "archive.bin").waitFor({ state: "detached" });
    await row(dee, "shopping.txt").waitFor();
    await stage(ada).locator("#note button").click();
    await row(dee, "ticket.pdf").waitFor();
    await row(dee, "archive.bin").waitFor();
    // A participant who chooses somebody else's file with their own deletes only their own.
    await stage(cy).locator("#pick").click();
    for (const name of ["shopping.txt", "ticket.pdf"]) await row(cy, name).locator(".open").click();
    await stage(cy).locator("#picked-delete").click();
    await row(ada, "shopping.txt").waitFor({ state: "detached" });
    await stage(cy).locator("#note button").click();
    await row(ada, "shopping.txt").waitFor();
    assert.equal((await named("ticket.pdf"))[0].fields.status, "Kept");
    // A folder can go with the files in it: they are deleted, not lost.
    await menu(dee, folder(dee, "Camp"));
    await pick(dee, "Remove folder");
    await stage(dee).locator("#ask-also").check();
    await stage(dee).locator("#ask-ok").click();
    await folder(ada, "Camp").waitFor({ state: "detached" });
    assert.equal(await row(ada, "kit.txt").count(), 0);
    // Taking that back puts the folder back as it was, with its folders and the files in them.
    const campWas = (await named("north.txt"))[0].fields.folder;
    await stage(dee).locator("#note button").click();
    await folder(ada, "Camp").waitFor();
    await until("the files being back in their folders", async () => (await all("File")).filter((r) => ["kit.txt", "north.txt", "blob.dat", "README"].includes(r.fields.name)).every((r) => r.fields.status === "Kept"));
    assert.equal((await named("north.txt"))[0].fields.folder, campWas);
    assert.equal((await all("Folder")).find((f) => f.id === campWas).fields.status, "Kept", "a folder inside it is back too");
    // And with the folder gone for good, a file that is brought back from Deleted brings its folders with it.
    await menu(dee, folder(dee, "Camp"));
    await pick(dee, "Remove folder");
    await stage(dee).locator("#ask-also").check();
    await stage(dee).locator("#ask-ok").click();
    await folder(ada, "Camp").waitFor({ state: "detached" });
    await stage(dee).locator("#trash-link").click();
    await menu(dee, row(dee, "north.txt"));
    await pick(dee, "Bring back");
    await folder(ada, "Camp").waitFor();
    // The folder is put back first, and the file after it.
    await until("the file being back", async () => (await named("north.txt"))[0].fields.status === "Kept");
    assert.equal((await all("Folder")).find((f) => f.id === campWas).fields.status, "Kept");
    await stage(dee).locator("#crumbs button", { hasText: "Files" }).click();
    await menu(dee, folder(dee, "Camp"));
    await pick(dee, "Remove folder");
    await stage(dee).locator("#ask-also").check();
    await stage(dee).locator("#ask-ok").click();
    await folder(ada, "Camp").waitFor({ state: "detached" });
    assert.deepEqual([...new Set((await all("File")).filter((r) => ["kit.txt", "north.txt", "blob.dat", "README"].includes(r.fields.name)).map((r) => r.fields.status))], ["Trashed"]);
  });

  // ---- A note: a small text file that is written in the page
  then("a note is made and written in the page, and is the record an agent reads", async () => {
    await stage(cy).locator("#new-note").click();
    await stage(cy).locator("#ask-name").fill("plan.md");
    await stage(cy).locator("#ask-ok").click();
    await stage(cy).locator("#shown textarea").fill("# Plan\n\nLeave at six.\n");
    await stage(cy).locator("#shown textarea").press("Control+s");
    await stage(cy).locator("#shown article h1", { hasText: "Plan" }).waitFor();
    assert.equal((await named("plan.md"))[0].fields.text, "# Plan\n\nLeave at six.\n", "what is written in the page is in the record, for an agent to read");
    // Two people write in it at once: what each changed is put together line by line, in the page and in the record.
    const planId = (await named("plan.md"))[0].id;
    await stage(cy).locator("#v-edit").click();
    await stage(cy).locator("#shown textarea").fill("# Plan\n\nLeave at seven.\n");
    up.fine(await up.move(up.person(up.ada), "File", planId, "rewrite", { text: "# Plan for Friday\n\nLeave at six.\n" }, up.app), "rewriting under the writer");
    await until("the other change being in what is typed", async () => (await stage(cy).locator("#shown textarea").inputValue()) === "# Plan for Friday\n\nLeave at seven.\n");
    assert.ok(await stage(cy).locator("#viewer-about.told").isVisible(), "the writer is told that somebody else wrote in it");
    await stage(cy).locator("#v-save").click();
    await stage(cy).locator("#shown article p", { hasText: "seven" }).waitFor();
    assert.equal((await named("plan.md"))[0].fields.text, "# Plan for Friday\n\nLeave at seven.\n");
    assert.equal((await named("plan.md"))[0].fields.changed_by, (await named("plan.md"))[0].fields.owner);
    // Where both changed the same line, both versions are kept, the writer's first, and nothing is saved until they
    // have seen it.
    await stage(cy).locator("#v-edit").click();
    await stage(cy).locator("#shown textarea").fill("# Plan for Friday\n\nLeave at eight.\n");
    up.fine(await up.move(up.person(up.ada), "File", planId, "rewrite", { text: "# Plan for Friday\n\nLeave at five.\n" }, up.app), "rewriting the same line under the writer");
    await until("both versions of the line being in what is typed", async () => (await stage(cy).locator("#shown textarea").inputValue()) === "# Plan for Friday\n\nLeave at eight.\nLeave at five.\n");
    assert.equal((await named("plan.md"))[0].fields.text, "# Plan for Friday\n\nLeave at five.\n", "nothing was written over what the other saved");
    await stage(cy).locator("#shown textarea").fill("# Plan for Friday\n\nLeave at eight.\n");
    await stage(cy).locator("#v-save").click();
    await stage(cy).locator("#shown article p", { hasText: "eight" }).waitFor();
    assert.equal((await named("plan.md"))[0].fields.text, "# Plan for Friday\n\nLeave at eight.\n");
    // A rewrite that says which text it was written from is refused once that text is not the newest.
    const stale = await up.move(up.person(up.ada), "File", planId, "rewrite", { text: "late", rev: 1 }, up.app);
    assert.notEqual(stale.http, 200, "a rewrite from an old text is refused");
    await stage(cy).locator("#close").click();
    // Somebody else's note is not a participant's to write in, and a file of bytes is nobody's.
    await row(cy, "trip-notes.md").locator(".open").click();
    await stage(cy).locator("#shown article").waitFor();
    assert.ok(await stage(cy).locator("#v-edit").isHidden());
    await stage(cy).locator("#close").click();
    await row(ada, "harbour.png").locator(".open").click();
    await stage(ada).locator("#shown img").waitFor();
    assert.ok(await stage(ada).locator("#v-edit").isHidden());
    await stage(ada).locator("#close").click();
  });

  // ---- An agent, which reads and writes small text files as records
  then("an agent writes a text file that people open, and reads the ones people added", async () => {
    await up.join("p-eve", "Eve", "participant");
    const eve = up.person("p-eve"); // an agent acts as its person, with their role
    up.fine(await up.move(eve, "File", "from-agent", "write", { name: "summary.md", folder: "", kind: "text/markdown", text: "# Summary\n\nTwo things are packed.\n" }, up.app), "an agent writing a file");
    await row(ada, "summary.md").locator(".open").click();
    await stage(ada).locator("#shown article h1", { hasText: "Summary" }).waitFor();
    await stage(ada).locator("#close").click();
    const read = await up.ask(eve, "GET", `tdata/File?$filter=${encodeURIComponent("name eq 'packing.csv'")}`, undefined, up.app);
    assert.equal(read.rows[0].fields.text, "packed,item\nyes,tent\n", "what a person added as a small text file is there to read in its record");
    up.fine(await up.move(eve, "File", "from-agent", "rewrite", { text: "# Summary\n\nThree things are packed.\n" }, up.app), "an agent rewriting its file");
    await row(ada, "summary.md").locator(".open").click();
    await stage(ada).locator("#shown article p", { hasText: "Three things" }).waitFor();
    await stage(ada).locator("#close").click();
    up.fine(await up.move(eve, "File", "wide", "write", { name: "wide.md", folder: "", kind: "text/markdown", text: `# Wide\n\n${"long".repeat(60)}\n\n| item | packed |\n| --- | --- |\n| tent | yes |\n\n\`\`\`\n${"code ".repeat(60)}\n\`\`\`\n` }, up.app), "an agent writing a wide file");
  });

  // ---- A reference: another app's page, and the widget at home, open a file
  then("another app's page and the widget at home open a file by its reference", async () => {
    const harbour = (await all("File")).find((r) => r.fields.name === "harbour.png");
    await ada.goto(`${up.home}/chores`);
    await stage(ada).locator("#open").waitFor({ state: "attached" });
    // The page that asks is gone once the shell has gone where it asked, so nothing is heard back from it.
    await (await frame(ada)).evaluate(([app, file]) => { quicksilver.navigate({ app, with: { file } }); }, [up.app, harbour.id]);
    await stage(ada).locator("#viewer-name", { hasText: "harbour.png" }).waitFor();
    await until("the picture being drawn", () => stage(ada).locator("#shown img").evaluate((img) => img.naturalWidth === 640).catch(() => false));
    // And once more while the page is open already.
    await stage(ada).locator("#close").click();
    await (await frame(ada, "[data-slot-chat] iframe")).evaluate(([app, file]) => quicksilver.navigate({ app, with: { file } }), [up.app, notes.id]);
    await stage(ada).locator("#viewer-name", { hasText: "trip-notes.md" }).waitFor();
    await ada.goto(up.home);
    const widget = ada.frameLocator(`[data-widget="${up.app}/recent"] iframe`);
    await widget.locator('[data-file="summary.md"]').waitFor();
    await shot(ada, "07-home");
    await widget.locator('[data-file="summary.md"] button').click();
    await stage(ada).locator("#viewer-name", { hasText: "summary.md" }).waitFor();
  });

  // ---- Deleted files keep their bytes, and go for good when an editor says so
  const fields = async (id) => (await up.read(up.person(up.ada), "File", id, up.app)).fields;
  then("a deleted file keeps its bytes and comes back, and an admin deletes it for good, one or all", async () => {
    await openFiles(ada);
    const DAY = 86_400_000;
    const same = randomBytes(40_000);
    const goners = { "goes.bin": same, "twin.bin": same, "spare-1.bin": randomBytes(3000), "spare-2.bin": randomBytes(4000) };
    await stage(ada).locator("#picker").setInputFiles(Object.entries(goners).map(([name, buffer]) => ({ name, mimeType: "application/octet-stream", buffer })));
    for (const name of Object.keys(goners)) await row(ada, name).waitFor();
    const idOf = async (name) => (await named(name))[0].id;
    [goes, twin] = [await idOf("goes.bin"), await idOf("twin.bin")];
    await menu(ada, row(ada, "goes.bin"));
    await pick(ada, "Delete");
    await row(ada, "goes.bin").waitFor({ state: "detached" });
    // Deleted, it is all there, for thirty days from now.
    assert.equal(sha(await kept(goes)), sha(same), "a deleted file keeps its bytes");
    const days = ((await fields(goes)).goes - Date.now()) / DAY;
    assert.ok(days > 29.9 && days <= 30, `a deleted file goes for good thirty days on, and this one in ${days}`);
    await stage(ada).locator("#trash-link").click();
    await row(ada, "goes.bin").locator(".open").click();
    assert.equal(sha((await saved(ada)).bytes), sha(same), "a deleted file opens and downloads from Deleted");
    await stage(ada).locator("#v-restore").click();
    await until("the file being kept again", async () => (await fields(goes)).status === "Kept");
    assert.equal((await fields(goes)).goes, null, "a file that was brought back has no day to go on");
    assert.equal(sha(await kept(goes)), sha(same), "a file that was brought back has its bytes");
    await stage(ada).locator("#close").click();
    await stage(ada).locator("#crumbs button").first().click();
    // A participant deletes their own and can bring it back, and is not asked to delete anything for good.
    await openFiles(cy);
    await menu(cy, row(cy, "shopping.txt"));
    await pick(cy, "Delete");
    await stage(cy).locator("#trash-link").click();
    const shopping = await idOf("shopping.txt");
    await menu(cy, row(cy, "shopping.txt"));
    assert.equal(await stage(cy).getByRole("menuitem", { name: "Delete for good" }).count(), 0);
    assert.ok(await stage(cy).locator("#empty-trash").isHidden(), "only who keeps the folders empties Deleted");
    await pick(cy, "Bring back");
    await row(ada, "shopping.txt").waitFor();
    assert.equal(await tries(cy, "File", shopping, "trash", {}), "made");
    assert.equal(await tries(cy, "File", shopping, "purge", {}), 403);
    assert.equal(await tries(cy, "File", shopping, "restore", {}), "made");
    assert.notEqual(await tries(ada, "File", twin, "purge", {}), "made", "a file that is not deleted is not deleted for good");
    // An admin deletes it for good, after being asked: the node has its bytes no more, and nothing offers it back.
    await menu(ada, row(ada, "goes.bin"));
    await pick(ada, "Delete");
    await stage(ada).locator("#trash-link").click();
    await menu(ada, row(ada, "goes.bin"));
    await pick(ada, "Delete for good");
    await stage(ada).locator("#ask-cancel").click();
    assert.equal((await fields(goes)).status, "Trashed", "saying no keeps it");
    await menu(ada, row(ada, "goes.bin"));
    await pick(ada, "Delete for good");
    await stage(ada).locator("#ask-ok").click();
    await row(ada, "goes.bin").waitFor({ state: "detached" });
    await until("the file being gone", async () => (await fields(goes)).status === "Gone");
    assert.equal(await kept(goes), 404, "the bytes of a file that is gone for good are freed");
    assert.equal((await fields(goes)).bytes, null);
    assert.equal(sha(await kept(twin)), sha(same), "another file of the same bytes is whole");
    for (const move of ["restore", "trash", "purge"]) assert.notEqual(await tries(ada, "File", goes, move, {}), "made", `${move} does nothing to a file that is gone`);
    // A link to it finds Files, and no file.
    await ada.goto(`${up.home}/${up.app}?at=${encodeURIComponent(`file:${goes}`)}`).catch(() => {});
    await (await frame(ada)).evaluate((id) => quicksilver.setAt(`file:${id}`), goes);
    await ada.reload();
    await row(ada, "twin.bin").waitFor();
    assert.ok(await stage(ada).locator("#viewer").evaluate((dialog) => !dialog.open), "a file that is gone is not opened");
    assert.equal(await row(ada, "goes.bin").count(), 0);
    // Empty Deleted takes everything that is deleted, the notes too.
    for (const name of ["spare-1.bin", "spare-2.bin"]) { await menu(ada, row(ada, name)); await pick(ada, "Delete"); await row(ada, name).waitFor({ state: "detached" }); }
    up.fine(await up.move(up.person(up.ada), "File", "said", "write", { name: "said.md", folder: "", kind: "text/markdown", text: "soon gone" }, up.app), "a note to delete");
    up.fine(await up.move(up.person(up.ada), "File", "said", "trash", {}, up.app), "deleting it");
    await stage(ada).locator("#trash-link").click();
    await row(ada, "said.md").waitFor();
    const binned = (await all("File")).filter((r) => r.fields.status === "Trashed").map((r) => r.id);
    assert.ok(binned.length >= 3);
    await shot(ada, "07a-deleted");
    // One that is chosen goes by itself, and the rest stay until Deleted is emptied.
    await menu(ada, row(ada, "spare-1.bin"));
    await pick(ada, "Select");
    await stage(ada).locator("#picked-purge").click();
    await stage(ada).locator("#ask-ok").click();
    await row(ada, "spare-1.bin").waitFor({ state: "detached" });
    await stage(ada).locator("#picked").waitFor({ state: "hidden" });
    assert.equal((await fields("said")).status, "Trashed");
    await stage(ada).locator("#empty-trash").click();
    await shot(ada, "07b-empty-deleted");
    await stage(ada).locator("#ask-ok").click();
    await stage(ada).locator("#empty").waitFor();
    await until("everything deleted being gone", async () => (await all("File")).every((r) => r.fields.status !== "Trashed"));
    for (const id of binned) {
      const f = await fields(id);
      assert.deepEqual([f.status, f.bytes, f.text], ["Gone", null, ""], "what was in Deleted is gone, bytes and text");
    }
    assert.equal(await kept(await idOf("spare-1.bin")), 404);
    await stage(ada).locator("#crumbs button").first().click();
    assert.ok(await stage(ada).locator("#trash-link").isHidden(), "with nothing deleted there is no Deleted to go to");
  });

  // ---- A folder that comes back where one of its name was made meanwhile, and names with a slash
  then("a folder that comes back beside a new one of its name takes a name of its own, and a name has no slash", async () => {
    await openFiles(dee);
    for (const [id, input] of [["f-old", { name: "Plans", parent: "" }]]) up.fine(await up.move(up.person(up.ada), "Folder", id, "add", input, up.app), "a folder");
    up.fine(await up.move(up.person(up.ada), "File", "in-plans", "write", { name: "plan.md", folder: "f-old", kind: "text/markdown", text: "first" }, up.app), "a note in it");
    up.fine(await up.move(up.person(up.ada), "File", "in-plans", "trash", {}, up.app), "deleting it");
    up.fine(await up.move(up.person(up.ada), "Folder", "f-old", "drop", {}, up.app), "removing the folder");
    up.fine(await up.move(up.person(up.ada), "Folder", "f-new", "add", { name: "Plans", parent: "" }, up.app), "another of its name");
    await folder(dee, "Plans").waitFor();
    await stage(dee).locator("#trash-link").click();
    await menu(dee, row(dee, "plan.md"));
    await pick(dee, "Bring back");
    await until("the folder being back", async () => (await up.read(up.person(up.ada), "Folder", "f-old", up.app)).fields.status === "Kept");
    await until("the folder that came back having a name of its own", async () => {
      const names = (await all("Folder")).filter((r) => r.fields.status === "Kept" && r.fields.parent === "").map((r) => r.fields.name.toLowerCase());
      return new Set(names).size === names.length;
    });
    assert.equal((await fields("in-plans")).folder, "f-old", "the file is in the folder it was in");
    await stage(dee).locator("#crumbs button").first().click();
    await menu(dee, row(dee, "twin.bin"));
    await pick(dee, "Rename");
    await stage(dee).locator("#ask-name").fill("a/b.bin");
    await stage(dee).locator("#ask-ok").click();
    await stage(dee).locator("#ask-error").waitFor();
    assert.equal((await fields(twin)).name, "twin.bin", "a name with a slash in it is not taken");
    await stage(dee).locator("#ask-cancel").click();
  });

  // ---- A small text file is counted in characters, as the app counts
  then("a text file of up to 32,000 characters is kept in its record", async () => {
    const accents = "é".repeat(20_000); // 40,000 bytes
    const long = "a".repeat(32_001);
    await stage(dee).locator("#picker").setInputFiles([{ name: "accents.txt", mimeType: "text/plain", buffer: Buffer.from(accents) }, { name: "long.txt", mimeType: "text/plain", buffer: Buffer.from(long) }]);
    await row(dee, "accents.txt").waitFor();
    await row(dee, "long.txt").waitFor();
    const accented = (await named("accents.txt"))[0].fields;
    assert.deepEqual([accented.bytes, sha(Buffer.from(accented.text))], [null, sha(Buffer.from(accents))], "text of fewer characters than the most is its record, whatever its bytes");
    assert.equal((await named("long.txt"))[0].fields.bytes.hash, sha(Buffer.from(long)), "and one character more is kept as bytes");
  });

  // ---- What the shell hands over of a drop, where it takes drops: files with the folders they came in
  then("files and folders dropped from the computer over the page land with their folders, once", async () => {
    const dropper = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    const eli = await dropper.newPage();
    eli.setDefaultTimeout(20_000);
    await eli.goto(await up.inviteLink("editor"));
    await eli.getByLabel("Your name").fill("Eli");
    await eli.getByRole("button", { name: "Join" }).click();
    await eli.locator(".person", { hasText: "Eli (you)" }).waitFor();
    await openFiles(eli);
    const handed = { "Camp/list.txt": "tent\n", "Camp/maps/north.bin": [...randomBytes(5000)], "loose.txt": "by itself\n" };
    // A real drag from the computer: it comes in over the shell's bar, goes on over the page, and is dropped there,
    // on the sheet that the shell laid over the frame.
    const dropDir = mkdtempSync(join(tmpdir(), "quicksilver-files-drop-"));
    try {
      for (const [path, said] of Object.entries(handed)) {
        mkdirSync(join(dropDir, path, ".."), { recursive: true });
        writeFileSync(join(dropDir, path), typeof said === "string" ? said : Buffer.from(said));
      }
      const line = await dropper.newCDPSession(eli);
      const box = await eli.locator("main.stage iframe").boundingBox();
      const [x, y] = [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)];
      const files = [join(dropDir, "Camp"), join(dropDir, "loose.txt")];
      const drag = (type, at = { x, y }) => line.send("Input.dispatchDragEvent", { type, ...at, data: { items: [], files, dragOperationsMask: 1 } });
      await drag("dragEnter", { x, y: 10 });
      await eli.locator("main.stage [data-drop-sheet]").waitFor({ state: "attached" });
      await drag("dragOver");
      await drag("drop");
      await eli.locator("main.stage [data-drop-sheet]").waitFor({ state: "detached" });
    } catch (error) {
      rmSync(dropDir, { recursive: true, force: true });
      throw error;
    }
    await row(eli, "loose.txt").waitFor();
    await folder(eli, "Camp").locator(".open").click();
    await row(eli, "list.txt").waitFor();
    await folder(eli, "maps").locator(".open").click();
    await row(eli, "north.bin").waitFor();
    const north = (await named("north.bin"))[0];
    assert.equal(sha(await kept(north.id)), sha(Buffer.from(handed["Camp/maps/north.bin"])), "a file the shell hands over from a dropped folder is kept as it was");
    assert.deepEqual((await all("Folder")).filter((r) => r.id === north.fields.folder).map((r) => r.fields.name), ["maps"]);
    // One drop is taken once, though the shell and the page could both hear it.
    await new Promise((done) => setTimeout(done, 1500));
    for (const name of ["loose.txt", "list.txt", "north.bin"]) assert.equal((await named(name)).filter((r) => r.fields.status !== "Trashed" && r.fields.status !== "Gone").length, 1, `${name} was added once`);
    assert.equal((await all("Folder")).filter((r) => r.fields.name === "Camp" && r.fields.status !== "Dropped").length, 1, "and its folder once");
    rmSync(dropDir, { recursive: true, force: true });
    await dropper.close();
  });

  // ---- What is fetched only when it is asked for, and where a deleted file comes back to
  then("a picture with no preview and a video that was not asked for are not fetched, and a deleted file says where it comes back to", async () => {
    await openFiles(cy);
    await openFiles(dee);
    const fetched = [];
    cy.on("request", (request) => { if (request.url().includes("/$value")) fetched.push(request.url()); });
    await stage(cy).locator("#picker").setInputFiles([{ name: "zz-film.mp4", mimeType: "video/mp4", buffer: randomBytes(700_000) }, { name: "zz-photo.heic", mimeType: "image/heic", buffer: randomBytes(40_000) }]);
    await row(cy, "zz-film.mp4").waitFor();
    await row(cy, "zz-photo.heic").waitFor();
    await until("both being kept", async () => (await named("zz-film.mp4")).length + (await named("zz-photo.heic")).length === 2);
    fetched.length = 0;
    // A picture of a kind this browser does not draw is not fetched to find that out: its download is offered.
    await row(cy, "zz-photo.heic").locator(".open").click();
    await stage(cy).locator('#shown[data-as="none"]').getByRole("button", { name: "Download" }).waitFor();
    // A video that is stepped onto is not fetched until it is asked to play.
    await stage(cy).locator("#prev").click();
    await stage(cy).locator("#viewer-name", { hasText: "zz-film.mp4" }).waitFor();
    await stage(cy).locator("#shown .none button.primary").waitFor();
    assert.equal(fetched.length, 0, "nothing of the picture or the video was fetched");
    await stage(cy).locator("#shown .none button.primary").click();
    await until("the video being fetched", () => fetched.length === 1);
    await stage(cy).locator("#close").click();
    // A file whose folder was removed says where it comes back to, to each person as it is for them.
    await stage(dee).locator("#new-folder").click();
    await stage(dee).locator("#ask-name").fill("Shed");
    await stage(dee).locator("#ask-ok").click();
    await folder(cy, "Shed").locator(".open").click();
    await stage(cy).locator("#picker").setInputFiles([{ name: "tools.txt", mimeType: "text/plain", buffer: Buffer.from("spade\n") }]);
    await row(cy, "tools.txt").waitFor();
    await stage(cy).locator("#crumbs button", { hasText: "Files" }).click();
    await menu(dee, folder(dee, "Shed"));
    await pick(dee, "Remove folder");
    await stage(dee).locator("#ask-also").check();
    await stage(dee).locator("#ask-ok").click();
    await stage(cy).locator("#trash-link").click();
    // The word of the file may come a moment before the word of its folder.
    await until("a participant's file comes back to the top", async () => (await row(cy, "tools.txt").getAttribute("data-back")) === "top");
    await stage(dee).locator("#trash-link").click();
    await until("an editor's bringing it back brings the folder", async () => (await row(dee, "tools.txt").getAttribute("data-back")) === "folder");
    await menu(cy, row(cy, "tools.txt"));
    await pick(cy, "Bring back");
    await stage(cy).locator("#crumbs button", { hasText: "Files" }).click();
    await row(cy, "tools.txt").waitFor();
    assert.ok(await folder(cy, "Shed").count() === 0, "and the folder stays removed");
    await stage(dee).locator("#crumbs button", { hasText: "Files" }).click();
  });

  // ---- A phone, in the dark
  then("on a phone the list, the menu and a file are within the screen", async () => {
    phone = await browserOf(await up.deviceLink(up.ada), { viewport: { width: 390, height: 780 }, colorScheme: "dark", hasTouch: true, isMobile: true });
    await phone.locator(".person", { hasText: "Ada" }).waitFor();
    await openFiles(phone);
    await row(phone, "harbour.png").waitFor();
    assert.ok(await fits(phone), "the list is within a phone's width");
    await shot(phone, "08-phone");
    await row(phone, "harbour.png").locator(".more").tap();
    await stage(phone).locator("#menu").waitFor();
    await shot(phone, "09-phone-menu");
    await stage(phone).getByRole("menuitem", { name: "Open" }).tap();
    await until("the picture being drawn on the phone", () => stage(phone).locator("#shown img").evaluate((img) => img.naturalWidth === 640).catch(() => false));
    const box = await stage(phone).locator("#viewer").evaluate((dialog) => ({ width: dialog.getBoundingClientRect().width, inner: innerWidth }));
    assert.equal(box.width, box.inner, "a file fills a phone's screen");
    assert.ok(await fits(phone));
    await shot(phone, "10-phone-picture");
    await phone.emulateMedia({ colorScheme: "light" });
    await shot(phone, "11-phone-light");
    await stage(phone).locator("#close").tap();
    await row(phone, "wide.md").locator(".open").tap();
    await stage(phone).locator("#shown article td").first().waitFor();
    assert.ok(await stage(phone).locator("#shown article").evaluate((article) => article.scrollWidth <= article.clientWidth + 1), "Markdown with long words is within a phone's width");
    await shot(phone, "12-phone-markdown");
  });

  // ---- The way back
  then("the way back closes a file and then goes up a folder, and a reload opens the file that was open", async () => {
    const shown = (page) => stage(page).locator("#viewer-name");
    const onFile = (page) => decodeURIComponent(new URL(page.url()).hash).includes("at=file:");
    const top = async (page) => { await row(page, "wide.md").waitFor(); assert.ok(await stage(page).locator("#crumbs").isHidden()); };
    await phone.goBack();
    await shown(phone).waitFor({ state: "hidden" });
    await top(phone);
    await stage(phone).locator("#new-folder").tap();
    await stage(phone).locator("#ask-name").fill("Away");
    await stage(phone).locator("#ask-ok").tap();
    await folder(phone, "Away").locator(".open").tap();
    await stage(phone).locator("#crumbs [aria-current]", { hasText: "Away" }).waitFor();
    await (await frame(phone)).evaluate(() => {
      const carried = new DataTransfer();
      carried.items.add(new File(["ferry at nine\n"], "ferry.txt", { type: "text/plain" }));
      for (const type of ["dragenter", "dragover", "drop"]) dispatchEvent(new DragEvent(type, { dataTransfer: carried, bubbles: true, cancelable: true }));
    });
    await row(phone, "ferry.txt").locator(".open").tap();
    await shown(phone).filter({ hasText: "ferry.txt" }).waitFor();
    await until("the address naming the file", () => onFile(phone));
    await phone.reload();
    await shown(phone).filter({ hasText: "ferry.txt" }).waitFor();
    await shot(phone, "13-phone-reloaded-file");
    await phone.goBack();
    await shown(phone).waitFor({ state: "hidden" });
    await stage(phone).locator("#crumbs [aria-current]", { hasText: "Away" }).waitFor();
    await shot(phone, "14-phone-back-in-folder");
    // Closing a file by its own button is the same step back, so the next one goes up and does not open it again.
    await row(phone, "ferry.txt").locator(".open").tap();
    await shown(phone).filter({ hasText: "ferry.txt" }).waitFor();
    await stage(phone).locator("#close").tap();
    await shown(phone).waitFor({ state: "hidden" });
    await until("the address being the folder's again", () => !onFile(phone));
    await phone.goBack();
    await top(phone);
    assert.equal(await phone.locator(".frame-gone").count(), 0);
  });

  await run();

  console.log("Files: all of it holds");
} catch (error) {
  if (shots && browser) for (const [i, context] of browser.contexts().entries()) for (const page of context.pages()) await page.screenshot({ path: join(shots, `failure-${i}.png`) }).catch(() => {});
  throw error;
} finally {
  await browser?.close().catch(() => {});
  await up.stop();
}
