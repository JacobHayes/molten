// How Quicksilver opens, counted and not timed: how many requests there are before the home screen can be used, and how
// many of them had to wait for one another. On a slow connection each step of that chain is a round trip, which
// everybody feels there and nobody notices on this machine.
//
//   Somebody in a forge opens Quicksilver in a browser that remembers it but has none of its files, once more in one that
//   has them, and in one that is signed in and remembers nothing. Then with the shell's script held back, where the
//   frame of the screen has to be there all the same.
//   And what of it is text comes packed: the page, the shell's script and its stylesheet.
//
// QUICKSILVER_BOOT_SAY=1 prints each request there was before home could be used, with its place in the chain.
import assert from "node:assert/strict";
import { cases } from "./cases.mjs";
import { open, start } from "./lib.mjs";

const { stack, stop, browser, person } = await start(Number(process.env.QUICKSILVER_E2E_PORT ?? 18050));
const home = `${stack.url.gateway}/apps/quicksilver/ui/`;
/** The requests that are there whatever a forge has: the page, its script, styles and fonts, who this is, Quicksilver's own records. */
const ALWAYS = 20;

/** When every one of a forge's apps can be opened, said by the page itself. */
const watched = (apps) => {
  if (window !== top) return;
  const look = () => {
    if (document.querySelectorAll("[data-app] a.button").length >= apps) window.usable = Date.now();
    else requestAnimationFrame(look);
  };
  look();
};

const { base, part, run } = cases();

