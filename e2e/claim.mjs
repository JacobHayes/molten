// The link that makes somebody the owner of a server, opened by people who are on it already (docs/signing-in.md). `e2e.mjs`
// has the other case, of somebody new.
//
//   Cy and Di sign up on a server that has no owner yet. Cy opens the owner's link in another browser and signs in there, and owns
//   the server as who she is. Di signs out, and is who she was by every way back in. For her the link does nothing, and she is told so.
import assert from "node:assert/strict";
import { OWN_AT_NODE } from "../system/address.mjs";
import { cases } from "./cases.mjs";
import { forgeIn, invite, start, withKeys } from "./lib.mjs";

const port = Number(process.env.QUICKSILVER_E2E_PORT ?? 18050);
const { stack, person, stop } = await start(port);
const ui = `http://localhost:${port}/apps/quicksilver/ui/`;
const ownerHash = new URL(stack.ownerLink).hash;
const came = (page, what) => page.locator(`[data-claimed="${what}"]`).waitFor();

const { base, then, run } = cases();
try {
  let cy, di, hers, forge;
  async function signsUp(name) {
    const page = await person();
    await withKeys(page);
    await page.goto(ui);
    await page.getByLabel("Your name").fill(name);
    await page.locator('[data-sign-up="passkey"]').click();
    await page.locator("main.home").waitFor();
    return page;
  }
  const subject = (page) => page.evaluate(() => fetch("/auth/session", { method: "POST" }).then((answer) => answer.json()).then((said) => said.subject));

  base("people sign up on a server that has no owner yet", async () => {
    const system = stack.token({ subject: "quicksilver-setup", roles: ["system"] });
    const said = await fetch(`${stack.url.node}${OWN_AT_NODE}/Install('main')/App.set_places`, { method: "POST", headers: { Authorization: `Bearer ${system}`, "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ places: 3 }) });
    assert.equal(said.status, 200, await said.text());
    [cy, di] = await Promise.all([signsUp("Cy"), signsUp("Di")]);
    [hers, forge] = [await subject(cy), forgeIn(cy)];
  });

  then("a link that is not this server's makes nobody its owner, and says so", async () => {
    await di.evaluate(() => { location.hash = "#claim=made-up-made-up"; });
    await came(di, "refused");
    await di.locator('[data-claimed] [role="alert"]').waitFor();
  });

  then("somebody signed in elsewhere opens the owner's link in a new browser, signs in there, and owns the server as who they are", async () => {
    await cy.locator(".menu > summary").click();
    await cy.getByRole("button", { name: "Sign in another device" }).click();
    const link = await cy.locator(".menu .link input").inputValue();
    const late = await person();
    await late.goto(ui + ownerHash);
    await late.getByText("Other ways to sign in").click();
    await late.getByLabel("Paste a link").fill(link);
    await late.getByRole("button", { name: "Open", exact: true }).click();
    await came(late, "made");
    assert.equal(await subject(late), hers);
    // What only an owner has is there without loading anything anew.
    await late.getByRole("link", { name: "Open Settings" }).click();
    await late.locator('[data-settings="server-sign-in"]').waitFor();
    assert.equal(forgeIn(late), forge, "she has the forge she had");
  });

  then("somebody signed out who signs in on an invite, or signs up again where their passkey is, is who they were", async () => {
    const was = await subject(di);
    const signsOut = async () => {
      await di.locator(".menu > summary").click();
      await di.getByRole("button", { name: "Sign out" }).click();
      await di.locator("main[data-nowhere]").waitFor();
    };
    await di.getByRole("link", { name: /^Go to / }).click();
    await signsOut();
    await di.getByLabel("Your name").fill("Di");
    await di.locator('[data-sign-up="passkey"]').click();
    await di.locator("main.home").waitFor();
    assert.equal(await subject(di), was);
    await signsOut();
    await di.goto(await invite(cy, "viewer"));
    await di.getByText("I have a forge here already").click();
    await di.locator('[data-sign-in="passkey"]').click();
    await di.waitForFunction(() => document.querySelector('[name="name"]')?.value === "Di");
    await di.getByRole("button", { name: "Join" }).click();
    await di.waitForFunction((id) => location.hash.startsWith(`#/f/${id}`), forge);
    assert.equal(await subject(di), was);
  });

  then("the link is used then: its owner reads that they are one, and somebody else that they are not", async () => {
    await cy.goto(ui + ownerHash);
    await cy.reload();
    await came(cy, "already");
    await di.evaluate((hash) => { location.hash = hash; }, ownerHash);
    await came(di, "refused");
  });

  await run();

  assert.deepEqual([cy, di].filter(Boolean).flatMap((page) => page.failures.map(String)), []);
  console.log("\nAll of it works.");
} finally {
  await stop();
}
