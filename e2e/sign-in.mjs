// Ways to sign in besides a link (docs/signing-in.md): a passkey, in a browser that has an authenticator of its own,
// and Tailscale, through a proxy that says who somebody is as `tailscale serve` does.
//
//   Ada owns the server. She adds a passkey, signs out and comes back with it, then trusts her proxy and adds her
//   Tailscale login. Bo is invited, and is known by his login from then on. Somebody who sends the header without the
//   proxy is nobody. Bo loses every device and Ada lets him back in, and then they own the server together.
//
// QUICKSILVER_E2E_SHOTS=<folder> keeps pictures of the screens it passes.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { join } from "node:path";
import { open as unseal, publicOf } from "../system/sealing.mjs";
import { cases } from "./cases.mjs";
import { forgeIn, invite, menu, noForge, own, start, until, withKeys } from "./lib.mjs";

const port = Number(process.env.QUICKSILVER_E2E_PORT ?? 18050);
const PROXY = "127.0.0.2";
const quicksilver = await start(port);
const { stack, person, stop } = quicksilver;
const shot = (page, name) => process.env.QUICKSILVER_E2E_SHOTS && page.screenshot({ path: join(process.env.QUICKSILVER_E2E_SHOTS, `${name}.png`), fullPage: true });

// Whoever comes through it is who the header `x-test-login` of their browser says, and whatever else they claim is
// taken away. It asks Quicksilver from an address of its own, so Quicksilver can tell it from everybody else on this
// machine.
const proxy = createServer((req, res) => {
  const { "x-test-login": login, ...headers } = req.headers;
  for (const name of Object.keys(headers)) if (name.startsWith("tailscale-")) delete headers[name];
  const known = login ? { "tailscale-user-login": login, "tailscale-user-name": login.split("@")[0] } : {};
  const on = request({ host: "127.0.0.1", port, localAddress: PROXY, method: req.method, path: req.url, headers: { ...headers, ...known, "x-forwarded-for": "100.64.0.9" } }, (answer) => {
    res.writeHead(answer.statusCode, answer.headers);
    answer.pipe(res);
  });
  on.on("error", () => res.destroy());
  res.on("close", () => on.destroy());
  req.pipe(on);
});
proxy.on("upgrade", (req, socket, head) => {
  const on = connect({ host: "127.0.0.1", port, localAddress: PROXY }, () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    on.write(`${lines.join("\r\n")}\r\n\r\n`);
    on.write(head);
    socket.pipe(on).pipe(socket);
  });
  for (const [one, two] of [[on, socket], [socket, on]]) { one.on("error", () => two.destroy()); one.on("close", () => two.destroy()); }
});
await new Promise((done) => proxy.listen(port + 4, "127.0.0.1", done));

const ui = "/apps/quicksilver/ui/";
const straight = `http://localhost:${port}`;
const proxied = `http://localhost:${port + 4}`;
const as = (login) => ({ extraHTTPHeaders: { "x-test-login": login } });

const settings = (page) => page.locator('[data-settings="sign-in"]');
const server = (page) => page.locator('[data-settings="server-sign-in"]');
const way = (page, provider) => settings(page).locator(`[data-provider="${provider}"]`);
const signedIn = (page, how) => settings(page).locator(`[data-signed-in="${how}"]`);
const signOut = async (page) => { await (await menu(page)).getByRole("button", { name: "Sign out" }).click(); };
const home = async (page) => { await page.locator("main.home").waitFor(); };
const toSettings = async (page) => { await (await menu(page)).getByRole("link", { name: "Settings" }).click(); await settings(page).waitFor(); };
const subject = (page) => page.evaluate(() => fetch("/auth/session", { method: "POST" }).then((answer) => answer.json()).then((said) => said.subject));

const { base, part, then, run } = cases();

