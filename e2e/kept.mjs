// What a browser keeps of Quicksilver, what it says without a network, how the app is offered, and what a page of an
// app may do as any page of the web does. The app itself is checked on real devices by `e2e/client.mjs`.
//
//   Quicksilver opens from what the browser kept, has the newer one by itself, and asks somebody who is in the middle of
//   something. A server that does not answer is said by name, and opens by itself once it does.
//   A page that knows nothing of Quicksilver saves files and follows links, in a browser and where there are no tabs.
//   A phone is offered the app if the server names one, and a signed-in browser signs the app in.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { open as unseal, publicOf } from "../system/sealing.mjs";
import { cases } from "./cases.mjs";
import { file, forgeIn, menu, open, start } from "./lib.mjs";

process.env.QUICKSILVER_APPLE_APPS = "ABCDE12345.dev.example.quicksilver";
process.env.QUICKSILVER_ANDROID_APPS = `dev.example.quicksilver=${Array(32).fill("AB").join(":")}`;
process.env.QUICKSILVER_APP_URL = "https://example.com/get";
const its = await start(Number(process.env.QUICKSILVER_E2E_PORT ?? 18050));
const home = `${its.stack.url.gateway}/apps/quicksilver/ui/`;
const read = async (stream) => { const parts = []; for await (const part of stream) parts.push(part); return Buffer.concat(parts).toString(); };

const { base, part, then, run } = cases();

