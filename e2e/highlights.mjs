// Films the highlights clip of the README: a real forge, with a real agent that builds and changes an app.
//
//   mise run film                           films into .molten/film
//   node e2e/highlights.mjs <folder>        films every scene and cuts them into <folder>/molten-highlights.mp4 and .gif
//   node e2e/highlights.mjs cut <folder>    cuts them again from what was filmed
//
// The README shows both from the release called `media`, since the repository holds no pictures:
//   gh release upload media <folder>/molten-highlights.mp4 <folder>/molten-highlights.gif --clobber
//
// It takes about ten minutes and is part of no check. It needs ffmpeg (FFMPEG names one that is not on the PATH) and
// an agent program on the PATH that is signed in (`Claude Code`, or what MOLTEN_FILM_PROGRAM says), which this
// machine is attached to the forge for. MOLTEN_E2E_PORT is the first of the four ports.
//
// What the agent builds is another app each time. The scenes that use it find their way by the words an app like that
// has; where one does not, the run says so, and is started again. Look at the pictures of what came out before it goes anywhere.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { forgeIn, invite, open, root, start, wayToConnect } from "./lib.mjs";

const ffmpeg = process.env.FFMPEG ?? "ffmpeg";
const FPS = 30, PACE = 1.15; // the cut is that much quicker than it was filmed
const WIDE = { width: 1200, height: 750 }, LEFT = { width: 814, height: 750 }, PHONE = { width: 360, height: 750 };
// The picture is 1920 wide: a strip for the caption, and the screens under it at this many pixels for each of theirs.
const SCALE = 1920 / WIDE.width, STRIP = 88, SIZE = { width: 1920, height: STRIP + 1200 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now() / 1000;

/** A forge with people, apps and an agent, and the scenes that are filmed in it. */
export async function film(dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "frames"), { recursive: true });
  const port = Number(process.env.MOLTEN_E2E_PORT ?? 18050);
  const molten = await start(port, { harness: join(root, "runner/harness/index.mjs") });
  // What the browser hands over of a page while it draws has the device's pixels only if the whole browser is told of them.
  const camera = await chromium.launch({ args: ["--force-device-scale-factor=2"] });
  let machine = null;
  const scenes = [];
  const stop = async () => { machine?.kill(); await camera.close(); await molten.stop(); };

  /** A screen that is filmed for as long as it is there: every picture of it, with when it was. */
  async function screen(name, viewport, state, options = {}) {
    const context = await camera.newContext({ viewport, deviceScaleFactor: 2, storageState: state, colorScheme: "light", ...options });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    page.on("dialog", (dialog) => dialog.accept());
    const folder = join(dir, "frames", name);
    mkdirSync(folder, { recursive: true });
    const session = await context.newCDPSession(page);
    session.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
      writeFileSync(join(folder, `${metadata.timestamp.toFixed(3)}.png`), Buffer.from(data, "base64"));
      session.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    });
    page.film = { name, start: () => session.send("Page.startScreencast", { format: "png" }), stop: () => session.send("Page.stopScreencast") };
    page.at = { x: viewport.width * 0.6, y: viewport.height * 0.5 };
    return page;
  }

  /** The pointer, which a browser without a window has none of. It is in the top layer, over the frames and the dialogs. */
  async function point(page, x, y, press = false) {
    await page.evaluate(({ x, y, from, press }) => {
      let dot = document.getElementById("film-pointer");
      if (!dot) {
        dot = document.createElement("div");
        dot.id = "film-pointer";
        dot.popover = "manual";
        dot.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M4 2l15 11.5-6.8 1 3.9 7-3 1.6-3.8-7.1L4 20.5z" fill="#111" stroke="#fff" stroke-width="1.6"/></svg>';
        Object.assign(dot.style, { position: "fixed", inset: "auto", left: "0", top: "0", margin: "0", padding: "0", border: "0", background: "none", pointerEvents: "none", overflow: "visible", transition: "none", transform: `translate(${from.x}px,${from.y}px)` });
        document.documentElement.append(dot);
      }
      dot.hidePopover(); dot.showPopover();
      dot.getBoundingClientRect();
      dot.style.transition = "transform .55s cubic-bezier(.4,0,.2,1)";
      dot.style.transform = `translate(${x - 4}px,${y - 2}px)${press ? " scale(.8)" : ""}`;
    }, { x, y, from: page.at, press });
    page.at = { x, y };
  }
  async function click(page, target) {
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    const [x, y] = [box.x + Math.min(box.width / 2, 120), box.y + box.height / 2];
    await point(page, x, y);
    await sleep(620);
    await page.mouse.click(x, y);
  }
  const hidePointer = (page) => page.evaluate(() => document.getElementById("film-pointer")?.remove());
  const type = (field, text, delay = 38) => field.pressSequentially(text, { delay });

  const stage = (page) => page.frameLocator("main.stage > div > iframe");
  const bar = (page) => page.frameLocator('[data-slot-chat] iframe[title="Chat"]');
  const box = (page) => bar(page).getByLabel("Message the agent").filter({ visible: true });
  /** Write to the agent. Answers with a wait for the end of its run. */
  async function ask(page, text) {
    const runs = bar(page).locator("[data-run]");
    const were = new Set(await runs.evaluateAll((all) => all.map((run) => run.dataset.run)));
    await click(page, box(page));
    await type(box(page), text);
    await sleep(350);
    await click(page, bar(page).getByRole("button", { name: "Send", exact: true }).filter({ visible: true }));
    return async () => {
      for (const end = now() + 400; !(await runs.evaluateAll((all) => all.map((run) => [run.dataset.run, run.dataset.status]))).some(([id, status]) => !were.has(id) && status === "Done");) {
        if (now() > end) throw new Error(`the agent did not finish: ${text}`);
        await sleep(200);
      }
    };
  }

  /**
   * Film one scene on `pages`, side by side if there are two. In it, `squeeze(seconds, what)` has what takes long pass
   * in that many seconds, and the caption then says how long it really took.
   */
  async function scene(name, caption, pages, play) {
    for (const page of pages) await page.film.start();
    await sleep(500);
    const fast = [];
    const from = now();
    await play(async (seconds, what) => { const at = now(); await what(); fast.push({ from: at, to: now(), seconds }); });
    const to = now();
    for (const page of pages) { await page.film.stop(); await hidePointer(page); }
    const kept = { name, caption, from, to, fast, screens: pages.map((page) => ({ name: page.film.name, ...page.viewportSize() })) };
    const was = scenes.findIndex((s) => s.name === name);
    if (was >= 0) scenes[was] = kept; else scenes.push(kept);
    writeFileSync(join(dir, "scenes.json"), JSON.stringify(scenes, null, 2));
    console.log(`ok  filmed ${name}: ${(to - from).toFixed(0)} s`);
  }

  const it = { dir, molten, scenes, stop, screen, scene, ask, click, point, type, stage, bar, box, sleep };

  /** Everything that is there before the first scene. */
  it.setUp = async () => {
    const robin = it.robin = await molten.person({ viewport: WIDE, colorScheme: "light" });
    await robin.goto(molten.stack.ownerLink);
    await robin.getByLabel("Your name").fill("Robin");
    await robin.getByLabel("Your first forge").fill("Maple House");
    await robin.getByRole("button", { name: "Set up" }).click();
    await robin.locator("[data-slot-chat]").waitFor();
    const forge = forgeIn(robin);
    it.home = `${molten.stack.url.gateway}/apps/molten/ui/#/f/${forge}`;
    await open(robin, "manage", "apps");
    for (const app of ["machines", "tasks", "notes", "polls", "chores"]) {
      await robin.locator(`[data-template="${app}"]`).getByRole("button", { name: /^Install/ }).click();
      await robin.locator(`[data-template="${app}"][data-state="installed"]`).waitFor({ timeout: 30_000 });
    }
    const sam = it.sam = await molten.person({ viewport: WIDE, colorScheme: "light" });
    await sam.goto(await invite(robin, "editor"));
    await sam.getByLabel("Your name").fill("Sam");
    await sam.getByRole("button", { name: "Join" }).click();
    await sam.locator("main.home").waitFor();

    // This machine, and the agent program on it, which answers in the chat for everybody
    await robin.goto(`${it.home}/machines`);
    const machines = stage(robin);
    await machines.getByLabel("Attach a machine").fill("Workshop");
    await machines.getByRole("button", { name: "Get its command" }).click();
    const command = machines.getByLabel("Command to run on the machine");
    for (const end = now() + 15; !(await command.inputValue()) && now() < end;) await sleep(100);
    const [, address, code] = (await command.inputValue()).match(/join (\S+) (\S+)/);
    // The app shows as whom the program runs, and nobody's own name belongs in the clip.
    const robins = 'import os from "node:os"; import { syncBuiltinESMExports } from "node:module"; const real = os.userInfo; os.userInfo = (...a) => ({ ...real(...a), username: "robin" }); syncBuiltinESMExports();';
    machine = spawn(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(robins)}`, join(root, "machine/molten-machine.mjs"), "join", address, code, "--name", "workshop"], { env: { ...process.env, MOLTEN_MACHINE_HOME: join(dir, "machine") }, stdio: "ignore" });
    await machines.locator('#hosts li[data-status="Joined"]').getByRole("button", { name: "Admit" }).click();
    await machines.locator('#hosts li[data-status="Live"]').waitFor();
    const programs = await wayToConnect(robin, "program");
    await programs.locator("[data-program]", { hasText: process.env.MOLTEN_FILM_PROGRAM ?? "Claude Code" }).click();
    // The clip names no vendor and no model. An answer says which model gave it, and what a program runs by default is called just that.
    await programs.getByLabel("What to call it").fill("Our agent");
    await programs.getByRole("button", { name: "Connect" }).click();
    const model = robin.locator('[data-connection][data-checked="ok"]');
    await model.waitFor({ timeout: 90_000 });
    await model.getByLabel("Model of Our agent").selectOption("default");
    await robin.locator('[data-connection]:not([data-checked="ok"])').waitFor();
    await model.waitFor({ timeout: 90_000 });
    await model.getByLabel(/^Let this forge use/).check();
    await robin.locator('[data-connection][data-lent="true"], [data-connection][data-lent=""]').waitFor();
    await robin.locator("[data-share-pick]").selectOption({ index: 1 });

    // What a household would have in there
    const inside = async (page, app, make, given) => {
      await page.goto(`${it.home}/${app}`);
      await stage(page).locator("h1").first().waitFor();
      await sleep(900);
      const frame = await (await page.locator("main.stage > div > iframe").elementHandle()).contentFrame();
      return frame.evaluate(make, given);
    };
    const noon = (days) => new Date().setHours(12, 0, 0, 0) + days * 864e5;
    await inside(robin, "tasks", async (all) => {
      for (const [title, due, moves] of all) {
        const id = molten.newId();
        await molten.move("Task", id, "add", due ? { title, due } : { title });
        for (const move of moves) await molten.move("Task", id, move, {});
      }
    }, [["Book the ferry to Norway", noon(2), ["take"]], ["Pack the tent", noon(4), []], ["Check the tyres", null, ["take", "start"]], ["Find a dog sitter", null, ["take", "finish"]]]);
    await inside(robin, "chores", async (all) => { for (const title of all) await molten.move("Chore", molten.newId(), "add", { title }); }, ["Take out the recycling", "Water the plants"]);
    const note = async (all) => { for (const [title, body] of all) await molten.move("Note", molten.newId(), "write", { title, body }); };
    await inside(robin, "notes", note, [["Norway packing list", "- [x] Tent and pegs\n- [x] Camp stove\n- [ ] Head torches\n- [ ] Rain jackets\n\nThe nights are cold in **June**: bring a warm layer for everyone."]]);
    await inside(sam, "notes", note, [["Neighbours' cat", "Dry food twice a day. The key is under the blue pot."], ["Cabin in Norway", "Cabin 14, next to the water. Arrive before 18:00."]]);
    await inside(sam, "polls", async () => {
      const id = molten.newId();
      await molten.move("Poll", id, "ask", { question: "What do we cook in Norway?", options: ["Chilli", "Pasta", "Burgers"] });
      await molten.move("Poll", id, "vote", { choice: 0 });
    });
    await open(robin);
    await robin.locator("[data-first-steps]").getByRole("button").first().click();
    await robin.locator("[data-first-steps]").waitFor({ state: "detached" });
    it.wide = await screen("robin", WIDE, await robin.context().storageState());
    await it.wide.goto(it.home);
    await sleep(2500);
  };

  it.takes = {
    async home() {
      const page = it.wide;
      await scene("home", "A forge: the apps a household or a team shares, on one screen", [page], async () => {
        await sleep(1300);
        await click(page, page.frameLocator('[data-widget^="chores/"] iframe').getByRole("button", { name: /Water the plants/ }));
        await sleep(1000);
        await click(page, page.frameLocator('[data-widget^="polls/"] iframe').getByText("Pasta"));
        await sleep(1300);
      });
    },
    async build() {
      const page = it.wide;
      await page.evaluate(() => scrollTo(0, 0));
      await scene("build", "Ask for an app, and the agent builds it", [page], async (squeeze) => {
        const done = await ask(page, "Build us a trip budget: who paid for what, and who owes whom. It should look good on a phone too.");
        await squeeze(5, done);
        await sleep(2600);
      });
      // Where the app is, by its tile: the one that is none of those that were installed.
      await open(it.robin);
      const names = await it.robin.locator("[data-app]").evaluateAll((all) => all.map((tile) => tile.dataset.app));
      it.app = names.find((name) => !["agent", "machines", "tasks", "notes", "polls", "chores"].includes(name));
      // A trip with something in it already
      await it.robin.goto(`${it.home}/${it.app}`);
      const app = stage(it.robin);
      await app.locator("h1").first().waitFor();
      await sleep(1500);
      const titled = app.getByRole("textbox").filter({ visible: true }).first();
      await it.reveal(titled, app.getByRole("button", { name: /start|create|add|new/i }));
      await titled.fill("Norway");
      const people = app.getByLabel(/who|people/i).first();
      if (await people.count()) await people.fill("Robin, Sam", { timeout: 500 }).catch(() => {});
      await it.tick(app);
      await titled.press("Enter");
      await sleep(1500);
      // Some go on to the trip by themselves, and others list it.
      if (!(await app.getByRole("button", { name: /expense|cost|payment|paid/i }).filter({ visible: true }).count())) await app.getByText("Norway", { exact: true }).filter({ visible: true }).first().click();
      await it.spend(it.robin, "Cabin, two nights", "84.00", "Robin");
      it.trip = it.robin.url();
      // Not every app that an agent builds is right the first time. Both of them have to see it before it is filmed.
      await it.sam.goto(it.trip);
      for (const page of [it.robin, it.sam]) await stage(page).getByText(/Cabin, two nights/).first().waitFor();
    },
    async together() {
      const { left, phone } = await it.pair();
      await scene("together", "Everybody in the forge uses it at once: Robin's laptop, Sam's phone", [left, phone], async () => {
        await sleep(900);
        await it.spend(phone, "Petrol", "52.50", "Sam", true);
        await sleep(2400);
      });
    },
    async change() {
      const { left, phone } = await it.pair();
      await scene("change", "Say what should be different, and it changes for everybody", [left, phone], async (squeeze) => {
        const done = await ask(left, "Right under the total, show a bar for how much each of us paid.");
        await squeeze(5, done);
        await sleep(3000);
      });
    },
    async search() {
      const page = it.wide;
      await page.goto("about:blank");
      await page.goto(it.home);
      await sleep(2000);
      await it.fold(page);
      await page.evaluate(() => scrollTo(0, 0));
      await scene("search", "One search over the records of every app", [page], async () => {
        await sleep(600);
        await page.keyboard.press("Control+k");
        await sleep(450);
        await page.keyboard.type("norway", { delay: 130 });
        await sleep(1500);
        for (let i = 0; i < 8 && !/packing/i.test(await page.locator('[role="option"][aria-selected="true"]').innerText().catch(() => "")); i++) { await page.keyboard.press("ArrowDown"); await sleep(260); }
        await sleep(300);
        await page.keyboard.press("Enter");
        await sleep(2000);
      });
    },
    async machine() {
      const page = it.wide;
      await page.goto(it.home);
      await sleep(1500);
      await it.fold(page);
      await page.evaluate(() => scrollTo(0, 0));
      await scene("machine", "The agent asks before it runs a command on a machine of yours", [page], async (squeeze) => {
        const done = await ask(page, "How much memory is free on Workshop?");
        await squeeze(2.5, done);
        await sleep(900);
        await it.fold(page, true);
        await page.evaluate(() => scrollTo({ top: 0, behavior: "smooth" }));
        await sleep(900);
        const widget = page.frameLocator('[data-widget^="machines/"] iframe');
        await click(page, widget.getByRole("button", { name: "Approve" }));
        await sleep(900);
        await page.evaluate((to) => { location.hash = to; }, `${new URL(it.home).hash}/machines`);
        const job = stage(page).locator("#jobs li").first();
        await job.waitFor();
        await sleep(900);
        await click(page, job.locator("summary"));
        await sleep(2600);
      });
    },
    async theme() {
      const page = it.wide;
      await page.goto(it.trip);
      await sleep(1800);
      await it.fold(page);
      await open(it.robin, "manage", "look");
      const pick = it.robin.locator("main select").first();
      await scene("theme", "One theme restyles every app, light and dark", [page], async () => {
        await sleep(900);
        await pick.selectOption({ label: "Ember" });
        await sleep(1700);
        await page.evaluate((to) => { location.hash = to; }, new URL(it.home).hash);
        await sleep(1500);
        await page.emulateMedia({ colorScheme: "dark" });
        await sleep(2200);
      });
      await page.emulateMedia({ colorScheme: "light" });
      await pick.selectOption({ label: "Graticule" });
    },
  };

  /** Fold the last answer away, so that the screen above it is seen. */
  it.fold = async (page, seen = false) => {
    const away = bar(page).getByRole("button", { name: "Put this answer away" }).filter({ visible: true });
    if (!(await away.count())) return;
    if (seen) await click(page, away); else await away.click();
    await sleep(300);
  };
  /** Tick every box of a form, which are the people it is for. */
  it.tick = async (form) => { for (const one of await form.getByRole("checkbox").all()) await one.check(); };
  /** Some apps have a form on the page, and others behind a button. */
  it.reveal = async (field, buttons, page = null) => {
    await sleep(500);
    if (await field.count()) return;
    const button = buttons.filter({ visible: true }).first();
    if (page) await click(page, button); else await button.click();
    await field.waitFor();
    await sleep(400);
  };
  /** Put an expense into the app that the agent built. */
  it.spend = async (page, what, amount, who, seen = false) => {
    const app = stage(page), form = app.locator("form", { has: app.getByLabel(/amount|how much|cost/i) }).filter({ visible: true }).last();
    await it.reveal(form, app.getByRole("button", { name: /(add|new).*(expense|cost|payment)|^\W*add\W*$/i }), seen ? page : null);
    const put = async (field, text) => { if (!seen) return field.fill(text); await click(page, field); await type(field, text, 60); };
    await put(form.getByRole("textbox").first(), what);
    await put(form.getByLabel(/amount|how much|cost/i).first(), amount);
    const by = form.getByLabel(/paid by|who paid/i).first();
    // Whoever is looking may be called "You" there, and is who is picked already. Nobody waits on film for a name that is not there.
    if (await by.count()) await by.selectOption({ label: who }, { timeout: 500 }).catch(() => {});
    await it.tick(form);
    const add = form.getByRole("button", { name: /add|save/i }).last();
    if (seen) await click(page, add); else await add.click();
    await sleep(700);
  };
  /** Robin's laptop and Sam's phone, both at the trip. */
  it.pair = async () => {
    if (!it.left) {
      it.left = await screen("robin-left", LEFT, await it.robin.context().storageState());
      it.phone = await screen("sam-phone", PHONE, await it.sam.context().storageState(), { colorScheme: "dark" });
      for (const page of [it.left, it.phone]) { await page.goto(it.trip); await sleep(2500); await it.fold(page); }
    }
    return { left: it.left, phone: it.phone };
  };
  return it;
}

// ---- The cut

/** The strip with the caption, as a picture that the screens are laid on. */
async function strips(dir, all) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: SIZE });
  const font = (name) => `data:font/woff2;base64,${readFileSync(join(root, `shell/fonts/${name}.woff2`)).toString("base64")}`;
  const drop = '<svg viewBox="140 80 232 320"><path d="M256 92c58 74 104 124 104 190a104 104 0 0 1-208 0c0-66 46-116 104-190z" fill="#ff7a45"/></svg>';
  const style = `<style>@font-face{font-family:G;src:url(${font("space-grotesk-latin-700")})}@font-face{font-family:P;src:url(${font("ibm-plex-sans-latin-500")})}@font-face{font-family:M;src:url(${font("ibm-plex-mono-latin-500")})}
    body{margin:0;background:#12171b;color:#f0f4f8;font:500 40px P}header{height:${STRIP}px;display:flex;align-items:center;gap:20px;padding:0 36px}header svg{height:44px}small{margin-left:auto;font-size:28px;color:#9aa7b4}
    main{height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:36px}main svg{height:200px}h1{font:700 120px G;margin:0}main p{margin:0;font-size:44px;color:#b5bfc9}code{font:500 36px M;color:#f0f4f8}</style>`;
  for (const { name, caption, note } of all) {
    await page.setContent(`${style}<header>${drop}<span>${caption}</span>${note ? `<small>${note}</small>` : ""}</header>`);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(dir, `strip-${name}.png`) });
  }
  await page.setContent(`${style}<main>${drop}<h1>Molten</h1><p>Software you change while you use it. One binary, on your own server.</p><code>github.com/JacobHayes/molten</code></main>`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(dir, "strip-end.png") });
  await browser.close();
}