try {
  // What later cases have from earlier ones.
  let ada, device, adaIs, phone, other, desk, fresh, forger, bo, boIs, later, lost, second, signer, gone;

  // ---- A passkey
  base("the owner adds a passkey, signs out, and is herself again with it", async () => {
    ada = await person();
    device = await withKeys(ada);
    await ada.goto(stack.ownerLink.replace("127.0.0.1", "localhost"));
    await ada.getByLabel("Your name").fill("Ada");
    await ada.getByLabel("Your first forge").fill("Hayes house");
    await ada.getByRole("button", { name: "Set up" }).click();
    await home(ada);
    adaIs = await subject(ada);
    await toSettings(ada);
    await signedIn(ada, "browser").waitFor();
    await shot(ada, "settings-none");
    await settings(ada).getByLabel("What to call this device").fill("Ada's laptop");
    await settings(ada).getByRole("button", { name: "Add a passkey" }).click();
    await way(ada, "passkey").waitFor();
    assert.ok(await way(ada, "passkey").getByRole("button").isDisabled(), "the only way in is not taken away");
    // The same device is asked for no second one.
    await settings(ada).getByRole("button", { name: "Add a passkey" }).click();
    await ada.locator("[data-toast]").waitFor();
    assert.equal(await way(ada, "passkey").count(), 1);
    await signOut(ada);
    await noForge(ada, "new");
    assert.notEqual(await subject(ada), adaIs);
    await shot(ada, "new-here-passkey");
    await ada.locator('[data-sign-in="passkey"]').click();
    await home(ada);
    assert.equal(await subject(ada), adaIs);
    await toSettings(ada);
    await signedIn(ada, "passkey").waitFor();
  });

  part("a new device with that passkey is let in with it, and one without is told so", async () => {
    // A passkey that a phone and a laptop share, as Apple's and Google's do.
    phone = await person({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await withKeys(phone, await device.all());
    await phone.goto(`${straight}${ui}`);
    await noForge(phone, "new");
    await shot(phone, "new-here-phone");
    await phone.locator('[data-sign-in="passkey"]').tap();
    await home(phone);
    assert.equal(await subject(phone), adaIs);
    other = await person();
    await withKeys(other);
    await other.goto(`${straight}${ui}`);
    await other.locator('[data-sign-in="passkey"]').click();
    await other.locator('main[data-nowhere] [role="alert"]').waitFor();
  });

  then("a browser that signs in with a passkey for the app goes on to sign the app in", async () => {
    // The app makes no passkeys, and sends its person to the browser of the device, which has one to sign in with
    // first.
    const asked = publicOf(randomBytes(32));
    const beside = await person();
    await withKeys(beside, await device.all());
    await beside.goto(`${straight}${ui}index.html#app=${asked}`);
    await beside.locator('[data-sign-in="passkey"]').click();
    await beside.getByRole("button", { name: "Sign it in" }).click();
    await beside.locator('a[href^="qs://in"]').waitFor();
  });

  // ---- Tailscale, through a proxy
  then("she trusts the proxy that her own request came through, and adds the login it says is hers", async () => {
    desk = await person(as("Ada@example.test"));
    await withKeys(desk, await device.all());
    await desk.goto(`${proxied}${ui}`);
    await noForge(desk, "new");
    assert.equal(await desk.locator('[data-sign-in="tailscale"], [data-sign-in="unlinked"]').count(), 0, "a proxy that nobody trusts says nothing");
    await desk.locator('[data-sign-in="passkey"]').click();
    await home(desk);
    await toSettings(desk);
    await server(desk).locator(`[data-seen="${PROXY}"]`).getByRole("button").click();
    await server(desk).locator(`[data-proxy="${PROXY}"]`).waitFor();
    await settings(desk).locator('[data-add="tailscale"]').click();
    await way(desk, "tailscale").waitFor();
    await shot(desk, "settings-all");
  });

  then("a new browser of hers is signed in unasked, and once she signed out only when she says so", async () => {
    fresh = await person(as("ada@example.test"));
    await fresh.goto(`${proxied}${ui}`);
    await home(fresh);
    assert.equal(await subject(fresh), adaIs);
    await toSettings(fresh);
    await signedIn(fresh, "tailscale").waitFor();
    await signOut(fresh);
    await noForge(fresh, "new");
    await fresh.reload();
    await noForge(fresh, "new");
    await shot(fresh, "new-here-tailscale");
    await fresh.locator('[data-sign-in="tailscale"]').click();
    await home(fresh);
  });

  then("whoever writes the header themselves is nobody, past the proxy or through it", async () => {
    forger = await person({ extraHTTPHeaders: { "Tailscale-User-Login": "ada@example.test" } });
    for (const at of [straight, proxied]) {
      await forger.goto(`${at}${ui}`);
      await noForge(forger, "new");
      assert.equal(await forger.locator('[data-sign-in="tailscale"]').count(), 0);
      assert.notEqual(await subject(forger), adaIs);
      assert.equal(await forger.evaluate(() => fetch("/auth/tailscale", { method: "POST" }).then((answer) => answer.status)), 401);
    }
  });

  // ---- Somebody invited
  then("somebody who was invited is known by their Tailscale login from then on", async () => {
    bo = await person(as("bo@example.test"));
    // His login takes a while to be kept: he is not home before it is.
    await bo.route("**/auth/tailscale", async (asked) => { await new Promise((done) => setTimeout(done, 1000)); await asked.continue(); });
    await bo.goto(await invite(desk, "participant"));
    await bo.getByLabel("Your name").fill("Bo");
    await bo.getByRole("checkbox").waitFor();
    await shot(bo, "join");
    await bo.getByRole("button", { name: "Join" }).click();
    await home(bo);
    boIs = await subject(bo);
    later = await person(as("bo@example.test"));
    await later.goto(`${proxied}${ui}`);
    await home(later);
    assert.equal(await subject(later), boIs);
    await toSettings(later);
    await signedIn(later, "tailscale").waitFor();
    assert.equal(await server(later).count(), 0, "what the server lets people use is its owner's to say");
    await toSettings(desk);
    assert.equal(await later.evaluate((id) => fetch("/auth/drop", { method: "POST", body: JSON.stringify({ way: id }) }).then((answer) => answer.status), await way(desk, "tailscale").getAttribute("data-way-in")), 404, "nobody takes another's away");
  });

  // ---- Owners
  const people = (page) => page.locator('[data-settings="people"]');
  const one = (page, who) => people(page).locator(`[data-person="${who}"]`);
  then("an owner lets somebody back in who has lost every device, with a link that works once", async () => {
    assert.ok(await one(desk, adaIs).getByRole("button", { name: "Stop being an owner" }).isDisabled(), "a server keeps an owner");
    await one(desk, boIs).getByRole("button", { name: /sign-in link/ }).click();
    await shot(desk, "settings-people");
    const link = await one(desk, boIs).locator("input").inputValue();
    lost = await person();
    await lost.goto(`${straight}${ui}`);
    await noForge(lost, "new");
    await shot(lost, "new-here-lost");
    await lost.goto(link);
    await home(lost);
    assert.equal(await subject(lost), boIs);
    second = await person();
    await second.goto(link);
    await noForge(second, "new");
  });

  then("one owner makes another, either removes the other, and their screens follow at once", async () => {
    assert.equal(await people(later).count(), 0);
    await one(desk, boIs).getByRole("button", { name: /an owner/ }).click();
    await one(desk, boIs).and(desk.locator("[data-owner]")).waitFor();
    await one(later, adaIs).waitFor();
    await server(later).waitFor();
    await later.goto(`${proxied}${ui}#/new`);
    await later.getByLabel("Its name").fill("Bo's boat");
    await later.getByLabel("Your name there").fill("Bo");
    await later.getByRole("button", { name: "Make it" }).click();
    await home(later);
    // Ada is not in that forge. She has it in the list of who is where, and nowhere that she could go to.
    await one(desk, boIs).getByText("Bo's boat").waitFor();
    await desk.keyboard.press("Control+Shift+K");
    await desk.locator("dialog.switcher").waitFor();
    assert.equal(await desk.locator("dialog.switcher [data-forge]").count(), 1);
    await desk.keyboard.press("Escape");
    await toSettings(later);
    await one(later, adaIs).getByRole("button", { name: /Remove .* as an owner/ }).click();
    await people(desk).waitFor({ state: "detached" });
    assert.equal(await server(desk).count(), 0);
    await one(later, adaIs).getByRole("button", { name: /an owner/ }).click();
    await people(desk).waitFor();
    // The same for a screen that is told it may no more before it hears who the owners are, and hears that when she is back.
    const open = [];
    await desk.routeWebSocket(/\/quicksilver_system\/ws\?/, (socket) => {
      const its = { isDeaf: false };
      open.push(its);
      socket.connectToServer().onMessage((said) => { if (!its.isDeaf || JSON.parse(said).set !== "Install") socket.send(said); });
    });
    await desk.reload();
    await people(desk).waitFor();
    await until("who the owners are being followed", () => open.length > 0);
    assert.equal(open.length, 1, "one connection has everything that the page follows of Quicksilver's own");
    for (const its of open) its.isDeaf = true;
    const back = Promise.withResolvers();
    await desk.route("**/tdata/Install?*", async (route) => { await back.promise; await route.continue(); });
    const owner = async (move) => assert.equal((await own(later, `Install('main')/App.${move}`, { who: adaIs })).status, 200);
    // By then she also read the forges anew, and asked what she may because one of them is no longer hers to see.
    const asked = desk.waitForResponse(/\/tdata\/Forge\?/).then(() => desk.waitForResponse(/\/api\/authorize/));
    await owner("remove_owner");
    await own(desk, `Forge('${forgeIn(ada)}')/App.rename`, { name: "Ada" });
    await people(desk).waitFor({ state: "detached" });
    await asked;
    await owner("add_owner");
    back.resolve();
    await people(desk).waitFor();
    await one(later, boIs).getByRole("button", { name: "Stop being an owner" }).click();
    await people(later).waitFor({ state: "detached" });
  });

  then("signing out everywhere ends every browser of one person, by themselves or by an owner, and nobody else's", async () => {
    await one(desk, boIs).getByRole("button", { name: /out everywhere/ }).click();
    for (const page of [bo, later, lost]) await noForge(page, "new");
    for (const page of [bo, later]) {
      await page.locator('[data-sign-in="tailscale"]').click();
      await home(page);
      assert.equal(await subject(page), boIs);
    }
    await toSettings(later);
    await shot(later, "settings-everywhere");
    await later.locator('[data-settings="everywhere"]').getByRole("button").click();
    for (const page of [later, bo]) await noForge(page, "new");
    await one(desk, boIs).waitFor();
    assert.equal(await subject(desk), adaIs);
  });

  then("the owner lets one person sign up, who makes a forge, adds a passkey and comes back with it", async () => {
    // Before there are places, somebody new is offered no forge.
    signer = await person();
    await withKeys(signer);
    await signer.goto(`${straight}${ui}`);
    await noForge(signer, "new");
    assert.equal(await signer.getByRole("button", { name: "Make it" }).count(), 0);
    const places = desk.locator('[data-settings="sign-up"] input');
    await places.fill("1");
    await Promise.all([desk.waitForResponse((answer) => answer.url().endsWith("App.set_places") && answer.ok()), places.blur()]);
    await signer.reload();
    await signer.getByLabel("Your name").fill("Cy");
    await signer.getByLabel("What to call your forge").fill("Cy's place");
    await shot(signer, "sign-up");
    // Who makes no passkey has no forge, and their place stays free.
    const signUp = signer.locator('[data-sign-up="passkey"]');
    await signer.evaluate(() => { const make = navigator.credentials.create; navigator.credentials.create = async () => { navigator.credentials.create = make; throw new DOMException("no", "NotAllowedError"); }; });
    await signUp.click();
    await signer.locator('main[data-nowhere] [role="alert"]').waitFor();
    assert.equal(await signUp.count(), 1);
    assert.equal(await places.inputValue(), "1");
    await signer.getByLabel("Your name").fill("Cy");
    await signUp.click();
    await home(signer);
    await signer.locator("[data-keep-in]").waitFor({ state: "detached" });
    const is = await subject(signer);
    await shot(signer, "signed-up");
    await signOut(signer);
    await noForge(signer, "new");
    await signer.locator('[data-sign-in="passkey"]').click();
    await home(signer);
    assert.equal(await subject(signer), is);
    await desk.waitForFunction(() => document.querySelector('[data-settings="sign-up"] input').value === "0");
    // Another device that has none of her passkeys takes the code that Settings shows.
    await toSettings(signer);
    const device = signer.locator('[data-settings="device"]');
    await device.getByRole("button", { name: "Sign in another device" }).click();
    const second = await person();
    await second.goto(await device.locator(".link input").inputValue());
    await home(second);
    assert.equal(await subject(second), is);
    await second.context().close();
  });

  then("the app, where it makes no passkeys itself, has the browser sign somebody up and then itself, and adds one for who has none", async () => {
    const places = desk.locator('[data-settings="sign-up"] input');
    await places.fill("1");
    await Promise.all([desk.waitForResponse((answer) => answer.url().endsWith("App.set_places") && answer.ok()), places.blur()]);
    const app = await person();
    await app.addInitScript(() => { if (window === top) { window.toApp = {}; window.quicksilverApp = { servers() {}, placed() {}, forges() {}, signIn() { toApp.signIn = true; }, open(url) { toApp.open = url; } }; } });
    await app.goto(`${straight}${ui}`);
    await app.locator('[data-sign-up="browser"]').click();
    assert.ok(await app.evaluate(() => toApp.signIn));
    assert.equal(await app.getByLabel("Your name").count(), 0, "the app itself signs nobody up");
    const seed = randomBytes(32);
    const browser = await person();
    const made = await withKeys(browser);
    await browser.goto(`${straight}${ui}index.html#app=${publicOf(seed)}`);
    await browser.getByLabel("Your name").fill("Di");
    await browser.locator('[data-sign-up="passkey"]').click();
    await browser.getByRole("button", { name: "Sign it in" }).click();
    const back = new URL(await browser.locator('a[href^="qs://in"]').getAttribute("href"));
    await app.goto(`${straight}${ui}#device=${unseal(seed, back.searchParams.get("s"), "quicksilver app sign-in")}`);
    await home(app);
    assert.equal(await subject(app), await subject(browser));
    assert.equal((await made.all()).length, 1);
    await app.context().close();
    await browser.context().close();

    // Somebody who is signed in in the app adds one in the browser.
    const his = await person();
    await his.addInitScript(() => { if (window === top) { window.toApp = {}; window.quicksilverApp = { servers() {}, placed() {}, forges() {}, signIn() {}, open(url) { toApp.open = url; } }; } });
    await one(desk, boIs).getByRole("button", { name: /sign-in link/ }).click();
    await his.goto(await one(desk, boIs).locator("input").inputValue());
    await home(his);
    await toSettings(his);
    await settings(his).locator('[data-add="passkey-browser"]').click();
    await his.waitForFunction(() => toApp.open);
    const beside = await person();
    const kept = await withKeys(beside);
    await beside.goto(await his.evaluate(() => toApp.open));
    await beside.locator('[data-add="passkey"]').click();
    await beside.locator('a[href^="qs://open"]').waitFor();
    assert.equal((await kept.all()).length, 1);
    assert.equal(await subject(beside), boIs);
    await way(his, "passkey").waitFor();
    await his.context().close();
    await beside.context().close();

    // An app that makes passkeys goes on in the browser when the system refuses it before it asked anybody. Once somebody was asked, which
    // takes longer, the browser is offered and not opened.
    const refused = await person();
    await refused.addInitScript(() => {
      if (window === top) {
        window.toApp = {};
        window.quicksilverApp = { passkeys: true, servers() {}, placed() {}, forges() {}, signIn() { toApp.signIn = true; }, open(url) { toApp.open = url; } };
      }
      navigator.credentials.create = navigator.credentials.get = async () => {
        await new Promise((done) => { setTimeout(done, sessionStorage.getItem("asks") ? 1600 : 0); });
        throw new DOMException("no", "NotAllowedError");
      };
    });
    await refused.goto(`${straight}${ui}`);
    await refused.evaluate(() => sessionStorage.setItem("asks", "1"));
    await refused.locator('[data-sign-in="passkey"]').click();
    await refused.locator('[data-way="browser"]').waitFor();
    assert.equal(await refused.evaluate(() => toApp.signIn), undefined);
    await refused.evaluate(() => sessionStorage.removeItem("asks"));
    await refused.locator('[data-sign-in="passkey"]').click();
    await refused.waitForFunction(() => toApp.signIn);
    const shown = one(desk, boIs).locator("input");
    const used = await shown.inputValue();
    await one(desk, boIs).getByRole("button", { name: /sign-in link/ }).click();
    await refused.goto(await until("a new link", async () => { const now = await shown.inputValue(); return now !== used && now; }));
    await home(refused);
    await toSettings(refused);
    await settings(refused).locator('[data-add="passkey"]').click();
    await refused.waitForFunction(() => toApp.open?.endsWith(".passkey"));
    await refused.context().close();
  });

  then("somebody invited who has nothing to come back with is offered a passkey at home, until they have one", async () => {
    const guest = await person();
    await withKeys(guest);
    await guest.goto(await invite(signer, "participant"));
    await guest.getByLabel("Your name").fill("Em");
    await guest.getByRole("button", { name: "Join" }).click();
    await guest.locator('[data-keep-in] [data-add="passkey"]').click();
    await guest.locator("[data-keep-in]").waitFor({ state: "detached" });
    await toSettings(guest);
    await way(guest, "passkey").waitFor();
    await guest.context().close();
    await toSettings(desk);
  });

  // ---- Taking away, and turning off
  then("a way in that was taken away is gone, the last one stays, and what the owner turns off nobody is offered", async () => {
    await way(desk, "passkey").getByRole("button").click();
    await way(desk, "passkey").waitFor({ state: "detached" });
    assert.ok(await way(desk, "tailscale").getByRole("button").isDisabled());
    await other.locator('[data-sign-in="passkey"]').waitFor();
    await server(desk).getByRole("checkbox", { name: /passkeys/ }).click();
    await settings(desk).locator('[data-add="passkey"]').waitFor({ state: "detached" });
    await other.reload();
    await noForge(other, "new");
    assert.equal(await other.locator('[data-sign-in="passkey"]').count(), 0);
    gone = await person();
    await withKeys(gone, await device.all());
    await gone.goto(`${straight}${ui}`);
    await noForge(gone, "new");
    assert.equal(await gone.evaluate(() => fetch("/auth/offers", { method: "POST" }).then((answer) => answer.json()).then((said) => said.passkeys)), false);
  });

  await run();

  assert.deepEqual([ada, phone, other, desk, fresh, forger, bo, later, lost, second, signer, gone].filter(Boolean).flatMap((page) => page.failures.map(String)), []);
  console.log("\nAll of it works.");
} finally {
  proxy.closeAllConnections();
  proxy.close();
  await stop();
}
