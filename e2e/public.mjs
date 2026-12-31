// Public apps (docs/public-apps.md): Ada's forge has a guestbook whose rules let anybody sign it. Nobody but her forge
// gets in until she, as the server's owner, lets forges have public apps, and then, as the forge's admin, says yes to
// this one. A browser that never signed in then reads and signs it, is the same visitor after a reload, and sees no
// other app. Closing it, by the forge or by the server, shuts that browser out.
//
// QUICKSILVER_E2E_SHOTS=<folder> keeps pictures of the screens it passes.
import assert from "node:assert/strict";
import { join } from "node:path";
import { cases } from "./cases.mjs";
import { file, forgeIn, open, start } from "./lib.mjs";

const port = Number(process.env.QUICKSILVER_E2E_PORT ?? 18050);
const quicksilver = await start(port);
const { stack, person, stop } = quicksilver;
const shot = (page, name) => process.env.QUICKSILVER_E2E_SHOTS && page.screenshot({ path: join(process.env.QUICKSILVER_E2E_SHOTS, `${name}.png`), fullPage: true });

const { base, part, then, run } = cases();

try {
  // What later cases have from earlier ones.
  let ada, forge, source, main, shell, visitor, manage, book, phone;

  const visit = async (app, page = visitor) => { await page.goto("about:blank"); await page.goto(`${shell}public.html#/${forge}/${app}`); };
  const frame = (page = visitor) => page.frameLocator("iframe");
  const shutOut = async (app) => { await visit(app); await visitor.locator(".frame-gone").filter({ hasNotText: "Opening" }).waitFor(); assert.equal(await visitor.locator("iframe").count(), 0); };
  base("an app that is made for the public is closed to it, and stays so where the server allows none", async () => {
    ada = await person();
    await ada.goto(stack.ownerLink);
    await ada.getByLabel("Your name").fill("Ada");
    await ada.getByLabel("Your first forge").fill("Hayes house");
    await ada.getByRole("button", { name: "Set up" }).click();
    await ada.locator("main.home").waitFor();
    forge = forgeIn(ada);
    source = file("e2e/fixtures/guestbook/guestbook.blood");
    main = file("e2e/fixtures/guestbook/page.html");
    await quicksilver.deploy({ forge, source, main });
    await quicksilver.deploy({ forge, source: source.replace(/^.*permit anonymous.*\n/gm, ""), name: "inner", main });
    await ada.locator('[data-app="guestbook"]').waitFor();

    // ---- Nobody is let in by an app's own rules
    shell = `${new URL(ada.url()).origin}/apps/quicksilver/ui/`;
    visitor = await person();
    await shutOut("guestbook");
    await shot(visitor, "public-closed");

    await open(ada, "manage", "apps");
    manage = ada.locator('[data-manage="public"]');
    book = manage.locator('[data-public-app="guestbook"]');
    await book.waitFor();
    assert.equal(await manage.locator("[data-public-app]").count(), 1, "only an app that is made for it is offered");
    await manage.locator("[data-public-rule]").selectOption("approval");
    await book.getByRole("button", { name: "Open Guestbook to the public" }).click();
    await ada.locator('[data-public-app="guestbook"][data-state="open"]').waitFor();
    await manage.locator("[data-public-off]").waitFor();
    await shot(ada, "public-manage-off");
    await shutOut("guestbook");
  });

  // ---- The server allows it, and this forge's admin said yes
  part("somebody who is not signed in opens it by its address, signs it, and is the same visitor after a reload", async () => {
    await open(ada, "settings");
    await ada.locator('[data-settings="public"]').getByRole("checkbox").check();
    await shot(ada, "public-settings");
    await open(ada, "manage", "apps");
    await manage.locator("[data-public-off]").waitFor({ state: "detached" });
    await shot(ada, "public-manage-on");
    const link = await book.locator("input").first().inputValue();
    assert.equal(link, `${shell}public.html#/${forge}/guestbook`);
    await visitor.goto("about:blank");
    await visitor.goto(link);
    await frame().getByText("You are a visitor.").waitFor();
    await frame().getByLabel("Your line").fill("Hello from outside");
    await frame().getByRole("button", { name: "Sign" }).click();
    await frame().locator("#list li", { hasText: "Hello from outside" }).waitFor();
    await shot(visitor, "public-visitor");
    const me = () => visitor.evaluate((name) => JSON.parse(localStorage.getItem(name)).subject, `quicksilver.guest.${forge}/guestbook`);
    const was = await me();
    await visitor.reload();
    await frame().locator("#list li", { hasText: "Hello from outside" }).waitFor();
    assert.equal(await me(), was);
    phone = await person({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await visit("guestbook", phone);
    await frame(phone).locator("#list li", { hasText: "Hello from outside" }).waitFor();
    await shot(phone, "public-phone");
    // Two visitors hear each other, and what is the forge's own is refused to them.
    const inside = async (page) => (await (await page.locator("iframe").elementHandle()).contentFrame());
    const [one, two] = [await inside(visitor), await inside(phone)];
    const line = await one.evaluate(() => quicksilver.list("Line").then((rows) => (rows.rows ?? rows)[0].id));
    await two.evaluate((id) => { window.heard = []; quicksilver.onSignal("Line", id, (said) => { if (said.channel === "wave") window.heard.push(said.data.hi); }); }, line);
    for (let i = 0; i < 100 && !(await two.evaluate(() => window.heard.length)); i++) {
      await one.evaluate((id) => quicksilver.signal("Line", id, "wave", { hi: 1 }), line);
      await visitor.waitForTimeout(100);
    }
    assert.equal(await two.evaluate(() => window.heard[0]), 1);
    assert.deepEqual(await one.evaluate(() => Promise.all([quicksilver.agent.run({ text: "Hello", thread: "t" }), quicksilver.files.pick()].map((call) => call.then(() => "done", () => "refused")))), ["refused", "refused"]);
  });

  then("no other app of the forge opens for them, and its people see which one is public", async () => {
    for (const app of ["inner", "agent", "nothing"]) await shutOut(app);
    await open(ada);
    await ada.locator('[data-app="guestbook"] [data-public]').waitFor();
    assert.equal(await ada.locator('[data-app="inner"] [data-public]').count(), 0);
    await ada.locator('[data-app="guestbook"]').getByRole("link", { name: "Open", exact: true }).click();
    await ada.frameLocator("main iframe").first().getByText("You are here as admin.").waitFor();
  });

  // ---- Closed again, by the forge and then by the server
  then("closing it shuts out whoever had it open, and where the forge asks for no yes a new one opens by itself", async () => {
    await visit("guestbook");
    await frame().locator("#list li").first().waitFor();
    await open(ada, "manage", "apps");
    await book.getByRole("button", { name: "Close Guestbook to the public" }).click();
    await ada.locator('[data-public-app="guestbook"][data-state="closed"]').waitFor();
    // The page is still there, with the token it had, which is good for nothing now.
    await frame().getByLabel("Your line").fill("Too late");
    await frame().getByRole("button", { name: "Sign" }).click();
    await frame().locator("#error:not([hidden])").waitFor();
    await shutOut("guestbook");
    await manage.locator("[data-public-rule]").selectOption("open");
    await ada.locator('[data-public-app="guestbook"][data-state="open"]').waitFor();
    await quicksilver.deploy({ forge, source, name: "second_book", main });
    await ada.locator('[data-public-app="second_book"][data-state="open"]').waitFor();
    await visit("second_book");
    await frame().getByText("You are a visitor.").waitFor();
  });

  part("the server's switch closes every one of them", async () => {
    await open(ada, "settings");
    await ada.locator('[data-settings="public"]').getByRole("checkbox").uncheck();
    await open(ada, "manage", "apps");
    await manage.locator("[data-public-off]").waitFor();
    await shutOut("second_book");
    await shutOut("guestbook");
  });

  await run();

  for (const page of [ada, visitor, phone].filter(Boolean)) assert.deepEqual(page.failures.map(String), []);
} catch (error) {
  if (process.env.QUICKSILVER_E2E_SHOTS) console.log(await quicksilver.record(process.env.QUICKSILVER_E2E_SHOTS, error));
  throw error;
} finally {
  await stop();
}
