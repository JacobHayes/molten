// A page for the owner that says what Molten does now and how to try each thing, with pictures and a few short
// recordings of the real screens:
//
//   mise run page         writes index.html and its pictures and recordings into MOLTEN_PAGE_DIR
//
// It runs a stack of its own with a stand-in for the model, like the end-to-end check, drives the shell and the
// Agent app as a person would, and checks nothing. The pictures are of every screen in the light and in the dark,
// on a desktop and on a phone. MOLTEN_PAGE_DIR is where the page goes (/srv/pages/molten if not given), and
// MOLTEN_PAGE_PORT which four ports the stack has.
//
// Nothing secret is on the page. A key, an owner link, an invite link or a device link of the stack is never on a
// screen when it is pictured: the two fields that hold an agent's key are covered, and the links are not opened.
// At the end the page's text is read for every such value that the run saw, and the run fails if one is in it.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILT_IN } from "../shell/js/theme.js";
import { ask, askBox, asking, invite, menu, open, root, start } from "./lib.mjs";

const out = process.env.MOLTEN_PAGE_DIR ?? "/srv/pages/molten";
mkdirSync(out, { recursive: true });
// What an earlier run left is taken away, and nothing else that is in the folder.
const OURS = /^(shot|clip)-[a-z0-9-]+\.(png|webm)$/;
for (const name of readdirSync(out)) if (OURS.test(name)) rmSync(join(out, name));

const { stack, stop, person, browser, record } = await start(Number(process.env.MOLTEN_PAGE_PORT ?? 18054), { harness: join(root, "e2e/page-harness.mjs") });
const scratch = mkdtempSync(join(tmpdir(), "molten-page-"));

