// An app that is shared with one person outside the forge (docs/sharing.md): Ada shares Topics with Mia by a link. Mia, who is
// in no forge, opens it, sees the one topic that is hers, and reaches nothing else of Ada's forge: not by the shell, and not by
// asking the gateway herself. On a phone too. Taken off, she is out at once.
//
// QUICKSILVER_E2E_SHOTS=<folder> keeps pictures of the screens it passes.
import assert from "node:assert/strict";
import { join } from "node:path";
import { atForge, atGateway, atPages, SYSTEM } from "../system/address.mjs";
import { cases } from "./cases.mjs";
import { file, forgeIn, inView, menu, noForge, open, start, withKeys } from "./lib.mjs";

const port = Number(process.env.QUICKSILVER_E2E_PORT ?? 18050);
const quicksilver = await start(port);
const { stack, person, stop } = quicksilver;
const shot = (page, name) => process.env.QUICKSILVER_E2E_SHOTS && page.screenshot({ path: join(process.env.QUICKSILVER_E2E_SHOTS, `${name}.png`), fullPage: true });
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

const { base, part, then, run } = cases();

try {
  let ada, mia, forge, link;
  const frame = (page) => page.frameLocator("main iframe").first();
  const topic = (page, title) => frame(page).locator(`[data-topic="${title}"]`);
  const inside = async (page) => (await page.locator("main iframe").first().elementHandle()).contentFrame();
  const shareScreen = async () => { await ada.evaluate((to) => { location.hash = to; }, `#/f/${forge}/-/share/topics`); await ada.locator('main[data-screen="share"] [data-share="people"]').waitFor(); };
  const makeLink = async (whom) => {
    await shareScreen();
    await ada.getByLabel("Who it is for").fill(whom);
    await ada.getByRole("button", { name: "Make a link" }).click();
    await ada.locator(`[data-share-link="${whom}"]`).waitFor();
    return ada.locator('[data-share="offer"] input[readonly]').inputValue();
  };
  /** What the gateway says to somebody who asks it by themselves, with what their browser is signed in with. */
  const asks = (page, method, path, body, token) => page.evaluate(async ([method, path, body, token]) => {
    const answer = await fetch(path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
    return { status: answer.status, body: await answer.json().catch(() => null) };
  }, [method, path, body, token]);

  base("an admin shares an app by a link, and only one whose rules know guests", async () => {
    ada = await person();
    await ada.goto(stack.ownerLink);
    await ada.getByLabel("Your name").fill("Ada");
    await ada.getByLabel("Your first forge").fill("Hayes house");
    await ada.getByRole("button", { name: "Set up" }).click();
    await ada.locator("main.home").waitFor();
    forge = forgeIn(ada);
    const source = file("e2e/fixtures/topics/topics.blood"), main = file("e2e/fixtures/topics/page.html");
    await quicksilver.deploy({ forge, source, main });
    await quicksilver.deploy({ forge, source: source.replace(/^.*role\(guest\).*\n/gm, ""), name: "inner", main });
    await ada.locator('[data-app="inner"]').waitFor();
    await ada.evaluate((to) => { location.hash = to; }, `#/f/${forge}/-/share/inner`);
    await ada.locator('[data-share="unmade"]').waitFor();
    await shot(ada, "share-unmade");

    await open(ada);
    await ada.locator('[data-app="topics"]').getByRole("link", { name: "Open", exact: true }).click();
    for (const title of ["Algebra", "Poems"]) {
      await frame(ada).getByLabel("New topic").fill(title);
      await frame(ada).getByRole("button", { name: "Begin" }).click();
      await topic(ada, title).getByLabel(`Write in ${title}`).fill(`About ${title}`);
      await topic(ada, title).getByRole("button", { name: "Post" }).click();
      await topic(ada, title).locator("li").waitFor();
    }
    await ada.locator('[data-share-way="topics"]').click();
    link = await makeLink("Mia");
    await shot(ada, "share-screen");
  });

  base("who opens the link says their name and has the app, with the rows that are theirs", async () => {
    mia = await person();
    await mia.goto(link);
    await mia.getByLabel("Your name").fill("Mia");
    await shot(mia, "share-arrival");
    await mia.getByRole("button", { name: "Open it" }).click();
    await frame(mia).getByText("You are Mia, here as guest.").waitFor();
    assert.equal(await frame(mia).locator("[data-topic]").count(), 0);
    await ada.locator("[data-guest]").waitFor();
    await ada.evaluate((to) => { location.hash = to; }, `#/f/${forge}/topics`);
    await topic(ada, "Algebra").getByLabel("Mia sees this").check();
    await topic(mia, "Algebra").getByText("About Algebra").waitFor();
    assert.equal(await topic(mia, "Poems").count(), 0);
    await topic(mia, "Algebra").getByLabel("Write in Algebra").fill("From Mia");
    await topic(mia, "Algebra").getByRole("button", { name: "Post" }).click();
    await topic(ada, "Algebra").getByText("From Mia").waitFor();
    await mia.locator("[data-guest-note]").waitFor();
    await shot(mia, "share-guest");
    // The link was for one person.
    const late = await person();
    await late.goto(link);
    await late.getByLabel("Your name").fill("Eve");
    await late.getByRole("button", { name: "Open it" }).click();
    await late.getByRole("alert").waitFor();
    await late.context().close();
  });

  part("a guest finds it on their home, which says whose it is, and learns nothing of the forge", async () => {
    await mia.goto(mia.url().replace(/#.*/, ""));
    const tile = mia.locator('[data-guest-home] [data-shared-app="topics"]');
    await tile.waitFor();
    assert.ok((await tile.innerText()).includes("Ada"));
    assert.ok(!(await mia.content()).includes("Hayes house"));
    await shot(mia, "share-home");
    await tile.getByRole("link").click();
    await topic(mia, "Algebra").waitFor();
    const page = await inside(mia);
    const me = await page.evaluate(() => quicksilver.ready);
    assert.deepEqual([me.viewer.role, Object.values(me.people).map((one) => one.name), me.apps, me.forge.title], ["guest", ["Mia"], [], ""]);
    const refused = await page.evaluate(() => Promise.all([
      quicksilver.agent.run({ text: "Hello", thread: "t" }), quicksilver.agent.status(), quicksilver.files.pick(), quicksilver.list("Group"),
    ].map((call) => call.then((said) => (said.rows ?? said).length ?? "done", (error) => error.code))));
    assert.deepEqual(refused.slice(0, 3), ["not_for_guests", "not_for_guests", "not_for_guests"]);
    assert.ok([0, "not_allowed", "no_such"].includes(refused[3]), refused[3]);
  });

  part("the gateway gives a guest a token for that app, and for nothing else of the forge", async () => {
    const token = async (body) => asks(mia, "POST", "/auth/token", body);
    const mine = await token({ tenant: forge, app: "topics" });
    assert.equal(mine.status, 200);
    for (const body of [{ tenant: forge, app: "inner" }, { tenant: forge, app: "agent" }, { tenant: forge, read_only: true }, { tenant: forge }]) assert.notEqual((await token(body)).status, 200, JSON.stringify(body));
    const keyed = { key: "k".repeat(20), tenant: forge, agent: "hers" };
    for (const body of [{ ...keyed, apps: ["topics"] }, { ...keyed, wide: true, agent_kind: "builder" }]) assert.notEqual((await asks(mia, "POST", "/auth/key", body)).status, 200);

    // What that token is for, by every way that there is into a forge.
    const has = mine.body.token;
    const identity = (await asks(mia, "POST", "/auth/session", {})).body.token;
    const rows = async (path, as = has) => { const said = await asks(mia, "GET", path, undefined, as); return said.status === 200 ? said.body.rows : said.status; };
    assert.deepEqual((await rows(`${atGateway(forge, "topics")}/tdata/Topic`)).map((row) => row.fields.title), ["Algebra"]);
    for (const as of [has, identity]) {
      for (const path of [`${atGateway(forge, "inner")}/tdata/Topic`, `${atGateway(forge, "inner")}/surfaces`, `${atGateway(forge, "agent")}/surfaces`, `${atGateway(forge, "files")}/tdata/File`, `${atGateway(forge, "machines")}/tdata/Host`, `${atForge(forge)}/search?q=About`, `${atForge(forge)}/automatons`, `${atPages(forge, "inner")}/ui/`]) {
        const said = await asks(mia, "GET", path, undefined, as);
        assert.ok(said.status !== 200 || !JSON.stringify(said.body ?? "").match(/Poems|inner|agent/), `${path}: ${said.status}`);
      }
    }
    for (const [record, id] of [["Forge", forge], ["Install", "main"]]) {
      const said = await asks(mia, "GET", `${atGateway("", SYSTEM)}/${record}('${id}')`, undefined, identity);
      assert.ok(!said.body?.fields?.members && !said.body?.fields?.title && !said.body?.fields?.owners, record);
    }
    for (const record of ["Forge", "Chat", "Run", "Connection", "AgentKey", "Feedback"]) assert.deepEqual(await rows(`${atGateway("", SYSTEM)}/tdata/${record}`, identity), [], record);
    const [share] = await rows(`${atGateway("", SYSTEM)}/tdata/Share`, identity);
    assert.deepEqual(Object.keys(share.fields).filter((name) => ["people", "names", "links"].includes(name)), []);
    // Nor does she build there, or put it on somebody else's account that she may.
    assert.notEqual((await asks(mia, "POST", `/api/tenants/${forge}/automatons`, {}, has)).status, 200);
  });

  part("somebody of the forge who opens such a link has the app as who they are there, and uses up nothing", async () => {
    const other = await makeLink("Nobody");
    await ada.goto("about:blank");
    await ada.goto(other);
    await frame(ada).getByText("You are Ada, here as admin.").waitFor();
    await shareScreen();
    const row = ada.locator('[data-share-link="Nobody"]');
    await row.getByRole("button", { name: "Take back" }).click();
    await row.waitFor({ state: "detached" });
  });

  part("on a phone it is the same app and the same screen to share it on", async () => {
    const other = await makeLink("Kim");
    const kim = await person(PHONE);
    await kim.goto(other);
    await kim.getByLabel("Your name").fill("Kim");
    await kim.getByRole("button", { name: "Open it" }).click();
    await frame(kim).getByText("You are Kim, here as guest.").waitFor();
    assert.ok(await inView(kim.locator("[data-guest-note]")));
    assert.ok(await kim.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await shot(kim, "share-phone-guest");
    const sheet = await menu(kim);
    await shot(kim, "share-phone-menu");
    await sheet.getByRole("button", { name: /^Leave/ }).click();
    await noForge(kim, "unshared");
    await ada.setViewportSize(PHONE.viewport);
    await shareScreen();
    assert.ok(await ada.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await shot(ada, "share-phone-screen");
    await ada.setViewportSize({ width: 1180, height: 820 });
    assert.deepEqual(kim.failures.map(String), []);
  });

  part("a guest can add a passkey, and comes back with it to what was shared with them", async () => {
    const other = (await makeLink("Lou")).replace("127.0.0.1", "localhost");
    const lou = await person();
    const keys = await withKeys(lou);
    await lou.goto(other);
    await lou.getByLabel("Your name").fill("Lou");
    await lou.getByRole("button", { name: "Open it" }).click();
    await frame(lou).getByText("You are Lou, here as guest.").waitFor();
    await lou.locator("[data-keep-in]").getByRole("button", { name: "Add a passkey" }).click();
    await lou.locator("[data-keep-in]").waitFor({ state: "detached" });
    const again = await person();
    await withKeys(again, await keys.all());
    await again.goto(other.replace(/#.*/, ""));
    await again.getByRole("button", { name: "Sign in with a passkey" }).click();
    await again.locator('[data-guest-home] [data-shared-app="topics"]').waitFor();
    // Whoever owns the server can let them back in who have lost that as well.
    await open(ada, "settings");
    await ada.locator('[data-settings="people"]').getByRole("button", { name: "Make a sign-in link for Lou" }).waitFor();
    for (const page of [lou, again]) { assert.deepEqual(page.failures.map(String), []); await page.context().close(); }
  });

  part("an app that is put away is closed for its guests until it is brought back, and whoever is taken off is out at once", async () => {
    await mia.evaluate((to) => { location.hash = to; }, `#/f/${forge}/topics`);
    await topic(mia, "Algebra").waitFor();
    await open(ada, "manage", "apps");
    await ada.getByRole("button", { name: "Put away Topics" }).click();
    await mia.locator(".frame-gone").waitFor();
    await ada.getByRole("button", { name: "Bring back Topics" }).click();
    await topic(mia, "Algebra").getByText("About Algebra").waitFor();

    const had = (await asks(mia, "POST", "/auth/token", { tenant: forge, app: "topics" })).body.token;
    const read = () => asks(mia, "GET", `${atGateway(forge, "topics")}/tdata/Topic`, undefined, had);
    assert.equal((await read()).status, 200);
    // A connection of her own, as a page that keeps one has.
    await mia.evaluate((address) => { window.ws = new WebSocket(address); window.ws.onclose = (e) => { window.closed = e.code; }; }, `${stack.url.gateway.replace(/^http/, "ws")}${atPages(forge, "topics")}/ws?token=${had}`);
    await mia.waitForFunction(() => window.ws.readyState === 1);
    await shareScreen();
    await ada.getByRole("button", { name: "Stop sharing with Mia" }).click();
    await ada.locator("[data-guest]", { hasText: "Mia" }).waitFor({ state: "detached" });
    assert.notEqual((await read()).status, 200, "what she still holds is good for nothing");
    await mia.waitForFunction(() => window.closed !== undefined);
    await noForge(mia, "unshared");
    await shot(mia, "share-removed");
    assert.notEqual((await asks(mia, "POST", "/auth/token", { tenant: forge, app: "topics" })).status, 200);
  });

  await run();

  for (const page of [ada, mia]) assert.deepEqual(page.failures.map(String), []);
} finally {
  await stop();
}
