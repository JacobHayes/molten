// Deleting a forge and a person on the screens (docs/running.md). `cli/delete.test.mjs` has what goes with them.
//
//   Ada owns the server, and Bo, Cy and Di each sign up with a forge of their own. Cy is in Bo's too. Bo deletes his forge in Manage,
//   which Cy is not offered. Ada, on a phone, deletes Cy's forge in Settings, and then Di with the forge that only Di is in.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { cases } from "./cases.mjs";
import { forgeIn, forgeOf, invite, menu, open, own, start, until, withKeys } from "./lib.mjs";

const port = Number(process.env.QUICKSILVER_E2E_PORT ?? 18050);
const { stack, person, stop } = await start(port);
const ui = `http://localhost:${port}/apps/quicksilver/ui/`;
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const shot = (page, name) => shots && page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });

const { base, then, run } = cases();
try {
  let ada, bo, cy, di, bos, cys, dis;
  const signsUp = async (name) => {
    const page = await person();
    await withKeys(page);
    await page.goto(ui);
    await page.getByLabel("Your name").fill(name);
    await page.locator('[data-sign-up="passkey"]').click();
    await page.locator("main.home").waitFor();
    return page;
  };
  /** What was asked for, once it says what goes: its box, and the name it wants typed. */
  const counted = async (page, what) => {
    const box = page.locator(`[data-removal="${what}"]`);
    const typed = box.locator('input[name="word"]');
    await typed.waitFor();
    return { typed, agree: () => box.locator("button.danger").click() };
  };

  base("an owner, and people with forges of their own", async () => {
    ada = await person({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await ada.goto(stack.ownerLink.replace("127.0.0.1", "localhost"));
    await ada.getByLabel("Your name").fill("Ada");
    await ada.getByLabel("Your first forge").fill("Hayes house");
    await ada.getByRole("button", { name: "Set up" }).click();
    await ada.locator("main.home").waitFor();
    await (await menu(ada)).getByRole("link", { name: "Settings" }).click();
    const places = ada.locator('[data-settings="sign-up"] input');
    await places.fill("3");
    await places.blur();
    await until("places to sign up", async () => JSON.parse((await own(ada, "Install('main')")).text).fields.places === 3);
    [bo, cy, di] = await Promise.all(["Bo", "Cy", "Di"].map(signsUp));
    [bos, cys, dis] = [bo, cy, di].map(forgeIn);
    await cy.goto(await invite(bo, "editor"));
    await cy.getByRole("button", { name: "Join" }).click();
    await cy.waitForFunction((id) => location.hash.startsWith(`#/f/${id}`), bos);
  });

  then("an admin deletes their forge by its name, and nobody else in it is offered to", async () => {
    await cy.evaluate((id) => { location.hash = `#/f/${id}/-/manage/all`; }, bos);
    await cy.locator("main.home").waitFor();
    assert.equal(await cy.locator("[data-delete]").count(), 0);
    await open(bo, "manage", "forge");
    const { title } = await forgeOf(bo, bos);
    await bo.locator(`[data-delete="forge ${bos}"]`).click();
    const { typed, agree } = await counted(bo, `forge ${bos}`);
    await shot(bo, "manage");
    await typed.fill("something else");
    await agree();
    await bo.getByRole("alert").waitFor();
    assert.equal((await forgeOf(bo, bos)).title, title, "another name deletes nothing");
    await typed.fill(title);
    await agree();
    await bo.locator('main[data-nowhere="deleted"]').waitFor();
    await shot(bo, "gone");
    // Cy has a forge of their own, and is there or told.
    await cy.waitForFunction((id) => !location.hash.startsWith(`#/f/${id}`) || document.querySelector("main[data-nowhere]"), bos);
  });

  then("an owner deletes a forge they are not in", async () => {
    const row = ada.locator(`[data-forge-row="${cys}"]`);
    await row.locator("[data-delete]").tap();
    const { typed, agree } = await counted(ada, `forge ${cys}`);
    await shot(ada, "settings");
    assert.equal(await ada.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "it fits a phone");
    await typed.fill(await row.evaluate((el) => el.querySelector(".goes") && el.querySelector("label").textContent.match(/^Type (.*) to go on/)[1]));
    await agree();
    await row.waitFor({ state: "detached" });
    await cy.locator('main[data-nowhere="removed"]').waitFor();
  });

  then("an owner deletes a person, with the forge that only they are in once they say so", async () => {
    const row = ada.locator('[data-person]', { hasText: "Di" });
    await row.locator("[data-delete]").tap();
    await row.locator("[data-removal-with]").tap();
    const { typed, agree } = await counted(ada, await row.locator("[data-delete]").getAttribute("data-delete"));
    await typed.fill("Di");
    await agree();
    await row.waitFor({ state: "detached" });
    await ada.locator(`[data-forge-row="${dis}"]`).waitFor({ state: "detached" });
    await shot(ada, "after");
  });

  await run();

  assert.deepEqual([ada, bo, cy].filter(Boolean).flatMap((page) => page.failures.map(String)), []);
  console.log("\nAll of it works.");
} finally {
  await stop();
}
