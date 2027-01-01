// What the bridge gives an app's page (`shell/bridge.js`, `quicksilver.*`), each call made from a page in the shell as
// an app would make it, by an admin and by somebody who is none: reading and asking about another app, keeping a draft,
// showing another app's page, Manage by its parts, requests, a code for a key, stopping a run, drops, and themes.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILT_IN, DEFAULT } from "../shell/js/theme.js";
import { atGateway, atNode, OWN_AT_NODE } from "../system/address.mjs";
import { cases } from "./cases.mjs";
import { chatBar, connectModel, forgeIn, forgeOf, frameOf, installs, invite, open, openApp, own, pageOf, root, stage, start, until, wears } from "./lib.mjs";

const { stack, stop, node, person } = await start(Number(process.env.QUICKSILVER_E2E_PORT ?? 18050), { templates: [join(root, "e2e/fixtures/helper")] });
async function joins(link, name) {
  const page = await person();
  await page.goto(link);
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Join" }).click();
  await page.locator(".person", { hasText: `${name} (you)` }).waitFor();
  return page;
}

const { base, part, then, run } = cases();

try {
  // What later cases have from earlier ones.
  let ada, forge, inChores, eve, evesChores;

  /** Somebody who is an admin of every app of the forge, and in none of its lists. */
  const checkAdmin = () => stack.token({ subject: "p-check", roles: ["admin"], tenant: forge });
  /** Make a call of the bridge in a page, and answer with what it gave or how it was refused. */
  const called = (frame, body, arg) => frame.evaluate(new Function("arg", `return (async () => { ${body} })().then((value) => ({ value }), (error) => ({ error: { status: error?.status, code: error?.code, why: error?.why } }));`), arg);
  base("a page reads another app's record types, moves and inputs, and asks whether the viewer may make them", async () => {
    ada = await person();
    await ada.goto(stack.ownerLink);
    await ada.getByLabel("Your name").fill("Ada");
    await ada.getByLabel("Your first forge").fill("Hayes house");
    await ada.getByRole("button", { name: "Set up" }).click();
    await ada.locator("[data-slot-chat]").waitFor();
    forge = forgeIn(ada);
    await connectModel(ada, { title: "Ada's key", model: "stub-1", key: "adas-secret" });
    await open(ada, "manage", "apps");
    await ada.locator('[data-template="helper"]').getByRole("checkbox").check();
    await installs(ada, ["chores", "files", "palette", "helper"]);
    await openApp(ada, "chores");
    await pageOf(ada).getByLabel("A new chore").waitFor();
    inChores = await stage(ada);

    const described = (await called(inChores, "return quicksilver.describe(arg);", "chores")).value;
    const chore = described.records.find((r) => r.name === "Chore");
    const add = chore.moves.find((m) => m.name === "add");
    assert.ok(described.title && add.opening && !chore.moves.find((m) => m.name === "finish").opening, "a page reads which moves of another app make a record");
    assert.equal(add.input.find((i) => i.name === "title")?.type, "string", "and what each move takes");
    // A title that the forge keeps for an app is what the app is called, on the shell's screens and to a page.
    const entitle = async (title) => (await own(ada, `Forge('${forge}')/App.entitle`, { app: "chores", title })).status;
    assert.equal(await entitle("House chores"), 200, "an admin gives an app of the forge a title");
    await until("a page being told the app's title", async () => (await called(inChores, "return quicksilver.describe(arg);", "chores")).value?.title === "House chores");
    await until("the shell calling the app by it", async () => (await ada.title()).includes("House chores"));
    await entitle("");
    await until("the title the app had being back", async () => !(await ada.title()).includes("House chores"));
    // Ctrl with K inside an app's page opens the shell's go-to list, as it does on the shell's own screens.
    await inChores.locator("body").press("Control+k");
    await ada.locator("[data-launcher-open]").waitFor();
    await ada.keyboard.press("Escape");
    await ada.locator("[data-launcher-open]").waitFor({ state: "detached" });
    assert.equal((await called(inChores, 'return quicksilver.describe("ledger");')).error.code, "no_such_app", "but nothing of an app that is not the forge's");
    const [another, its] = (await called(inChores, 'return quicksilver.can([{ app: arg, record: "Pin", move: "keep", input: { text: "x" } }, { record: "Chore", move: "add", input: { title: "x" } }]);', "helper")).value;
    assert.ok(another.allowed && its.allowed, "a page asks whether the viewer may make a move of another app of the forge");
    assert.equal((await called(inChores, 'return quicksilver.can([{ app: "ledger", record: "Theme", move: "add" }]);')).error.code, "no_such_app");
    const many = (await called(inChores, 'return quicksilver.can(Array.from({ length: 150 }, (_, n) => ({ record: "Chore", move: "add", input: { title: "x" + n } })));')).value;
    assert.deepEqual([many.length, many.every((a) => a.allowed === its.allowed)], [150, true], "a page asks about a long list at once and is answered for each");
  });

  part("an element is made with its `dataset` in one go, as agents write it", async () => {
    const made = await called(inChores, `const row = Object.assign(document.createElement("li"), { textContent: "Milk", dataset: { id: "c-1", madeBy: "ada" } });
      const line = Object.assign(document.createElementNS("http://www.w3.org/2000/svg", "line"), { dataset: { id: "c-2" } });
      return [row.outerHTML, line.getAttribute("data-id")];`);
    assert.deepEqual(made.value, ['<li data-id="c-1" data-made-by="ada">Milk</li>', "c-2"]);
  });

  part("a press counts though the screen changes while it is held, in a page and in the shell", async () => {
    const hold = async (button) => {
      await button.hover();
      await ada.mouse.down();
    };
    await openApp(ada, "chores");
    const add = (title) => inChores.evaluate((title) => quicksilver.move("Chore", quicksilver.newId(), "add", { title }), title);
    inChores = await stage(ada);
    await add("Sweep the stairs");
    await hold(pageOf(ada).getByRole("button", { name: "Finish Sweep the stairs" }));
    await add("Water the plants");
    await ada.mouse.up();
    await pageOf(ada).getByRole("button", { name: "Reopen Sweep the stairs" }).waitFor();
    await pageOf(ada).getByText("Water the plants").waitFor();

    // All of the home screen is in view, so that nothing scrolls from under the press.
    await ada.setViewportSize({ width: 1180, height: 1600 });
    await open(ada);
    await hold(ada.locator('[data-app="files"]').getByRole("link", { name: "Open" }));
    // The shell draws its screen whenever anything it follows changes, and when the address does.
    await ada.evaluate(() => { dispatchEvent(new HashChangeEvent("hashchange", { oldURL: location.href })); });
    await ada.mouse.up();
    await pageOf(ada).locator("#find").waitFor();
    await ada.setViewportSize({ width: 1180, height: 820 });
    await openApp(ada, "chores");
    inChores = await stage(ada);
  });

  part("on a first visit with a phone, nothing of the home screen moves once it is there, however late and tall a widget is", async () => {
    const { cookies } = await ada.context().storageState();
    const phone = await person({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, storageState: { cookies, origins: [] } });
    const come = Promise.withResolvers();
    await phone.route("**/apps/chores/**/pages/*", async (route) => {
      await come.promise;
      return route.fulfill({ contentType: "text/html", body: `<!doctype html><html><script src="/apps/quicksilver/ui/bridge.js"></script><script>quicksilver.resize(600);</script><ul data-fit>${"<li>Tall</li>".repeat(30)}</ul></html>` });
    });
    await phone.goto(stack.url.gateway + "/apps/quicksilver/ui/");
    // The last app, at the foot of the screen, where the chat bar comes as well.
    await phone.locator('[data-app]:last-child a.whole').waitFor();
    // Looked up anew each time, since a redraw makes the link again.
    const middle = (scroll) => phone.evaluate((scroll) => {
      const link = document.querySelector('[data-app]:last-child a.whole');
      if (scroll) link.scrollIntoView({ block: "center" });
      const { left, top, width, height } = link.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2 };
    }, scroll);
    const before = await middle(true);
    come.resolve();
    await phone.frameLocator('[data-widget="chores/glance"] iframe').getByText("Tall").first().waitFor();
    await phone.locator("[data-slot-chat][data-sized]").waitFor();
    const last = await phone.locator("[data-app]").last().getAttribute("data-app");
    const after = await middle(false);
    // A font that is still on its way may change a line by a little.
    assert.ok(Math.abs(after.y - before.y) < 8, `it moved from ${before.y} to ${after.y}`);
    // No widget scrolls: what has no room is counted, in each size that the person picks and whichever way the phone is held.
    const inWidget = await frameOf(phone, '[data-widget="chores/glance"] iframe');
    const seen = () => inWidget.evaluate(() => ({ size: quicksilver.size, rows: document.querySelectorAll("li:not([data-unfit])").length, more: parseInt(document.querySelector(".fit-more").textContent, 10), fits: document.documentElement.scrollHeight <= innerHeight }));
    const pick = async (size) => {
      await phone.locator(`[data-widget="chores/glance"] [data-size-pick="${size}"]`).tap();
      await until(`the widget being told that it is ${size}`, async () => (await seen()).size === size);
      const now = await seen();
      assert.ok(now.fits && now.rows > 0 && now.rows + now.more === 30, `${size}: ${JSON.stringify(now)}`);
      return now.rows;
    };
    await phone.locator("[data-sizes]").tap();
    const [large, small] = [await pick("large"), await pick("small")];
    assert.ok(large > small, "a larger one shows more");
    await phone.locator("[data-sizes]").tap();
    for (const viewport of [{ width: 852, height: 393 }, { width: 393, height: 852 }]) {
      await phone.setViewportSize(viewport);
      assert.ok(await phone.evaluate(() => {
        const tiles = [...document.querySelectorAll("[data-widget]")].map((tile) => tile.getBoundingClientRect());
        return tiles.every((a, i) => a.left >= 0 && a.right <= innerWidth && tiles.every((b, j) => i === j || a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top));
      }), `no widget lies over another or off the screen at ${viewport.width}`);
      await until("the widget filling the room it has now", async () => (await seen()).fits);
    }
    Object.assign(before, await middle(true));
    await phone.touchscreen.tap(before.x, before.y);
    await until("the tap opening the app", () => phone.url().endsWith(`/${last}`));
    await phone.context().close();
  });

  part("a page keeps up to 64 KB for the tab, and the chat slot's page is told which screen it is under", async () => {
    const long = "k".repeat(40_000);
    assert.equal((await called(inChores, "await quicksilver.keep({ draft: arg }); return (await quicksilver.kept()).draft.length;", long)).value, long.length, "a page keeps a long draft for the tab");
    assert.equal((await called(inChores, "return quicksilver.keep({ draft: arg });", "k".repeat(70_000))).error.code, "bad_input", "up to 64 KB");
    await called(inChores, "return quicksilver.keep(null);");

    const bar = await frameOf(ada, "[data-slot-chat] iframe");
    assert.deepEqual((await called(bar, "return quicksilver.looking();")).value, { app: "chores", page: null, at: "", screen: "", section: "" });
    await open(ada, "settings");
    assert.equal((await called(await frameOf(ada, "[data-slot-chat] iframe"), "return quicksilver.looking();")).value.screen, "settings", "what fills the chat slot hears which of the shell's own screens is open");
    await open(ada);
    assert.equal((await called(await frameOf(ada, "[data-slot-chat] iframe"), "return quicksilver.looking();")).value.screen, "home");
  });

  part("a page shows and opens another app's main page by asking for it", async () => {
    // The page of one app shows another app's main page, though that app has a widget.
    await ada.evaluate((to) => { location.hash = to; }, `#/f/${forge}/helper/front`);
    await ada.locator("main.stage iframe").waitFor();
    const inHelper = await until("the helper's page is up", async () => { const f = await stage(ada); return (await f?.evaluate(() => typeof window.quicksilver === "object").catch(() => false)) && f; });
    const shows = (what) => called(inHelper, `const room = document.body.appendChild(Object.assign(document.createElement("div"), { style: "height:120px" }));
    return new Promise((found, gone) => { const stop = quicksilver.embed(arg, room, { onOpen: (said) => { stop(); room.remove(); found(said); }, onGone: gone }); });`, what);
    assert.equal((await shows({ app: "chores" })).value.kind, "widget");
    assert.deepEqual((await shows({ app: "chores", main: true })).value, { page: null, kind: "page" }, "a page asks for an app's main page even when the app has a widget");
    assert.deepEqual((await shows({ app: "chores", page: "index" })).value, { page: null, kind: "page" }, "and `index` is the main page too");
    // Going elsewhere takes the page that asked away, so nothing is waited for from it.
    await called(inHelper, "quicksilver.navigate({ app: arg, page: 'index' });", "chores").catch(() => {});
    await pageOf(ada).getByLabel("A new chore").waitFor();
    assert.equal(new URL(ada.url()).hash, `#/f/${forge}/chores`);
  });

  part("a page sends an admin to a part of Manage", async () => {
    // Manage, by its parts: for an admin, and nobody else.
    assert.equal((await called(await stage(ada), 'return quicksilver.navigate({ manage: true, section: "nowhere" });')).error.code, "bad_name");
    await called(await stage(ada), 'quicksilver.navigate({ manage: true, section: "secrets" });').catch(() => {});
    await ada.locator('main[data-screen="manage"]').waitFor();
    await until("the part that was asked for is on the screen", () => ada.locator('[data-manage="secrets"]').evaluate((el) => { const r = el.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; }));
    eve = await joins(await invite(ada, "participant"), "Eve");
    await openApp(eve, "chores");
    await pageOf(eve).locator("body").waitFor();
    evesChores = await until("Eve's page is up", async () => { const f = await stage(eve); return (await f?.evaluate(() => typeof window.quicksilver === "object").catch(() => false)) && f; });
    assert.equal((await called(evesChores, "return quicksilver.navigate({ manage: true });")).error.code, "not_allowed", "somebody who is no admin is not sent to Manage");
    assert.equal((await called(evesChores, 'return quicksilver.look.wear("any", { forge: true });')).error.code, "not_allowed", "nor does a page of theirs change what the forge looks like");
    assert.equal((await called(evesChores, 'return quicksilver.look.wear("any");')).error.code, "no_such_theme", "and an app that keeps no themes has none to put on");
  });

  then("a page raises a request through the forge's Requests app, as the viewer, and follows how far it is", async () => {
    // A request through the forge's Requests app, which this forge gets now.
    const aRequest = { kind: "yes_no", title: "Order more stamps?", body: "", about: "", choices: [], rule: "first", need: 0, voters: [], fallback: "", within: 0 };
    assert.equal((await called(evesChores, "return quicksilver.requests.raise(arg);", aRequest)).error.code, "no_requests", "a forge without Requests says so");
    await open(ada, "manage", "apps");
    await ada.locator('[data-template="requests"]').getByRole("button", { name: /^Install/ }).click();
    await ada.locator('[data-template="requests"][data-state="installed"]').waitFor({ timeout: 30_000 });
    let refusal = null;
    const raised = await until("the request is made once the forge has Requests", async () => { const said = await called(evesChores, "return quicksilver.requests.raise(arg);", aRequest); refusal = said.error; return said.value; }).catch((error) => { throw new Error(`${error.message}: ${JSON.stringify(refusal)}`); });
    const kept = (await node(checkAdmin(), "GET", `${atNode(forge, "requests")}/Request('${raised.id}')`)).body;
    assert.equal(kept.fields.title, aRequest.title, "what a page raises is a request in the forge's Requests app");
    const eveId = await eve.evaluate(() => fetch("/auth/session", { method: "POST" }).then((r) => r.json()).then((s) => s.subject));
    assert.equal(kept.fields.requester, eveId, "made as whoever is looking");
    // How far the request is, for the page that raised it: who has not answered yet, and how it ended.
    const adaId = await ada.evaluate(() => fetch("/auth/session", { method: "POST" }).then((r) => r.json()).then((s) => s.subject));
    const far = (await called(evesChores, "return quicksilver.requests.state(arg);", raised.id)).value;
    assert.deepEqual({ status: far.status, outcome: far.outcome, answered: far.answered, left: far.asked - far.waiting.length }, { status: "Open", outcome: "", answered: 0, left: 0 });
    assert.ok(far.waiting.includes(adaId) && !far.waiting.includes(eveId), "a request of nobody by name waits for those who may answer, and not for whoever asked");
    assert.deepEqual(Object.keys(far).sort(), ["answered", "asked", "outcome", "status", "waiting"], "nothing else of the request is told");
    assert.equal((await called(evesChores, 'return quicksilver.requests.state("no-such-request");')).error.code, "no_such_request");
    await called(evesChores, "window.heard = []; quicksilver.requests.watch(arg, (state) => window.heard.push(state));", raised.id);
    await until("the page that watches is told how far the request is", () => evesChores.evaluate(() => window.heard.at(-1)?.status === "Open"));
    assert.equal((await node(checkAdmin(), "POST", `${atNode(forge, "requests")}/Request('${raised.id}')/App.answer`, { choice: "Yes" })).status, 200);
    const ended = await until("and when somebody answers, how it ended", () => evesChores.evaluate(() => { const last = window.heard.at(-1); return last?.status === "Settled" && last; }));
    assert.deepEqual({ answered: ended.answered, waiting: ended.waiting, outcome: ended.outcome.toLowerCase() }, { answered: 1, waiting: [], outcome: "yes" });
    await eve.context().close();
  });

  part("a page asks for a code in place of a key, and a program trades it for the key once", async () => {
    // A code in place of a key, which a program somewhere else trades for the key, once.
    await openApp(ada, "chores");
    await pageOf(ada).getByLabel("A new chore").waitFor();
    const coded = (await called(await stage(ada), 'return quicksilver.key.make({ name: "Lamp", moves: ["Chore.add"], code: true });')).value;
    assert.ok(/^[0-9a-f]{16}$/.test(coded.code) && coded.key === undefined && coded.origin === stack.url.gateway && coded.expiresAt > Date.now(), "a page gets a short code and not the key");
    const redeem = () => fetch(`${coded.origin}/auth/redeem`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: coded.code }) });
    const traded = await (await redeem()).json();
    const lamp = await fetch(`${stack.url.gateway}${atGateway(forge, "chores")}/tdata/Chore('lamp1')/App.add`, { method: "POST", headers: { Authorization: `Bearer ${traded.key}`, "Content-Type": "application/json", "Idempotency-Key": "lamp1" }, body: JSON.stringify({ title: "Change the bulb" }) });
    assert.equal(lamp.status, 200, "whoever brings the code gets a key that makes the moves it was for");
    assert.equal((await redeem()).status, 404, "once");
    await called(await stage(ada), "return quicksilver.key.revoke(arg);", coded.id);
  });

  part("a page stops a run that is going", async () => {
    // A run is stopped by its user, where this Quicksilver's runs can be stopped.
    assert.equal((await called(await stage(ada), 'return quicksilver.agent.stop("nosuchrun");')).error.status, 404, "a run that is not this app's is not stopped");
    const stops = (await node(stack.token({ subject: "p-check", roles: ["admin"] }), "GET", `${OWN_AT_NODE}/openapi.json`)).body?.paths?.["/tdata/Run('{id}')/App.stop"];
    assert.ok(stops, "this Quicksilver's runs can be stopped");
    const stopped = await called(await stage(ada), `const run = await quicksilver.agent.run({ text: "Slowly now: count the chores", thread: "stopping" });
      await quicksilver.agent.stop(run.id);
      return new Promise((done) => quicksilver.agent.watch("stopping", (runs) => { const mine = runs.find((r) => r.id === run.id)?.fields; if (mine && !["Queued", "Running"].includes(mine.status)) done(mine.status); }));`);
    assert.equal(stopped.value, "Failed", `a run that its user stopped has ended: ${JSON.stringify(stopped)}`);
  });

  part("files and folders dropped over a page reach it through the shell, with their folders", async () => {
    // Files and a folder dropped over a page: the shell reads the folder through and hands the page its files.
    const dropDir = mkdtempSync(join(tmpdir(), "quicksilver-drop-"));
    try {
      mkdirSync(join(dropDir, "trip/photos/empty"), { recursive: true });
      writeFileSync(join(dropDir, "trip/plan.txt"), "ferry at nine");
      writeFileSync(join(dropDir, "trip/photos/quay.txt"), "quay");
      writeFileSync(join(dropDir, "loose.txt"), "loose");
      mkdirSync(join(dropDir, "many"));
      for (let i = 0; i < 520; i++) writeFileSync(join(dropDir, "many", `f${String(i).padStart(3, "0")}.txt`), "x");
      await called(await stage(ada), `window.drops = []; window.overs = [];
      quicksilver.onDrop(async (items, more) => window.drops.push({ files: await Promise.all(items.map(async (i) => [[...i.path, i.file.name].join("/"), i.file.size < 100 ? await i.file.text() : ""])), ...more }), { onOver: (over) => window.overs.push(over) });`);
      const line = await ada.context().newCDPSession(ada);
      const box = await ada.locator("main.stage iframe").boundingBox();
      const [x, y] = [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)];
      const drag = (type, files, at = { x, y }) => line.send("Input.dispatchDragEvent", { type, ...at, data: { items: [], files, dragOperationsMask: 1 } });
      const drop = async (files) => {
        const had = await (await stage(ada)).evaluate(() => window.drops.length);
        // The drag comes in over the bar, which is the shell's own, and goes on over the page.
        await drag("dragEnter", files, { x, y: 10 });
        await ada.locator("main.stage [data-drop-sheet]").waitFor({ state: "attached" });
        await drag("dragOver", files);
        await drag("drop", files);
        return until("the page is handed what was dropped", async () => (await stage(ada)).evaluate((n) => window.drops[n], had));
      };
      const first = await drop([join(dropDir, "trip"), join(dropDir, "loose.txt")]);
      assert.deepEqual(first.files.sort(), [["loose.txt", "loose"], ["trip/photos/quay.txt", "quay"], ["trip/plan.txt", "ferry at nine"]], "each file comes with the folders it was in, and its bytes");
      assert.ok(first.folders.some((f) => f.join("/") === "trip/photos/empty") && !first.cut, "a folder with nothing in it is said too");
      assert.equal(await ada.locator("main.stage [data-drop-sheet]").count(), 0, "and nothing lies over the page once the drop is done");
      assert.ok((await (await stage(ada)).evaluate(() => window.overs)).includes(true), "the page hears the drag come over it");
      // A drag that comes in over the page itself is the frame's to hear: its bridge says so, and the sheet is there.
      await (await stage(ada)).evaluate(() => { const carried = new DataTransfer(); carried.items.add(new File(["x"], "x.txt")); document.dispatchEvent(new DragEvent("dragenter", { dataTransfer: carried, bubbles: true })); });
      await ada.locator("main.stage [data-drop-sheet]").waitFor({ state: "attached" });
      await ada.mouse.move(x, y);
      await ada.locator("main.stage [data-drop-sheet]").waitFor({ state: "detached" });
      const second = await drop([join(dropDir, "many")]);
      assert.ok(second.cut && second.files.length === 500, "a drop of more files than a page is handed says that it was cut");
      await line.detach();
    } finally {
      rmSync(dropDir, { recursive: true, force: true });
    }
  });

  // A theme that the forge wears from an app's record is on every screen the moment the record is revised.
  const tide = (text) => ({ tokens: { "color-text": text } });
  part("a theme that is worn from an app's record changes on the screen when the record is revised", async () => {
    const themed = (move, text) => node(checkAdmin(), "POST", `${atNode(forge, "palette")}/Theme('tide')/App.${move}`, { title: "Tide", tokens: JSON.stringify(tide(text)) });
    await until("the palette takes a theme", async () => (await themed("add", "#123456")).status === 200);
    // The themes to pick from are read when Manage is come to.
    await open(ada);
    await open(ada, "manage", "look");
    await ada.locator("[data-theme-pick] option", { hasText: "Tide (" }).first().waitFor({ state: "attached" });
    await ada.getByLabel("Theme of this forge").selectOption(await ada.locator('[data-manage="look"] option', { hasText: "Tide (" }).first().getAttribute("value"));
    await wears("the forge wears a theme that an app keeps", chatBar(ada), tide("#123456"), "light");
    assert.equal((await themed("revise", "#5a1e6b")).status, 200);
    await wears("and when somebody revises that theme, it is on the screen at once", chatBar(ada), tide("#5a1e6b"), "light");
    await wears("in the shell too", ada, tide("#5a1e6b"), "light");
    await ada.getByLabel("Theme of this forge").selectOption({ index: 0 });
  });

  then("a page puts its app's theme on for the viewer or, with an admin's yes, for the forge, and the go-to list puts a theme on by name", async () => {
    // A page of the app that keeps a theme puts it on: for whoever is looking, and for the forge by an admin.
    await ada.evaluate((to) => { location.hash = to; }, `#/f/${forge}/palette`);
    await ada.locator("main.stage iframe").waitFor();
    const inPalette = await until("the palette's page is up", async () => { const f = await stage(ada); return (await f?.evaluate(() => typeof window.quicksilver?.look?.wear === "function").catch(() => false)) && f; });
    await wears("before anything is put on, the default", ada, BUILT_IN[DEFAULT], "light");
    assert.deepEqual((await called(inPalette, 'return quicksilver.look.wear("tide");')).value, { theme: `palette/tide`, forge: false });
    await wears("a page puts one of its app's own themes on for whoever is looking", ada, tide("#5a1e6b"), "light");
    await wears("in every frame", chatBar(ada), tide("#5a1e6b"), "light");
    assert.equal((await called(inPalette, 'return quicksilver.look.wear("no-such");')).error.code, "no_such_theme");
    // These pages say yes to what they are asked, which an admin is before the forge's theme changes.
    assert.deepEqual((await called(inPalette, 'return quicksilver.look.wear("tide", { forge: true });')).value, { theme: `palette/tide`, forge: true });
    await until("the forge's theme is the app's", async () => (await forgeOf(ada, forge)).theme === `palette/tide`);

    // The go-to list takes a theme's name too, and Enter puts it on for this person alone.
    const goTo = async (typed) => {
      await ada.locator("[data-launcher]").first().click();
      await ada.getByRole("combobox", { name: "Go to an app, a page or a record" }).fill(typed);
    };
    await goTo("");
    assert.equal(await ada.locator("[data-launcher-open] [data-theme-place]").count(), 0, "with nothing typed the list is one of places");
    await ada.keyboard.press("Escape");
    await goTo("ember");
    await ada.locator('[data-launcher-open] [data-theme-place="ember"][aria-selected="true"]').waitFor();
    await ada.keyboard.press("Enter");
    await wears("a theme typed into the go-to list is on after Enter", ada, BUILT_IN.ember, "light");
    assert.equal(new URL(ada.url()).hash, `#/f/${forge}/palette`, "and the person is where they were");
    await goTo("forge's theme");
    await ada.locator('[data-launcher-open] [data-theme-place=""]').click();
    await wears("and the forge's own is one of them", ada, tide("#5a1e6b"), "light");
    await open(ada, "manage", "look");
    await ada.getByLabel("Theme of this forge").selectOption({ index: 0 });
  });

  then("a theme that a forge writes changes the shape of things and brings a font of its own, in the shell and in every page", async () => {
    // The font is a file that an app of the forge keeps, under a name that no device and nothing of Quicksilver's has.
    await openApp(ada, "files");
    const inFiles = await until("the page of Files is up", async () => { const f = await stage(ada); return (await f?.evaluate(() => typeof window.quicksilver?.upload === "function").catch(() => false)) && f; });
    const bytes = [...readFileSync(join(root, "shell/fonts/funnel-display-latin-700.woff2"))];
    const kept = (await called(inFiles, 'const data = new Blob([new Uint8Array(arg)]); return quicksilver.upload("File", quicksilver.newId(), data, { input: { name: "fern.woff2", folder: "", kind: "font/woff2", size: data.size } });', bytes)).value;
    const fern = {
      fonts: [{ family: "Fern", weight: "400 700", file: `files/File/${kept.id}` }],
      tokens: { "font-body": "Fern, serif", "radius-sm": "14px", "radius-md": "11px", "border-width": "2px", "app-gap": "22px", "bar-line": "1", "working-style": "pulse", "working-line": "4px" },
    };
    /** What the home and the chat bar are drawn with. */
    const drawn = async () => {
      const cards = await Promise.all((await ada.locator("[data-app]").all()).slice(0, 2).map((card) => card.boundingBox()));
      const of = (where, on, names) => where.locator(on).first().evaluate((el, names) => names.map((name) => getComputedStyle(el)[name]), names);
      return {
        between: Math.round(cards[1].x - cards[0].x - cards[0].width), card: await of(ada, "[data-app]", ["borderTopLeftRadius", "borderTopWidth"]),
        button: await of(chatBar(ada), "button.primary", ["borderTopLeftRadius", "borderTopWidth"]), select: await of(ada, ".bar select", ["borderTopLeftRadius"]),
      };
    };
    /** Whether what is written is in the first family that its style names, which came as a file. */
    const isIn = (where) => where.locator("body").evaluate((body) => {
      const family = getComputedStyle(body).fontFamily.split(",")[0].replaceAll('"', "");
      return family.startsWith("Fern") && [...document.fonts].some((font) => font.family.replaceAll('"', "") === family && font.status === "loaded");
    });
    await open(ada);
    await ada.locator("[data-app]").nth(1).waitFor();
    const before = await drawn();
    assert.equal((await own(ada, `Forge('${forge}')/App.keep_theme`, { id: "fern", title: "Fern", tokens: JSON.stringify(fern) })).status, 200);
    assert.equal((await own(ada, `Forge('${forge}')/App.set_theme`, { theme: "/fern" })).status, 200);
    await until("the shell being written in the theme's own font", () => isIn(ada));
    await until("and a page in its frame", () => isIn(chatBar(ada)));
    const after = await drawn();
    assert.deepEqual(after, { between: 22, card: ["14px", "2px"], button: ["11px", "2px"], select: ["11px"] });
    for (const what of Object.keys(after)) assert.notDeepEqual(after[what], before[what], `${what} was something else in the default`);
    await ada.reload();
    await until("it being on after a reload", async () => (await isIn(ada)) && (await isIn(chatBar(ada))));
    // A file that is not there leaves the next family, and whoever picks the theme is told.
    fern.fonts[0].file = "files/File/gone";
    assert.equal((await own(ada, `Forge('${forge}')/App.keep_theme`, { id: "fern", title: "Fern", tokens: JSON.stringify(fern) })).status, 200);
    await open(ada, "manage", "look");
    await ada.locator("[data-theme-font-lost]").waitFor();
    assert.equal(await isIn(ada), false);
    await ada.getByLabel("Theme of this forge").selectOption({ index: 0 });
  });

  await run();

  for (const page of [ada]) assert.deepEqual(page.failures.map(String), [], "no page threw anything");
} finally {
  await stop();
}
