// Films the highlights clip of the README: a real forge, with a real agent that builds and changes an app.
//
//   QUICKSILVER_FILM_PROGRAM="<agent program>" mise run film    films into .quicksilver/film
//   node e2e/highlights.mjs <folder>        films every scene and cuts them into <folder>/quicksilver-highlights.gif
//   node e2e/highlights.mjs cut <folder>    cuts them again from what was filmed
//
// The README shows it from the release called `media`, since the repository holds no pictures:
//   gh release upload media <folder>/quicksilver-highlights.gif --clobber
//
// It takes about ten minutes and is part of no check. It needs ffmpeg (FFMPEG names one that is not on the PATH) and an
// agent program on the PATH that is signed in, which this machine is attached to the forge for.
// QUICKSILVER_FILM_PROGRAM says which, by its name under Settings, "Agent program on a machine". QUICKSILVER_E2E_PORT
// is the first of the four ports.
//
// What the agent builds is another app each time. The scenes that use it find their way by the words an app like that
// has; where one does not, the run says so, and is started again. Look at what came out before it goes anywhere.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { forgeIn, invite, open, root, start, wayToConnect } from "./lib.mjs";

const ffmpeg = process.env.FFMPEG ?? "ffmpeg";
const FPS = 15, PACE = 1.67; // the cut is that much quicker than it was filmed
const WIDE = { width: 1200, height: 750 }, LEFT = { width: 814, height: 750 }, PHONE = { width: 360, height: 750 };
// The picture is 1920 wide: a strip for the caption, and the screens under it at this many pixels for each of theirs.
const SCALE = 1920 / WIDE.width, STRIP = 88, SIZE = { width: 1920, height: STRIP + 1200 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now() / 1000;

/** A forge with people, apps and an agent, and the scenes that are filmed in it. */
async function film(dir) {
  const program = process.env.QUICKSILVER_FILM_PROGRAM;
  if (!program) throw new Error("QUICKSILVER_FILM_PROGRAM has to name the agent program that builds the app, as Settings does");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "frames"), { recursive: true });
  const port = Number(process.env.QUICKSILVER_E2E_PORT ?? 18050);
  const quicksilver = await start(port, { harness: join(root, "runner/harness/index.mjs") });
  // What the browser hands over of a page while it draws has the device's pixels only if the whole browser is told of them.
  const camera = await chromium.launch({ args: ["--force-device-scale-factor=2"] });
  let machine = null;
  const scenes = [];
  const stop = async () => { machine?.kill(); await camera.close(); await quicksilver.stop(); };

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
  async function point(page, x, y) {
    await page.evaluate(({ x, y, from }) => {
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
      dot.style.transform = `translate(${x - 4}px,${y - 2}px)`;
    }, { x, y, from: page.at });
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
    scenes.push({ name, caption, from, to, fast, screens: pages.map((page) => ({ name: page.film.name, ...page.viewportSize() })) });
    writeFileSync(join(dir, "scenes.json"), JSON.stringify(scenes, null, 2));
    console.log(`ok  filmed ${name}: ${(to - from).toFixed(0)} s`);
  }

  const it = { stop };

  /** Everything that is there before the first scene. */
  it.setUp = async () => {
    const robin = it.robin = await quicksilver.person({ viewport: WIDE, colorScheme: "light" });
    await robin.goto(quicksilver.stack.ownerLink);
    await robin.getByLabel("Your name").fill("Robin");
    await robin.getByLabel("Your first forge").fill("Maple House");
    await robin.getByRole("button", { name: "Set up" }).click();
    await robin.locator("[data-slot-chat]").waitFor();
    const forge = forgeIn(robin);
    it.home = `${quicksilver.stack.url.gateway}/apps/quicksilver/ui/#/f/${forge}`;
    await open(robin, "manage", "apps");
    for (const app of ["machines", "tasks", "notes", "polls", "chores"]) {
      await robin.locator(`[data-template="${app}"]`).getByRole("button", { name: /^Install/ }).click();
      await robin.locator(`[data-template="${app}"][data-state="installed"]`).waitFor({ timeout: 30_000 });
    }
    const sam = it.sam = await quicksilver.person({ viewport: WIDE, colorScheme: "light" });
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
    machine = spawn(process.execPath, [join(root, "machine/quicksilver-machine.mjs"), "join", address, code, "--name", "workshop"], { env: { ...process.env, QUICKSILVER_MACHINE_HOME: join(dir, "machine") }, stdio: "ignore" });
    await machines.locator('#hosts li[data-status="Joined"]').getByRole("button", { name: "Admit" }).click();
    await machines.locator('#hosts li[data-status="Live"]').waitFor();
    const programs = await wayToConnect(robin, "program");
    await programs.locator("[data-program]", { hasText: program }).click();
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
        const id = quicksilver.newId();
        await quicksilver.move("Task", id, "add", due ? { title, due } : { title });
        for (const move of moves) await quicksilver.move("Task", id, move, {});
      }
    }, [["Book the ferry to Norway", noon(2), ["take"]], ["Pack the tent", noon(4), []], ["Check the tyres", null, ["take", "start"]], ["Find a dog sitter", null, ["take", "finish"]]]);
    await inside(robin, "chores", async (all) => { for (const title of all) await quicksilver.move("Chore", quicksilver.newId(), "add", { title }); }, ["Take out the recycling"]);
    const note = async (all) => { for (const [title, body] of all) await quicksilver.move("Note", quicksilver.newId(), "write", { title, body }); };
    await inside(robin, "notes", note, [["Norway packing list", "- [x] Tent and pegs\n- [x] Camp stove\n- [ ] Head torches\n- [ ] Rain jackets\n\nThe nights are cold in **June**: bring a warm layer for everyone."]]);
    await inside(sam, "notes", note, [["Neighbours' cat", "Dry food twice a day. The key is under the blue pot."], ["Cabin in Norway", "Cabin 14, next to the water. Arrive before 18:00."]]);
    const poll = await inside(sam, "polls", async () => {
      const id = quicksilver.newId();
      await quicksilver.move("Poll", id, "ask", { question: "What do we cook in Norway?", options: ["Chilli", "Pasta", "Burgers"] });
      await quicksilver.move("Poll", id, "vote", { choice: 0 });
      return id;
    });
    await inside(robin, "polls", (id) => quicksilver.move("Poll", id, "vote", { choice: 1 }).then(() => {}), poll);
    await open(robin);
    await robin.locator("[data-first-steps]").getByRole("button").first().click();
    await robin.locator("[data-first-steps]").waitFor({ state: "detached" });
    it.wide = await screen("robin", WIDE, await robin.context().storageState());
    await it.wide.goto(it.home);
    await sleep(2500);
  };

  it.takes = {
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
  };

  /** Fold the last answer away, so that the screen above it is seen. */
  it.fold = async (page) => {
    const away = bar(page).getByRole("button", { name: "New chat" }).filter({ visible: true });
    if (!(await away.count())) return;
    await away.click();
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
  const font = readFileSync(join(root, "shell/fonts/ibm-plex-sans-latin-500.woff2")).toString("base64");
  const drop = '<svg viewBox="140 80 232 320"><path d="M256 92c58 74 104 124 104 190a104 104 0 0 1-208 0c0-66 46-116 104-190z" fill="#ff7a45"/></svg>';
  const style = `<style>@font-face{font-family:P;src:url(data:font/woff2;base64,${font})}
    body{margin:0;background:#12171b;color:#f0f4f8;font:500 40px P}header{height:${STRIP}px;display:flex;align-items:center;gap:20px;padding:0 36px}header svg{height:44px}small{margin-left:auto;font-size:28px;color:#9aa7b4}</style>`;
  for (const { name, caption, note } of all) {
    await page.setContent(`${style}<header>${drop}<span>${caption}</span>${note ? `<small>${note}</small>` : ""}</header>`);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(dir, `strip-${name}.png`) });
  }
  await browser.close();
}