try {
  // What later cases have from earlier ones.
  let ada, forge, context, index, next, at, iphone, phone, key, fresh, stranger;

  /** The server has another page from now on, which says so to whoever looks. */
  const update = (to) => {
    const page = readFileSync(index, "utf8").replace(/data-build="\w+"/, `data-build="${to}"`);
    writeFileSync(index, page);
    writeFileSync(`${index}.gz`, gzipSync(page));
  };
  const build = (page) => page.evaluate(() => document.documentElement.dataset.build);
  const builds = (page, is) => page.waitForFunction((want) => document.documentElement.dataset.build === want, is);
  base("a page that is opened has the server's newest shell by itself", async () => {
    ada = await its.person();
    await ada.goto(its.stack.ownerLink);
    await ada.getByLabel("Your name").fill("Ada");
    await ada.getByLabel("Your first forge").fill("Hayes house");
    await ada.getByRole("button", { name: "Set up" }).click();
    await ada.locator("[data-slot-chat]").waitFor();
    forge = forgeIn(ada);
    context = ada.context();

    // ---- A newer shell
    index = join(its.data, "shell", "index.html");

    update("aaaa");
    next = await context.newPage();
    await next.goto(home);
    await builds(next, "aaaa");
    await next.locator("[data-slot-chat]").waitFor();
    assert.equal(await next.locator("[data-old]").count(), 0, "nobody is told of what they have already");
  });

  part("somebody who is using it is told, and has the newer one when they say so", async () => {
    await next.mouse.click(5, 5);
    update("bbbb");
    await next.evaluate(() => { window.quicksilverEarly?.look(); });
    await next.locator("[data-old]").waitFor();
    assert.equal(await build(next), "aaaa", "a page that somebody uses is not taken from them");
    await next.locator("[data-old]").getByRole("button").click();
    await builds(next, "bbbb");
  });

  // ---- No server
  part("without the server Quicksilver opens and says which server cannot be reached, and goes on by itself when it is back", async () => {
    let page;
    await its.restart(async () => {
      page = await context.newPage();
      await page.goto(home);
      await page.locator("[data-unreached]", { hasText: new URL(home).host }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Try now" }).count(), 1);
    });
    await page.locator("[data-slot-chat]").waitFor({ timeout: 40_000 });
  });

  // ---- Sign-out
  part("after a sign-out the shell is the server's, and not the one that was kept", async () => {
    update("cccc");
    const other = await its.browser.newContext({ storageState: await context.storageState() });
    const leaver = await other.newPage();
    leaver.on("dialog", (dialog) => dialog.accept());
    await leaver.goto(home);
    await leaver.locator("[data-slot-chat]").waitFor();
    update("dddd");
    // The shell signs out from the menu behind the person's name.
    await (await menu(leaver)).getByRole("button", { name: "Sign out" }).click();
    await leaver.locator("[data-nowhere]").waitFor();
    assert.equal(await build(leaver), "dddd", "what runs after a sign-out is what the server has now");
    await other.close();
  });

  // ---- A page of an app that knows nothing of Quicksilver
  const saves = async (where, frame, name) => {
    const [download] = await Promise.all([where.waitForEvent("download"), frame.getByRole("link", { name, exact: true }).or(frame.getByRole("button", { name, exact: true })).click()]);
    return { name: download.suggestedFilename(), text: await read(await download.createReadStream()) };
  };
  part("an app's page saves files and opens links as a page of the web does, with nothing done for it", async () => {
    const app = await its.deploy({ forge, name: "plain", source: file("apps/chores/chores.blood"), main: file("e2e/fixtures/plain.html") });
    const opens = async (where, frame, name) => {
      const [beside] = await Promise.all([where.context().waitForEvent("page"), frame.getByRole("link", { name, exact: true }).or(frame.getByRole("button", { name, exact: true })).click()]);
      await beside.waitForURL(/healthz/);
      await beside.close();
    };
    at = `${home}#/f/${forge}/${app}`;
    const one = await context.newPage();
    await one.goto(at);
    const plain = one.frameLocator('iframe[src], iframe').first();
    await plain.getByRole("button", { name: "Made and pressed" }).waitFor();
    assert.deepEqual(await saves(one, plain, "Made and pressed"), { name: "quicksilver-made.csv", text: "a,b\n1,2\n" });
    assert.deepEqual(await saves(one, plain, "Sent an event"), { name: "sent.txt", text: "sent" });
    assert.deepEqual(await saves(one, plain, "A data address"), { name: "data.txt", text: "caf\u00e9 & 100%" });
    for (const name of ["A plain link", "A link beside", "Opened"]) await opens(one, plain, name);
    await plain.getByRole("link", { name: "Further down" }).click();
    assert.equal(await plain.locator("#still").textContent(), "still here", "the page was not taken away by any of it");
  });

  then("where there are no tabs, what would be shown in one is saved, and links are handed to the app", async () => {
    const inApp = await its.browser.newContext({ storageState: await context.storageState(), acceptDownloads: true });
    await inApp.addInitScript(() => { if (window === top) window.quicksilverApp = { placed() {}, forges() {}, servers() {}, open(url) { window.went = url; } }; });
    const two = await inApp.newPage();
    await two.goto(at);
    const without = two.frameLocator("iframe").first();
    await without.getByRole("button", { name: "Shown in a window" }).waitFor();
    assert.deepEqual(await saves(two, without, "Shown in a window"), { name: "file.pdf", text: "a paper" });
    assert.deepEqual(await saves(two, without, "Shown in an empty window"), { name: "file.pdf", text: "a paper" });
    for (const name of ["A plain link", "A link beside", "Opened"]) {
      await two.evaluate(() => { window.went = null; });
      await without.getByRole("link", { name, exact: true }).or(without.getByRole("button", { name, exact: true })).click();
      await two.waitForFunction(() => window.went?.endsWith("/healthz"));
    }
    await inApp.close();
  });

  // ---- The app
  part("a phone is offered the app that the server names, and a signed-in browser signs the app in with what only the app can read", async () => {
    const { origin } = new URL(home);
    const said = await (await fetch(`${origin}/.well-known/quicksilver`)).json();
    assert.deepEqual(said.apps, { apple: true, android: true, get: "https://example.com/get" });
    const apple = await fetch(`${origin}/.well-known/apple-app-site-association`);
    assert.match(apple.headers.get("content-type"), /^application\/json/);
    assert.deepEqual((await apple.json()).applinks.details[0].appIDs, [process.env.QUICKSILVER_APPLE_APPS]);
    assert.equal((await (await fetch(`${origin}/.well-known/assetlinks.json`)).json())[0].target.package_name, "dev.example.quicksilver");

    iphone = { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1", viewport: { width: 390, height: 844 } };
    phone = await its.person({ ...iphone, storageState: await context.storageState() });
    await phone.goto(home);
    const offer = phone.getByRole("complementary", { name: "The Quicksilver app" });
    await offer.getByRole("button", { name: "Open in the app" }).click();
    await offer.getByRole("link", { name: "Get it" }).waitFor();
    await offer.getByRole("button", { name: "Not now" }).click();
    await phone.reload();
    await phone.locator("[data-slot-chat]").waitFor();
    assert.equal(await offer.count(), 0, "who said not now is not asked again");

    // What the app does, with a key as it makes one.
    const seed = randomBytes(32);
    key = publicOf(seed);
    await phone.goto(`${home}index.html#app=${key}`);
    await phone.getByRole("button", { name: "Sign it in" }).click();
    const back = new URL(await phone.getByRole("link", { name: "Open the app" }).getAttribute("href"));
    assert.equal(back.searchParams.get("k"), key.slice(0, 16));
    const link = unseal(seed, back.searchParams.get("s"), "quicksilver app sign-in");
    // A phone's browser asks first which of the two a link that works once is for.
    fresh = await its.person(iphone);
    await fresh.goto(`${home}#device=${link}`);
    await fresh.getByRole("button", { name: "Sign this browser in" }).click();
    await fresh.locator("[data-slot-chat]").waitFor();
  });

  then("a browser that is not signed in has nothing to give the app", async () => {
    stranger = await its.person(iphone);
    await stranger.goto(`${home}index.html#app=${key}`);
    await stranger.getByText("not signed in either").waitFor();
    assert.equal(await stranger.getByRole("button", { name: "Sign it in" }).count(), 0);
  });

  await run();

  for (const one of [ada, phone, fresh, stranger].filter(Boolean)) assert.deepEqual(one.failures, []);
  console.log("\nAll of it works.");
} catch (error) {
  console.error(`what was on the screens: ${await its.record(process.env.QUICKSILVER_E2E_SHOTS ?? its.data, error)}`);
  throw error;
} finally {
  await its.stop();
}
