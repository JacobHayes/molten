// Pictures of every screen of the shell, in the light and in the dark, on a desktop and on a phone, at twice the
// size:
//
//   mise run shots        writes docs/screenshots/theme/<desktop|phone>-<light|dark>-<screen>.png
//
// It runs a stack of its own with the stand-in for the model, like the end-to-end check, and checks nothing. The
// ask slot is filled by the check's fixture, so what is at the foot of each picture is that, and not the agent app.
// MOLTEN_SHOTS says where the pictures go, and MOLTEN_SHOTS_PORT which four ports the stack has.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { BUILT_IN } from "../shell/js/theme.js";
import { ask, asking, connectModel, file, invite, menu, open, root, start } from "./lib.mjs";

const out = process.env.MOLTEN_SHOTS ?? join(root, "docs/screenshots/theme");
mkdirSync(out, { recursive: true });
const { stack, stop, deploy, asSteward, person, record } = await start(Number(process.env.MOLTEN_SHOTS_PORT ?? 18044));

const SIZES = {
  desktop: { viewport: { width: 1180, height: 820 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
};
const pageOf = (page) => page.frameLocator("main.stage iframe");
const widget = (page) => page.frameLocator('[data-widget="chores/glance"] iframe');
const settle = (page) => page.evaluate(() => document.fonts.ready).then(() => page.waitForTimeout(350));
async function joins(link, name) {
  const page = await person();
  await page.goto(link);
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Join" }).click();
  await page.locator(".person", { hasText: `${name} (you)` }).waitFor();
  return page;
}

try {
  // A forge with something in it: an agent, two apps, a few chores, a model that is lent, three people of whom
  // one is away, a theme of its own, and a move that waits for a yes.
  const ada = await person();
  await ada.goto(stack.ownerLink);
  await ada.getByLabel("Your name").fill("Ada");
  await ada.getByLabel("Your first forge").fill("Hayes house");
  await ada.getByRole("button", { name: "Set up" }).click();
  await ada.locator(".person", { hasText: "Ada" }).waitFor();
  const forge = new URL(ada.url()).hash.split("/")[2];
  await asSteward("Template", "agent", "list", { title: "Agent", summary: "Ask for things, and have apps built.", wide: true, fills: "ask=ask" });
  await asSteward("Template", "notes", "list", { title: "Field notes", summary: "Notes that an agent files for you.", wide: true, fills: "" });
  const agentApp = await deploy({
    source: file("e2e/fixtures/helper/helper.blood"), name: `agent_${forge}`,
    pages: [{ name: "ask", title: "Ask", kind: "widget", html: file("e2e/fixtures/helper/ask.html") }],
  });
  await open(ada, "manage");
  await ada.getByLabel("An app deployed from outside, by name").fill(agentApp);
  await ada.getByRole("button", { name: "Offer" }).click();
  await ada.getByRole("button", { name: "Add Agent" }).click();
  await ada.locator(`[data-slot-pick="ask"] option[value="${agentApp}/ask"]`).waitFor({ state: "attached" });
  await ada.locator('[data-slot-pick="ask"]').selectOption(`${agentApp}/ask`);
  await asking(ada).getByLabel("Ask the agent").waitFor();
  await ada.getByLabel("Let the agent of Agent act in every app of this forge").check();
  await ada.locator(`[data-app-row="${agentApp}"][data-wide]`).waitFor();
  await asSteward("Forge", forge, "installed", { template: "agent", app: "", fills: "", with: "" });
  const key = await connectModel(ada, { title: "House key", model: "stub-1", key: "not-a-real-key" });
  await ada.getByLabel("Let this forge use House key").check();
  await key.and(ada.locator("[data-lent]")).waitFor();
  await ada.locator("[data-share-pick]").selectOption(await key.getAttribute("data-connection"));
  await ada.locator("[data-shared]:not([data-shared=''])").waitFor();
  await open(ada);
  await ask(ada, "Build us a chores app");
  await ask(ada, "Build us a palette app");
  for (const title of ["Take out the bins", "Water the plants", "Fold the laundry"]) await ask(ada, `Add "${title}"`);
  await widget(ada).getByRole("button", { name: "Finish Take out the bins" }).click();
  await ada.locator('[data-app="palette"]').getByRole("link", { name: "Open" }).click();
  await pageOf(ada).getByLabel("What it is called").fill("Moss");
  await pageOf(ada).getByLabel("Its values, as JSON").fill(JSON.stringify({ tokens: { "color-ground": "#e4ebe0", "color-surface": "#f7faf4", "color-text": "#12301f", "color-primary": "#1f5a3a", "color-accent": "#0a7a5a", "radius-md": "8px" } }));
  await pageOf(ada).getByRole("button", { name: "Keep it" }).click();
  await pageOf(ada).locator('li[data-theme="Moss"]:not([data-pending])').waitFor();
  const cy = await joins(await invite(ada, "participant"), "Cy");
  await cy.context().close();
  const bo = await joins(await invite(ada, "viewer"), "Bo");
  await asking(bo).getByLabel("Ask the agent").waitFor();
  await ask(bo, 'Add "Feed the cat"');
  const openInvite = await invite(ada, "participant");
  await open(ada);
  await ada.locator("[data-asks] li").waitFor();

  const used = new Set();
  for (const size of Object.keys(SIZES)) {
    for (const scheme of ["light", "dark"]) {
      const { width, height } = SIZES[size].viewport;
      // A whole page is taken by making the window as tall as the page, so that what sticks to an edge stays there.
      const shot = async (page, name, { whole, mask } = {}) => {
        if (whole) {
          await page.evaluate(() => scrollTo(0, 0));
          await page.setViewportSize({ width, height: Math.max(height, await page.evaluate(() => document.documentElement.scrollHeight)) });
        }
        await settle(page);
        await page.screenshot({ path: join(out, `${size}-${scheme}-${name}.png`), mask });
        if (whole) await page.setViewportSize({ width, height });
      };
      const looks = { ...SIZES[size], deviceScaleFactor: 2, colorScheme: scheme };

      // Before anybody is signed in to a forge
      const visitor = await person(looks);
      await visitor.goto(stack.ownerLink);
      await visitor.getByLabel("Your name").waitFor();
      await shot(visitor, "claim");
      await visitor.goto(openInvite);
      await visitor.reload();
      await visitor.getByRole("button", { name: "Join" }).waitFor();
      await visitor.getByLabel("Your name").fill("Dee");
      await shot(visitor, "join");
      await visitor.context().close();

      // The owner, on this device by a link
      await open(ada);
      // A link signs one device in, so the one from the round before is waited out.
      await (await menu(ada)).getByRole("button", { name: "Sign in another device" }).click();
      const link = ada.locator(".menu .link input");
      await link.waitFor();
      while (used.has(await link.inputValue())) await ada.waitForTimeout(50);
      used.add(await link.inputValue());
      const page = await person(looks);
      await page.goto(await link.inputValue());
      await page.locator(".person", { hasText: "Ada (you)" }).waitFor();
      await widget(page).locator('li[data-chore="Fold the laundry"]').waitFor();
      await asking(page).locator("li[data-run]").first().waitFor();
      await shot(page, "home", { whole: true });
      await (await menu(page)).waitFor();
      await shot(page, "menu");
      await page.keyboard.press("Escape");

      await open(page, "settings");
      await page.locator("[data-connection][data-checked]").first().waitFor();
      await page.getByLabel("What the agent is called").fill("My laptop's agent");
      await page.getByRole("button", { name: "Make a key" }).click();
      await page.getByLabel("MCP settings").waitFor();
      // The key is a real one, of a stack that is gone a moment later. It is covered all the same.
      await shot(page, "settings", { whole: true, mask: [page.locator("[data-connect] [data-secret] input"), page.getByLabel("MCP settings")] });
      await page.locator("[data-connect] li").first().getByRole("button", { name: "Take back" }).click();

      await open(page, "manage");
      await page.locator("[data-app-row]").first().waitFor();
      await shot(page, "manage", { whole: true });

      await open(page);
      await page.locator('[data-app="chores"]').getByRole("link", { name: "Open" }).click();
      await pageOf(page).locator('li[data-chore="Fold the laundry"]').waitFor();
      await shot(page, "app");
      await open(page);
      await page.locator('[data-app="palette"]').getByRole("link", { name: "Open" }).click();
      await pageOf(page).locator('li[data-theme="Moss"]').waitFor();
      await shot(page, "app-palette");

      // The same forge in the other theme that comes with Molten
      await open(page, "manage");
      await page.getByLabel("Theme of this forge").selectOption({ label: BUILT_IN.ember.title });
      await open(page);
      await widget(page).locator('li[data-chore="Fold the laundry"]').waitFor();
      await shot(page, "ember-home", { whole: true });
      await open(page, "manage");
      await page.getByLabel("Theme of this forge").selectOption({ label: BUILT_IN.graticule.title });
      await page.context().close();
      console.log(`ok  ${size}, ${scheme}`);
    }
  }
  console.log(`\nThe pictures are in ${out}`);
} catch (error) {
  console.error(`\nWhat was open when it failed is in ${await record(out, error)}`);
  throw error;
} finally {
  await stop();
}