const long = (seconds) => (seconds < 60 ? `${Math.round(seconds)} s` : `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`);

/** Cut what was filmed into the clip. */
async function cut(dir) {
  const scenes = JSON.parse(readFileSync(join(dir, "scenes.json"), "utf8"));
  await strips(dir, scenes.map((s) => ({ ...s, note: s.fast.length ? `${long(s.fast.reduce((sum, f) => sum + f.to - f.from, 0))}, sped up` : "" })));
  const inputs = [], graph = [];
  const input = (...args) => { inputs.push(...args); return inputs.filter((arg) => arg === "-i").length - 1; };
  scenes.forEach((s, n) => {
    // When in the filming each picture of the cut is.
    const times = [];
    for (let at = s.from; at < s.to;) {
      times.push(at);
      const f = s.fast.find((f) => at >= f.from && at < f.to);
      at += (PACE * (f ? Math.max(1, (f.to - f.from) / f.seconds) : 1)) / FPS;
    }
    let under = `[${input("-loop", "1", "-framerate", String(FPS), "-i", join(dir, `strip-${s.name}.png`))}:v]`;
    s.screens.forEach((screen, i) => {
      const folder = join(dir, "frames", screen.name);
      const shots = readdirSync(folder).map((file) => ({ file, at: Number(file.slice(0, -4)) })).sort((a, b) => a.at - b.at);
      let shot = 0;
      const lines = times.map((at) => { while (shot + 1 < shots.length && shots[shot + 1].at <= at) shot++; return `file '${join(folder, shots[shot].file)}'\nduration ${1 / FPS}`; });
      const list = join(dir, `list-${s.name}-${i}.txt`);
      writeFileSync(list, `ffconcat version 1.0\n${lines.join("\n")}\n`);
      const [w, h] = [Math.round(screen.width * SCALE), Math.round(screen.height * SCALE)];
      const at = input("-f", "concat", "-safe", "0", "-i", list);
      graph.push(`[${at}:v]scale=${w}:${h}:flags=lanczos,setsar=1[s${at}]`, `${under}[s${at}]overlay=${i ? SIZE.width - w : 0}:${STRIP}[o${at}]`);
      under = `[o${at}]`;
    });
    graph.push(`${under}fps=${FPS},trim=end_frame=${times.length},scale=960:-1:flags=lanczos,format=rgb24[c${n}]`);
  });
  graph.push(`${scenes.map((_, n) => `[c${n}]`).join("")}concat=n=${scenes.length},tpad=stop_mode=clone:stop_duration=1.2,split[a][b]`,
    "[a]palettegen=max_colors=256:stats_mode=full[p]", "[b][p]paletteuse=dither=none:diff_mode=rectangle");
  const said = spawnSync(ffmpeg, ["-v", "error", "-y", ...inputs, "-filter_complex", graph.join(";"), join(dir, "quicksilver-highlights.gif")], { encoding: "utf8" });
  if (said.status !== 0) throw new Error(`ffmpeg: ${said.error?.message ?? said.stderr}`);
}

const again = process.argv[2] === "cut", dir = resolve(process.argv[again ? 3 : 2] ?? "quicksilver-highlights");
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
