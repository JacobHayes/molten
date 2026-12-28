// Pictures of every screen, in the light and in the dark, on a desktop and on a phone, at twice the size:
//
//   mise run shots        writes docs/screenshots/theme/<desktop|phone>-<light|dark>-<screen>.png
//
// It runs a stack of its own with the stand-in for the model, like the end-to-end check, and checks nothing.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startStack } from "../scripts/dev.mjs";
import { BUILT_IN } from "../shell/js/theme.js";

const here = dirname(fileURLToPath(import.meta.url));
const out = process.env.MOLTEN_SHOTS ?? join(resolve(here, ".."), "docs/screenshots/theme");
mkdirSync(out, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), "molten-shots-"));
const stack = await startStack({ dataDir: dir, port: Number(process.env.MOLTEN_SHOTS_PORT ?? 18058), backend: join(here, "stub-backend.mjs") });
const browser = await chromium.launch();

const SIZES = {
  desktop: { viewport: { width: 1180, height: 820 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
};
async function open(size, colorScheme) {
  const context = await browser.newContext({ ...SIZES[size], deviceScaleFactor: 2, colorScheme });
  const page = await context.newPage();
  page.on("dialog", (dialog) => dialog.accept());
  page.setDefaultTimeout(10_000);
  return page;
}
const pageOf = (page) => page.frameLocator("main.stage iframe");
const widget = (page) => page.frameLocator('[data-widget="chores/glance"] iframe');
const settle = (page) => page.evaluate(() => document.fonts.ready).then(() => page.waitForTimeout(350));
async function ask(page, text) {
  await page.getByLabel("Ask the agent").fill(text);
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await page.locator(".turn", { hasText: text }).last().and(page.locator('[data-turn="Done"], [data-turn="Failed"]')).waitFor();
}
async function invite(admin, role) {
  if (!(await admin.getByLabel("They come in as").isVisible())) await admin.locator("details.manage > summary", { hasText: "Manage" }).click();
  await admin.getByLabel("They come in as").selectOption(role);
  await admin.getByRole("button", { name: "Make a link" }).click();
  return admin.locator('[data-manage="invites"] .link input').inputValue();
}
async function joins(link, name) {
  const page = await open("desktop", "light");
  await page.goto(link);
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Join" }).click();
  await page.locator(".person", { hasText: `${name} (you)` }).waitFor();
  return page;
}
const closeAll = async (page) => {
  while (await page.locator("main.home details[open]").count() > 0) await page.locator("main.home details[open] > summary").first().click();
};

try {
  // A forge with something in it: two apps, a few chores, three people of whom one is away, and a move that waits.
  const ada = await open("desktop", "light");
  await ada.goto(stack.ownerLink);
  await ada.getByLabel("Your name").fill("Ada");
  await ada.getByLabel("Your first forge").fill("Hayes house");
  await ada.getByRole("button", { name: "Set up" }).click();
  await ada.locator(".person", { hasText: "Ada" }).waitFor();
  await ask(ada, "Build us a chores app");
  await ask(ada, "Build us a palette app");
  for (const title of ["Take out the bins", "Water the plants", "Fold the laundry"]) await ask(ada, `Add "${title}"`);
  await widget(ada).getByRole("button", { name: "Finish Take out the bins" }).click();
  await ada.locator('[data-app="palette"]').getByRole("link", { name: "Open" }).click();
  await pageOf(ada).getByLabel("What it is called").fill("Moss");
  await pageOf(ada).getByLabel("Its values, as JSON").fill(JSON.stringify({ tokens: { "color-ground": "#e4ebe0", "color-surface": "#f7faf4", "color-text": "#12301f", "color-primary": "#1f5a3a", "color-accent": "#0a7a5a", "radius-md": "8px" } }));
  await pageOf(ada).getByRole("button", { name: "Keep it" }).click();
  await pageOf(ada).locator('li[data-theme="Moss"]:not([data-pending])').waitFor();
  await ada.goBack();
  const cy = await joins(await invite(ada, "participant"), "Cy");
  await cy.context().close();
  const bo = await joins(await invite(ada, "viewer"), "Bo");
  await ask(bo, 'Add "Feed the cat"');
  const open_invite = await invite(ada, "participant");
  await ada.locator("[data-asks] li").waitFor();

  for (const size of Object.keys(SIZES)) {
    for (const scheme of ["light", "dark"]) {
      // A whole page is taken by making the window as tall as the page, so that what sticks to an edge stays there.
      const shot = async (page, name, { fullPage, mask } = {}) => {
        const { width, height } = SIZES[size].viewport;
        if (fullPage) {
          await page.evaluate(() => scrollTo(0, 0));
          await page.setViewportSize({ width, height: Math.max(height, await page.evaluate(() => document.documentElement.scrollHeight)) });
        }
        await settle(page);
        await page.screenshot({ path: join(out, `${size}-${scheme}-${name}.png`), mask });
        if (fullPage) await page.setViewportSize({ width, height });
      };

      // Before anybody is signed in to a forge
      const visitor = await open(size, scheme);
      await visitor.goto(stack.ownerLink);
      await visitor.getByLabel("Your name").waitFor();
      await shot(visitor, "claim");
      await visitor.goto(open_invite);
      await visitor.reload();
      await visitor.getByRole("button", { name: "Join" }).waitFor();
      await visitor.getByLabel("Your name").fill("Dee");
      await shot(visitor, "join");
      await visitor.goto(new URL("/apps/molten/ui/", stack.url.gateway).href);
      await visitor.getByText("Nothing here yet").waitFor();
      await shot(visitor, "nowhere");
      await visitor.context().close();

      // The owner, on this device by a link
      if (!(await ada.locator(".menu[open]").count())) await ada.getByLabel("You", { exact: true }).click();
      await ada.getByRole("button", { name: "Sign in another device" }).click();
      const page = await open(size, scheme);
      await page.goto(await ada.locator(".menu .link input").inputValue());
      await page.locator(".person", { hasText: "Ada (you)" }).waitFor();
      await widget(page).locator('li[data-chore="Fold the laundry"]').waitFor();
      await shot(page, "home", { fullPage: true });
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await shot(page, "home-focus");
      await page.getByRole("button", { name: /^Show/ }).click();
      await page.locator(".turn").first().waitFor();
      await shot(page, "home-agent");
      await page.getByRole("button", { name: "Hide" }).click();

      await page.getByLabel("You", { exact: true }).click();
      await page.getByRole("button", { name: "Sign in another device" }).click();
      await page.locator(".menu .link input").waitFor();
      await shot(page, "menu-device-link");
      await page.getByLabel("You", { exact: true }).click();

      await page.locator("details.manage > summary", { hasText: "Manage" }).click();
      await page.getByRole("button", { name: "Make a link" }).click();
      await page.locator('[data-manage="invites"] .link input').waitFor();
      await shot(page, "settings", { fullPage: true });
      await page.locator('[data-manage="invites"] li').first().getByRole("button", { name: "Take back" }).click();
      await closeAll(page);

      await page.locator("details.manage > summary", { hasText: "Connect" }).click();
      await page.getByLabel("What the agent is called").fill("My laptop's agent");
      await page.getByRole("button", { name: "Make a key" }).click();
      await page.getByLabel("MCP settings").waitFor();
      // The key is a real one, of a stack that is gone a moment later. It is covered all the same.
      await shot(page, "connect-agent", { fullPage: true, mask: [page.getByLabel("Key"), page.getByLabel("MCP settings")] });
      await page.locator("[data-connect] li").first().getByRole("button", { name: "Take back" }).click();
      await closeAll(page);

      await page.locator('[data-app="chores"]').getByRole("link", { name: "Open" }).click();
      await pageOf(page).locator('li[data-chore="Fold the laundry"]').waitFor();
      await shot(page, "app");
      await page.getByRole("button", { name: /^Show/ }).click();
      await shot(page, "app-agent");
      await page.getByRole("button", { name: "Hide" }).click();
      await page.goBack();
      await page.locator('[data-app="palette"]').getByRole("link", { name: "Open" }).click();
      await pageOf(page).locator('li[data-theme="Moss"]').waitFor();
      await shot(page, "app-palette");
      await page.goBack();

      // The same forge in the other theme that comes with Molten
      await page.locator("details.manage > summary", { hasText: "Manage" }).click();
      await page.getByLabel("Theme of this forge").selectOption({ label: BUILT_IN.ember.title });
      await closeAll(page);
      await page.evaluate(() => scrollTo(0, 0));
      await shot(page, "ember-home", { fullPage: true });
      await page.locator('[data-app="chores"]').getByRole("link", { name: "Open" }).click();
      await pageOf(page).locator('li[data-chore="Fold the laundry"]').waitFor();
      await shot(page, "ember-app");
      await page.goBack();
      await page.locator("details.manage > summary", { hasText: "Manage" }).click();
      await page.getByLabel("Theme of this forge").selectOption({ label: BUILT_IN.graticule.title });
      await page.context().close();
      console.log(`ok  ${size}, ${scheme}`);
    }
  }
  console.log(`\nThe pictures are in ${out}`);
} finally {
  await browser.close();
  await stack.stop();
  rmSync(dir, { recursive: true, force: true });
}