const run = (args) => {
  const said = spawnSync(ffmpeg, ["-v", "error", "-y", ...args], { encoding: "utf8" });
  if (said.status !== 0) throw new Error(`ffmpeg: ${said.error?.message ?? said.stderr}`);
};
const long = (seconds) => (seconds < 60 ? `${Math.round(seconds)} s` : `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`);

const COLOURS = ["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"];

/** Cut what was filmed. `gif` names the scenes that the short one has. */
export async function cut(dir, gif = ["build", "together", "change"]) {
  const scenes = JSON.parse(readFileSync(join(dir, "scenes.json"), "utf8"));
  await strips(dir, scenes.map((s) => ({ ...s, note: s.fast.length ? `${long(s.fast.reduce((sum, f) => sum + f.to - f.from, 0))}, sped up` : "" })));
  const parts = [];
  for (const s of scenes) {
    // When in the filming each picture of the cut is.
    const times = [];
    for (let at = s.from; at < s.to;) {
      times.push(at);
      const f = s.fast.find((f) => at >= f.from && at < f.to);
      at += (PACE * (f ? Math.max(1, (f.to - f.from) / f.seconds) : 1)) / FPS;
    }
    const inputs = s.screens.flatMap((screen, i) => {
      const folder = join(dir, "frames", screen.name);
      const shots = readdirSync(folder).map((file) => ({ file, at: Number(file.slice(0, -4)) })).sort((a, b) => a.at - b.at);
      let n = 0;
      const lines = times.map((at) => { while (n + 1 < shots.length && shots[n + 1].at <= at) n++; return `file '${join(folder, shots[n].file)}'\nduration ${1 / FPS}`; });
      const list = join(dir, `list-${s.name}-${i}.txt`);
      writeFileSync(list, `ffconcat version 1.0\n${lines.join("\n")}\n`);
      return ["-f", "concat", "-safe", "0", "-i", list];
    });
    let x = 0, over = "[0:v]";
    const chain = s.screens.map((screen, i) => {
      const [w, h] = [Math.round(screen.width * SCALE), Math.round(screen.height * SCALE)];
      const line = `[${i + 1}:v]scale=${w}:${h}:flags=lanczos,setsar=1[s${i}];${over}[s${i}]overlay=${i ? 1920 - w : x}:${STRIP}[o${i}]`;
      over = `[o${i}]`;
      return line;
    });
    const out = join(dir, `part-${s.name}.mp4`);
    run(["-loop", "1", "-framerate", String(FPS), "-i", join(dir, `strip-${s.name}.png`), ...inputs, "-filter_complex", `${chain.join(";")};${over}fps=${FPS},scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]`, "-map", "[v]", "-frames:v", String(times.length), ...COLOURS, "-c:v", "libx264", "-preset", "fast", "-crf", "12", "-threads", "4", out]);
    parts.push({ name: s.name, out });
  }
  const end = join(dir, "part-end.mp4");
  run(["-loop", "1", "-framerate", String(FPS), "-i", join(dir, "strip-end.png"), "-t", "2.8", "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", ...COLOURS, "-c:v", "libx264", "-crf", "12", "-threads", "4", end]);
  const joined = (name, some) => { const list = join(dir, `${name}.txt`); writeFileSync(list, some.map((p) => `file '${p}'\n`).join("")); return ["-f", "concat", "-safe", "0", "-i", list]; };
  run([...joined("all", [...parts.map((p) => p.out), end]), ...COLOURS, "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-threads", "4", join(dir, "molten-highlights.mp4")]);
  const short = gif.map((name) => parts.find((p) => p.name === name)?.out).filter(Boolean);
  run([...joined("short", short), "-filter_complex", "setpts=PTS/1.45,fps=15,tpad=stop_mode=clone:stop_duration=1.2,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle", join(dir, "molten-highlights.gif")]);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const again = process.argv[2] === "cut", dir = resolve(process.argv[again ? 3 : 2] ?? "molten-highlights");
  if (!again) {
    const it = await film(dir);
    try {
      await it.setUp();
      for (const take of Object.values(it.takes)) await take();
    } catch (error) {
      // What the app that was built looks like says which of its words the scene did not find.
      await it.robin?.screenshot({ path: join(dir, "failure.png") }).catch(() => {});
      throw error;
    } finally {
      await it.stop();
    }
  }
  await cut(dir);
  console.log(`cut into ${dir}`);
}