try {
  // What later cases have from earlier ones.
  let known;

  base("home is there after a short chain of requests, its text comes packed, and a second visit fetches no file again", async () => {
    const ada = await person();
    await ada.goto(stack.ownerLink);
    await ada.getByLabel("Your name").fill("Ada");
    await ada.getByLabel("Your first forge").fill("Hayes house");
    await ada.getByRole("button", { name: "Set up" }).click();
    await ada.locator("[data-slot-chat]").waitFor();
    for (const template of ["chores", "notes"]) {
      await open(ada, "manage", "apps");
      await ada.locator(`[data-template="${template}"]`).getByRole("button", { name: /^Install/ }).click();
      await ada.locator(`[data-template="${template}"][data-state="installed"]`).waitFor({ timeout: 30_000 });
    }
    await open(ada);
    await ada.locator('[data-widget^="notes/"] iframe').waitFor();
    const apps = await ada.locator("[data-app] a.button").count();
    const remembered = await ada.context().storageState();
    await ada.context().close();

    /** Open Quicksilver in this browser, far away from it. Answers with what it took until home could be used. */
    async function opened(context) {
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      const asked = new Map(); // id -> { path, from, to, cached }
      const sockets = [];
      let skew = 0; // from the clock that ends are told in to the one that starts are
      await cdp.send("Network.enable");
      // Long enough that whatever begins within one answer's time of another did not wait for it.
      await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 250, downloadThroughput: -1, uploadThroughput: -1 });
      cdp.on("Network.requestWillBeSent", (e) => { skew = e.wallTime - e.timestamp; asked.set(e.requestId, { path: new URL(e.request.url).pathname, from: e.wallTime * 1000, to: Infinity, cached: false, packed: false }); });
      cdp.on("Network.requestServedFromCache", (e) => { if (asked.has(e.requestId)) asked.get(e.requestId).cached = true; });
      cdp.on("Network.responseReceived", (e) => {
        const r = asked.get(e.requestId);
        if (!r) return;
        if (e.response.fromDiskCache) r.cached = true;
        r.packed = Object.entries(e.response.headers).some(([name, value]) => name.toLowerCase() === "content-encoding" && value === "gzip");
      });
      cdp.on("Network.loadingFinished", (e) => { if (asked.has(e.requestId)) asked.get(e.requestId).to = (e.timestamp + skew) * 1000; });
      cdp.on("Network.webSocketWillSendHandshakeRequest", (e) => sockets.push(e.wallTime * 1000));
      await page.goto(home);
      await page.waitForFunction(() => window.usable);
      const usable = await page.evaluate(() => window.usable);
      await page.frameLocator("[data-slot-chat] iframe").getByRole("status").filter({ visible: true }).waitFor();
      const sent = [...asked.values()].filter((r) => !r.cached).sort((a, b) => a.from - b.from);
      const before = sent.filter((r) => r.to <= usable);
      // How long the chain is that ends in each request: one more than the longest that had ended when it began.
      for (const r of before) r.depth = 1 + Math.max(0, ...before.filter((o) => o.to <= r.from).map((o) => o.depth));
      await page.close();
      if (process.env.QUICKSILVER_BOOT_SAY) for (const r of before) console.log(`${r.depth} ${Math.round(r.from - before[0].from)}-${Math.round(r.to - before[0].from)} ${r.path}`);
      return { requests: before.length, chain: Math.max(...before.map((r) => r.depth)), early: sockets.filter((at) => at < usable).length, paths: sent.map((r) => r.path), sent };
    }
    const within = (what, took, chain) => {
      assert.ok(took.chain <= chain, `${what}: ${took.chain} requests waited for one another before home could be used, and it should take ${chain}`);
      // Of each app its token, what it shows and, for one that is there before the last, the page of it.
      assert.ok(took.requests <= ALWAYS + 3 * apps, `${what}: ${took.requests} requests before home could be used`);
      assert.equal(took.early, 0, `${what}: a socket was opened before home could be used`);
      assert.deepEqual(took.paths.filter((path) => /\/(bridge\.js|page\.css)$/.test(path)), [], `${what}: a page in a frame is given the bridge and its styles, and fetches neither`);
    };
    const fresh = async (state) => {
      const context = await browser.newContext({ storageState: state });
      await context.addInitScript(watched, apps);
      return context;
    };

    known = await fresh(remembered);
    // The page, then the session and each app's token, then the forge and each app's pages. One more, here and below,
    // is for a browser having six connections at most to an address without TLS, so that some of those take turns.
    const first = await opened(known);
    within("a browser that remembers the forge", first, 4);
    for (const [what, is] of [["the page", /\/ui\/$/], ["the shell's script", /\/assets\/shell-[^/]*\.js$/], ["the shell's stylesheet", /\/assets\/shell-[^/]*\.css$/]]) {
      const found = first.sent.filter((r) => is.test(r.path));
      assert.ok(found.length > 0 && found.every((r) => r.packed), `${what} comes packed`);
    }
    const again = await opened(known);
    // The page is there already, so nothing waits for it.
    within("the same browser once more", again, 3);
    assert.deepEqual(again.paths.filter((path) => path.includes("/ui/assets/")), [], "what was fetched once is kept for good");
    const page = await fetch(home);
    const asBefore = await fetch(home, { headers: { "If-None-Match": page.headers.get("etag") } });
    assert.equal(asBefore.status, 304, "a page that did not change is not sent again");
    const { origin } = new URL(home);
    const said = await (await fetch(`${origin}/.well-known/quicksilver`)).json();
    assert.equal(said.product, "quicksilver");
    assert.ok(said.server_id, "a server has an id that a client can know it by");
    assert.equal(new URL(said.shell, origin).href, new URL(home).href.replace(/#.*/, ""), "a client is led to the shell");
    const bare = await fresh({ ...remembered, origins: [] });
    // Which forge, and then which apps, has to be heard first.
    within("a browser that is signed in and remembers nothing", await opened(bare), 6);
  });

  part("the frame of the screen is there, with the forge's name, before the shell's script is", async () => {
    const slow = await known.newPage();
    let let_ = () => {};
    const held = new Promise((done) => { let_ = done; });
    await slow.route(/\/ui\/assets\/shell-.*\.js$/, async (route) => { await held; await route.continue(); });
    await slow.goto(home, { waitUntil: "commit" });
    await slow.locator(".bar", { hasText: "Hayes house" }).waitFor();
    assert.equal(await slow.locator(".opening i").count(), 3, "there is a place for each app");
    let_();
    await slow.waitForFunction(() => window.usable);
    assert.equal(await slow.locator(".opening").count(), 0);
  });

  await run();

  console.log("\nAll of it works.");
} finally {
  await stop();
}