const SIZES = {
  desktop: { viewport: { width: 1180, height: 780 }, deviceScaleFactor: 1.5 },
  phone: { viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
const SCHEMES = ["light", "dark"];
const stageOf = (page) => page.frameLocator("main.stage iframe");
const widget = (page) => page.frameLocator('[data-widget="chores/glance"] iframe');
const settle = (page, ms = 400) => page.evaluate(() => document.fonts.ready).then(() => page.waitForTimeout(ms));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Everything of the stack that must not be on the page, as the run comes by it. */
const secrets = new Set([stack.ownerLink, new URL(stack.ownerLink).hash.split("=")[1]]);
const secret = (value) => { if (value) secrets.add(value); return value; };

async function joins(link, name) {
  const page = await person();
  await page.goto(secret(link));
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Join" }).click();
  await page.locator(".person", { hasText: `${name} (you)` }).waitFor();
  return page;
}

/** Type as a person does, so that a recording shows it being typed. */
const type = (field, text) => field.pressSequentially(text, { delay: 28 });

try {
  // ---- The owner and a forge
  const ada = await person();
  await ada.goto(stack.ownerLink);
  await ada.getByLabel("Your name").fill("Ada");
  await ada.getByLabel("Your first forge").fill("Hayes house");
  await ada.getByRole("button", { name: "Set up" }).click();
  await ada.locator(".person", { hasText: "Ada" }).waitFor();
  const forge = new URL(ada.url()).hash.split("/")[2];
  const agentApp = `agent_${forge}`;
  const home = `${stack.url.gateway}/apps/molten/ui/#/f/${forge}`;
  await ada.locator(`[data-slot-ask="${agentApp}"]`).waitFor();

  /** A browser of the owner's own with other eyes: another size, the dark, or one that is recorded. */
  const asAda = async (options) => {
    const context = await browser.newContext({ storageState: await ada.context().storageState(), ...options });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    return page;
  };

  // ---- Recordings: a few seconds each, of what is better seen moving
  const clips = {};
  /**
   * Record `scene` in a browser of the owner's. The recording starts before the screen is there, so where the
   * scene itself starts is kept, and the page plays from there.
   */
  async function clip(name, to, scene) {
    const began = Date.now();
    const size = { width: 1180, height: 700 };
    const page = await asAda({ viewport: size, recordVideo: { dir: scratch, size }, colorScheme: "light" });
    await page.goto(to);
    let from = 0;
    await scene(page, async () => { await settle(page, 600); from = (Date.now() - began) / 1000; });
    await settle(page, 1200);
    await page.screenshot({ path: join(out, `clip-${name}.png`) });
    const length = (Date.now() - began) / 1000;
    await page.context().close();
    await page.video().saveAs(join(out, `clip-${name}.webm`));
    clips[name] = { from: Math.max(0, from - 0.3).toFixed(1), to: length.toFixed(1) };
    console.log(`ok  recorded ${name}`);
  }

  await clip("connect", `${home}/-/settings`, async (page, ready) => {
    const add = page.locator('[data-models="add"]');
    await add.getByLabel("What to call it").waitFor();
    await ready();
    await type(add.getByLabel("What to call it"), "House key");
    await type(add.getByLabel("Model", { exact: true }), "stub-1");
    // A password field: what is typed is dots on the screen, and it is no real key.
    await type(add.getByLabel("Key", { exact: true }), "not-a-real-key");
    await page.waitForTimeout(400);
    await add.getByRole("button", { name: "Connect" }).click();
    await page.locator('[data-connection][data-checked="ok"]').waitFor();
    await page.waitForTimeout(900);
    await page.evaluate(() => scrollTo({ top: 0, behavior: "smooth" }));
    await page.locator("[data-pays]:not([data-pays=''])").waitFor();
  });
  await ada.reload();
  await askBox(ada).waitFor();

  await clip("build", home, async (page, ready) => {
    await askBox(page).waitFor();
    await ready();
    await type(askBox(page), "Build us a chores app");
    await page.waitForTimeout(300);
    await asking(page).getByRole("button", { name: "Ask", exact: true }).click();
    await page.locator('[data-app="chores"]').getByRole("link", { name: "Open" }).waitFor({ timeout: 45_000 });
    await widget(page).getByText("chores to do").waitFor();
    await asking(page).locator('[data-run][data-status="Done"]').waitFor({ timeout: 45_000 });
  });

  // ---- A forge with something in it: chores, a second person whose agent was refused, a model that is lent
  await open(ada);
  await ada.reload();
  await askBox(ada).waitFor();
  for (const title of ["Take out the bins", "Water the plants", "Fold the laundry"]) await ask(ada, `Add "${title}"`);
  await widget(ada).getByRole("button", { name: "Finish Take out the bins" }).click();
  await open(ada, "settings");
  const key = ada.locator("[data-connection]", { hasText: "House key" });
  await ada.getByLabel("Let this forge use House key").check();
  await key.and(ada.locator("[data-lent]")).waitFor();
  await ada.locator("[data-share-pick]").selectOption(await key.getAttribute("data-connection"));
  await ada.locator("[data-shared]:not([data-shared=''])").waitFor();
  const cy = await joins(await invite(ada, "participant"), "Cy");
  await cy.context().close();
  const bo = await joins(await invite(ada, "viewer"), "Bo");
  await askBox(bo).waitFor();
  await ask(bo, 'Add "Feed the cat"');
  await open(ada);
  await ada.locator("[data-asks] li").waitFor();

  await clip("stream", `${home}/${agentApp}`, async (page, ready) => {
    const box = stageOf(page).getByLabel("Ask the agent").filter({ visible: true });
    await box.waitFor();
    await ready();
    await type(box, "Show me how a chore gets done");
    await page.waitForTimeout(300);
    await stageOf(page).getByRole("button", { name: "Ask", exact: true }).click();
    const run = stageOf(page).locator("[data-run]").last();
    await run.and(stageOf(page).locator('[data-status="Done"]')).waitFor({ timeout: 45_000 });
    // The diagram and the live HTML are drawn in frames of their own, a moment after the words.
    await run.locator("iframe").first().waitFor();
    await page.waitForTimeout(1800);
  });

  // ---- Pictures: every screen, in the light and in the dark, on a desktop and on a phone
  for (const size of Object.keys(SIZES)) {
    for (const scheme of SCHEMES) {
      const { width, height } = SIZES[size].viewport;
      const page = await asAda({ ...SIZES[size], colorScheme: scheme });
      const shot = async (name, { whole } = {}) => {
        if (whole) {
          await page.evaluate(() => scrollTo(0, 0));
          // The whole of a page is taken by making the window as tall as the page, so that what sticks to an
          // edge stays there.
          await page.setViewportSize({ width, height: Math.min(2600, Math.max(height, await page.evaluate(() => document.documentElement.scrollHeight))) });
        }
        await settle(page);
        await page.screenshot({ path: join(out, `shot-${name}-${size}-${scheme}.png`) });
        if (whole) await page.setViewportSize({ width, height });
      };

      await page.goto(home);
      await widget(page).locator('li[data-chore="Fold the laundry"]').waitFor();
      await askBox(page).waitFor();
      await page.locator("[data-asks] li").waitFor();
      await shot("home", { whole: true });

      await menu(page);
      await shot("menu");
      await page.keyboard.press("Escape");

      await open(page, "settings");
      await page.locator("[data-connection][data-checked]").first().waitFor();
      await shot("settings", { whole: true });

      await open(page, "manage");
      await page.locator("[data-app-row]").first().waitFor();
      await page.locator('[data-template][data-state="installed"]').first().waitFor();
      await shot("manage", { whole: true });

      await page.getByLabel("Theme of this forge").selectOption({ label: BUILT_IN.ember.title });
      await open(page);
      await widget(page).locator('li[data-chore="Fold the laundry"]').waitFor();
      await shot("ember", { whole: true });
      await open(page, "manage");
      await page.getByLabel("Theme of this forge").selectOption({ label: BUILT_IN.graticule.title });

      await page.goto(`${home}/${agentApp}`);
      const reply = stageOf(page).locator('[data-run][data-status="Done"]').last();
      await reply.locator("iframe").first().waitFor();
      await settle(page, 1800);
      await shot("agent");

      await page.context().close();
      console.log(`ok  pictured ${size}, ${scheme}`);
    }
  }

  // ---- Two pictures of one part of a screen each
  const page = await asAda({ ...SIZES.desktop, colorScheme: "light" });
  await page.goto(`${home}/-/manage`);
  const look = page.locator('[data-manage="look"]');
  await look.locator("details.more > summary").click();
  await look.getByLabel("What it is called").fill("Faint");
  await look.getByLabel("Its values, as JSON").fill(JSON.stringify({ tokens: { "color-muted": "#b9c2cc", "color-accent": "#0a7a5a", "radius-md": "8px" } }));
  await look.getByRole("button", { name: "Keep it" }).click();
  await look.locator("li[data-theme]", { hasText: "Faint" }).waitFor();
  await page.getByLabel("Theme of this forge").selectOption({ label: "Faint" });
  await look.locator("[data-theme-hard]").waitFor();
  await look.locator("details.more > summary").click();
  await settle(page);
  await look.screenshot({ path: join(out, "shot-look-warning.png") });
  await page.getByLabel("Theme of this forge").selectOption({ label: BUILT_IN.graticule.title });
  await page.getByRole("button", { name: "Let go of Faint" }).click();

  await open(page, "settings");
  await page.getByLabel("What the agent is called").fill("My laptop's agent");
  await page.getByRole("button", { name: "Make a key" }).click();
  const snippet = page.getByLabel("MCP settings");
  await snippet.waitFor();
  const made = JSON.parse(await snippet.inputValue()).mcpServers.molten;
  secret(made.headers.Authorization);
  secret(made.headers.Authorization.replace(/^Bearer /, ""));
  const outside = page.locator("[data-connect]");
  await settle(page);
  // The key is a real one, of a stack that is gone a moment later. It is covered all the same.
  await outside.screenshot({ path: join(out, "shot-outside-agent.png"), mask: [outside.locator("[data-secret] input"), snippet], maskColor: "#8793a0" });
  await outside.locator("li").first().getByRole("button", { name: "Take back" }).click();
  await page.context().close();

  // ---- The page itself
  const html = render({ clips, address: new URL(made.url).pathname });
  for (const value of secrets) if (html.includes(value)) throw new Error("the page would have held something secret of the stack, and was not written");
  writeFileSync(join(out, "index.html"), html);
  console.log(`\nThe page is in ${out}`);
} catch (error) {
  // Never beside the page: a picture of a failure may show what the page must not.
  const kept = join(root, ".molten/page");
  mkdirSync(kept, { recursive: true });
  console.error(`\nWhat was open when it failed is in ${await record(kept, error).catch(() => "nothing: it could not be written")}`);
  throw error;
} finally {
  await stop();
  rmSync(scratch, { recursive: true, force: true });
}

// ---- What the page says

/** A picture that the reader may see in the light or the dark, as on a desktop or on a phone. */
function figure(name, caption) {
  const alt = caption.replace(/"/g, "&quot;");
  return `<figure class="shot" data-shot="${name}">
  <div class="pick" role="group" aria-label="Which picture">
    <button type="button" data-size="desktop">Desktop</button><button type="button" data-size="phone">Phone</button>
    <span></span>
    <button type="button" data-scheme="light">Light</button><button type="button" data-scheme="dark">Dark</button>
  </div>
  <a href="shot-${name}-desktop-light.png"><img src="shot-${name}-desktop-light.png" alt="${alt}" loading="lazy"></a>
  <figcaption>${caption}</figcaption>
</figure>`;
}
function single(file, caption, narrow = false) {
  return `<figure class="shot one${narrow ? " narrow" : ""}"><a href="${file}"><img src="${file}" alt="${caption.replace(/"/g, "&quot;")}" loading="lazy"></a><figcaption>${caption}</figcaption></figure>`;
}
function film(name, clip, caption) {
  return `<figure class="clip">
  <video controls muted playsinline preload="metadata" poster="clip-${name}.png" src="clip-${name}.webm#t=${clip.from},${clip.to}"></video>
  <figcaption>${caption}</figcaption>
</figure>`;
}
function steps(...items) {
  return `<ol class="try">${items.map((item) => `<li>${item}</li>`).join("")}</ol>`;
}

function render({ clips, address }) {
  const made = new Date().toISOString().slice(0, 10);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Molten: what is new, and how to try it</title>
<style>
  :root { color-scheme: light dark; --ink: light-dark(#14181d, #e8ecf1); --quiet: light-dark(#56616d, #a3adb8); --paper: light-dark(#fbfbfa, #15181c); --card: light-dark(#ffffff, #1d2126); --line: light-dark(#d9dde2, #333941); --mark: light-dark(#1f5fbf, #8ab4f8); }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--paper); color: var(--ink); font: 17px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 860px; margin: 0 auto; padding: 32px 20px 96px; }
  h1 { font-size: 1.9rem; line-height: 1.2; margin: 0 0 8px; }
  h2 { font-size: 1.4rem; line-height: 1.25; margin: 56px 0 8px; padding-top: 20px; border-top: 1px solid var(--line); }
  h3 { font-size: 1.05rem; margin: 28px 0 6px; }
  p { margin: 0 0 12px; }
  a { color: var(--mark); }
  .lead { color: var(--quiet); font-size: 1.05rem; }
  .small { color: var(--quiet); font-size: 0.9rem; }
  nav { display: flex; flex-wrap: wrap; gap: 6px 14px; margin: 20px 0 0; font-size: 0.95rem; }
  code { font: 0.9em ui-monospace, SFMono-Regular, Menlo, monospace; background: var(--card); border: 1px solid var(--line); border-radius: 4px; padding: 0 4px; }
  ol.try { margin: 0 0 14px; padding-left: 1.4em; }
  ol.try li { margin: 4px 0; }
  ol.try::before { content: "Try it"; display: block; margin-left: -1.4em; font-size: 0.8rem; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--quiet); }
  figure { margin: 18px 0 26px; }
  figure img, figure video { display: block; width: 100%; height: auto; border: 1px solid var(--line); border-radius: 8px; background: var(--card); }
  figure[data-size="phone"] img { width: min(100%, 320px); margin: 0 auto; }
  figure.narrow img { width: min(100%, 400px); }
  figcaption { color: var(--quiet); font-size: 0.9rem; margin-top: 6px; }
  .pick { display: flex; gap: 4px; margin-bottom: 6px; }
  .pick span { flex: 1; }
  .pick button { font: inherit; font-size: 0.8rem; color: var(--quiet); background: none; border: 1px solid var(--line); border-radius: 6px; padding: 2px 9px; cursor: pointer; }
  .pick button[aria-pressed="true"] { color: var(--ink); background: var(--card); border-color: var(--quiet); }
</style>
<script src="/_annotations/annotate.js" defer></script>
</head>
<body>
<main>
<h1>Molten: what is new, and how to try it</h1>
<p class="lead">What a person can do in Molten now, with the steps to try each thing on the live site. The pictures and recordings are of the real screens, taken from a throwaway install with a stand-in for the model, so the people, chores and model names in them are made up.</p>
<p class="small">Made ${made}. Select any text to leave a comment.</p>
<nav><a href="#forges">Forges</a><a href="#agent">Agent app</a><a href="#models">Models</a><a href="#catalog">Catalog and slots</a><a href="#themes">Themes</a><a href="#outside">Outside agents</a></nav>

<h2 id="forges">Forges</h2>
<p>What used to be called a place is now a <strong>forge</strong>: a group of people and the apps they share. The word changed everywhere, and so did the addresses. Your places came over as forges with the same people, roles and apps. Old conversations with the agent, open invites, device links and agent keys were not carried over.</p>
<p>A new forge comes with the Agent app already in it, at the foot of every screen. Home shows who is here, each app's widget, the apps, and anything an agent was not allowed to do that is waiting for a yes from somebody who may do it.</p>
${steps(
    "Open the site. The name of your forge is in the bar at the top.",
    "Open the menu behind your name, type a name under <em>A new forge</em> and press <em>Make it</em>. You land in it, and a few seconds later the box to ask the agent appears at the foot.",
    "With two forges, the name in the bar becomes a picker. Switch back with it.",
  )}
${figure("home", "Home in a forge: a move waiting for a yes, the people, a widget, the apps, and the Agent app's box at the foot.")}

<h2 id="agent">Agent app</h2>
<p>The agent is no longer part of Molten's own screen. It is an app like any other, called Agent, and its box at the foot of each screen is one of its pages. Ask there for something quick, or open the app for whole conversations.</p>
<h3>Ask it to build something</h3>
${steps(
    "On Home, type <em>Build us a chores app</em> into the box at the foot and press <em>Ask</em>.",
    "The answer opens above the box and lists each thing the agent did. The new app shows up on Home while it is being built, with its widget.",
    "Open any app and ask from there. The agent is told which app you are looking at, so \u201cthis\u201d and \u201chere\u201d mean that app.",
  )}
${film("build", clips.build, "Asking for an app from Home. It lands under Apps, and its widget under At a glance.")}
<h3>Conversations, as they are written</h3>
<p>The Agent app keeps your conversations in a list on the left. An answer appears while the model writes it. Besides plain text it can hold headings, tables and code, a diagram, a drawing, a small piece of live HTML that you can press, and a card that opens one of the forge's apps. Under each answer is the model that wrote it and what it used.</p>
${steps(
    "On Home, press <em>Open</em> on the Agent tile (or <em>Open</em> beside the box at the foot).",
    "Ask for something with a shape, such as <em>Draw how a chore gets done as a diagram, and give me a table of this week's chores</em>.",
    "Start another conversation with <em>New</em>. The earlier one stays in the list.",
  )}
${film("stream", clips.stream, "An answer arriving in the Agent app: text first, then a diagram, a table and a piece of live HTML.")}
${figure("agent", "The Agent app with a finished answer.")}
<h3>Sharing a conversation: the owner pays</h3>
<p>A conversation belongs to whoever started it. The owner can let other people of the forge read it, and can let some of them ask in it too. Everything asked in a shared conversation is paid for by the owner's model connection, whoever asks. What the agent may do is still decided by who asked: somebody who may only look cannot have the agent change things, even in your conversation.</p>
${steps(
    "Open a conversation of yours in the Agent app and use the sharing control at its top to pick people.",
    "Have one of them open the Agent app: the conversation is in their list, marked as yours.",
  )}
<p class="small">There is no picture of sharing here: that part of the Agent app was being reworked when this page was made.</p>

<h2 id="models">Models</h2>
<p>Each person connects their own model, per forge, under Settings. The line at the top of Settings always says what would pay for your next run here.</p>
<h3>A model by API key</h3>
<p>The key is sealed inside your browser for the runner alone before it is sent. Molten's records never hold it in a form that can be read back, and the field is emptied as soon as you press Connect. The runner tries the connection straight away and says whether it works.</p>
${steps(
    "Open the menu behind your name and choose <em>Settings</em>.",
    "Under <em>Connect a model</em>, pick a provider (OpenAI, Anthropic or OpenRouter fill in their address), give it a name, a model and your key, and press <em>Connect</em>.",
    "It appears under <em>Your connections</em> as <em>Being tried</em>, then <em>Works</em>. Pick another model from the list the provider offers, if you like.",
    "Go Home and ask the agent something. Its answer names the model that wrote it.",
  )}
${film("connect", clips.connect, "Connecting a model. The key field shows dots, and is empty again once it is sent.")}
<h3>Claude Code on the host's sign-in</h3>
<p>As the owner of the install, you are also offered <em>Claude Code</em> as a kind of connection. It runs Claude Code on the machine Molten runs on, with that machine's own sign-in, so it takes no key. It gets none of Claude Code's own tools, settings or memory: only Molten's. Nobody else is offered it.</p>
${steps(
    "In Settings, under <em>Connect a model</em>, press <em>Claude Code</em> under <em>Kind</em>, then <em>Connect</em>.",
    "Invite somebody and have them open Settings: they see no such kind.",
  )}
<h3>Who pays</h3>
<p>Your own connection pays for what you ask. Somebody with no connection is told so and cannot ask, unless the forge has a shared one: the owner of a connection ticks <em>Let this forge use it</em>, and an admin then picks it as the forge's shared connection. In a shared conversation, the owner of the conversation pays.</p>
${steps(
    "In Settings, tick <em>Let this forge use it</em> on a connection of yours.",
    "Under <em>Shared with this forge</em>, pick it. People here without a connection of their own can now ask, on you.",
  )}
${figure("settings", "Settings: what pays for your next run, your connections, connecting a model, what the forge shares, and keys for agents of your own.")}

<h2 id="catalog">Catalog and slots</h2>
<p>Admins have a screen of their own, <em>Manage this forge</em>: invites, people and roles, the forge's apps, the catalog, what fills the shell, and the look.</p>
<p>The <strong>catalog</strong> lists apps that a forge can have a copy of: Agent, Chores and Palette for now. A copy is the forge's own, and its agent can change it without touching anybody else's. An app whose agent wants to work in every app of the forge says so, and is not installed until you tick the box that agrees to it.</p>
<p><strong>Slots</strong> are the parts of the screen that the forge hands to an app. <em>Ask</em> is the strip at the foot of every screen, which the Agent app fills unless you say otherwise. <em>Home</em> replaces the people, widgets and apps of the home screen with a page of an app.</p>
${steps(
    "Open the menu behind your name and choose <em>Manage this forge</em>.",
    "Under <em>Install an app</em>, press <em>Install</em> on Chores. It shows as <em>Being installed</em>, then <em>Installed</em>, and is on Home.",
    "Under <em>Apps</em>, untick <em>Its agent acts forge-wide</em> for Agent, reload, and ask it to build an app: it cannot. Tick it again.",
    "Under <em>What fills the shell</em>, set <em>Ask</em> to <em>Nothing</em>. The strip at the foot is gone, and Home tells admins where to put one back. Set it back to <em>Agent: Ask</em>.",
  )}
${figure("manage", "Manage this forge.")}

<h2 id="themes">Themes</h2>
<p>How Molten looks is data: a named set of colours, type, spacing and shape that the bar, every screen and every app's page are drawn from at once. Two come with it, Graticule (the default) and Ember. The corner marks that framed every panel in Graticule are gone.</p>
<p>A theme can only hold plain values of the right kind: a colour, a size within limits, a font from a fixed list. It cannot load anything from an address or carry CSS. A theme whose colours are hard to tell apart is no longer refused: it is used, and the picker says which pairs are hard to read.</p>
${steps(
    "Open the menu behind your name. <em>Light or dark</em> and <em>Theme for you</em> change it for you alone, in this forge.",
    "As an admin, open <em>Manage this forge</em> and pick Ember under <em>Look</em>. Everybody's open screens change without a reload.",
    "Under <em>Look</em>, open <em>Write a theme</em>, name it, and paste <code>{ \"tokens\": { \"color-muted\": \"#b9c2cc\", \"radius-md\": \"8px\" } }</code>. Keep it and pick it: it is on, with a warning under the picker.",
  )}
${figure("ember", "The same forge in Ember.")}
${figure("menu", "The menu behind your name: Settings, Manage, your name here, light or dark, and a theme for you.")}
${single("shot-look-warning.png", "A theme that is hard to read in places is used, and says where.", true)}

<h2 id="outside">Outside agents</h2>
<p>An agent that runs somewhere else, such as Claude Code on your laptop, can use and change the apps of a forge with a key that you give it. It acts as you, with the role you have at that moment, and only in the apps that were in the forge when the key was made. Take the key back, or leave the forge, and its next call is refused.</p>
${steps(
    "Open <em>Settings</em> and scroll to <em>Agents from outside</em>.",
    "Name the agent and press <em>Make a key</em>. You are shown the address, the key (once), and settings to paste into an MCP client.",
    "Paste the settings into the agent and ask it to list the chores. Then press <em>Take back</em> beside the key and ask again: it is refused.",
  )}
${single("shot-outside-agent.png", "A key for an agent of your own. The key and the settings to paste are covered here; on your screen they are shown once.")}
<p class="small">The address is <code>${address}</code> on the site for now. That is about to change: outside agents will talk to the MCP connector directly, with a different credential, and this part of Settings will change with it.</p>
</main>
<script>
// Each picture is shown as the reader's own device would see it, until they pick otherwise.
const picked = { size: matchMedia("(max-width: 640px)").matches ? "phone" : "desktop", scheme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light" };
function show() {
  for (const figure of document.querySelectorAll("figure[data-shot]")) {
    const file = "shot-" + figure.dataset.shot + "-" + picked.size + "-" + picked.scheme + ".png";
    figure.dataset.size = picked.size;
    figure.querySelector("img").src = file;
    figure.querySelector("a").href = file;
    for (const button of figure.querySelectorAll("button")) button.setAttribute("aria-pressed", String((button.dataset.size ?? button.dataset.scheme) === (button.dataset.size ? picked.size : picked.scheme)));
  }
}
document.addEventListener("click", (event) => {
  const button = event.target.closest(".pick button");
  if (!button) return;
  Object.assign(picked, button.dataset);
  show();
});
show();
</script>
</body>
</html>
`;
}
