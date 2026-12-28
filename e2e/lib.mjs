// What the end-to-end check and the pictures share: a stack of their own, apps put on it from outside, and the
// few things a person does on every screen.
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { SYSTEM, startStack } from "../scripts/dev.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const root = resolve(here, "..");
export const file = (path) => readFileSync(join(root, path), "utf8");
const code = () => randomBytes(12).toString("hex");

const listening = (port) => new Promise((done) => {
  const socket = connect({ port, host: "127.0.0.1" });
  socket.once("connect", () => { socket.destroy(); done(true); });
  socket.once("error", () => done(false));
});

/**
 * A stack on `port` and the three after it, with the stand-in for the model, and a browser. Says so if something
 * listens there already, since the stack would otherwise start half and fail somewhere less clear.
 */
export async function start(port) {
  for (let p = port; p < port + 4; p++) if (await listening(p)) throw new Error(`something listens on 127.0.0.1:${p} already, and this needs ${port} to ${port + 3}`);
  const dir = mkdtempSync(join(tmpdir(), "molten-e2e-"));
  let stack, browser;
  const people = []; // every page that was opened, with a name to tell them apart by
  const stop = async () => {
    await browser?.close().catch(() => {});
    await stack?.stop();
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    stack = await startStack({ dataDir: dir, port, harness: join(here, "stub-harness.mjs") });
    browser = await chromium.launch();
  } catch (error) {
    await stop();
    throw error;
  }

  /** One request to the node itself, which listens on this machine alone. */
  async function node(token, method, path, body, headers = {}) {
    const answer = await fetch(`${stack.url.node}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(method === "POST" ? { "Idempotency-Key": code() } : {}), ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    return { status: answer.status, body: await answer.json().catch(() => null) };
  }
  const fine = (answer, what) => {
    if (answer.status !== 200) throw new Error(`${what}: ${answer.status} ${JSON.stringify(answer.body)}`);
    return answer.body;
  };

  return {
    stack, browser, stop, node,
    /**
     * When something failed: a picture of every page that is open and what each threw or logged as an error, into
     * `dir`, so that a failure that comes once in many runs can be read afterwards.
     */
    async record(dir, error) {
      const lines = [String(error?.stack ?? error), ""];
      for (const [i, page] of people.entries()) {
        if (page.isClosed()) continue;
        const name = `failure-${i}`;
        lines.push(`${name}: ${page.url()}`, ...page.failures.map((f) => `  threw ${f}`), ...page.complaints.map((c) => `  ${c}`));
        await page.screenshot({ path: join(dir, `${name}.png`), fullPage: true }).catch((why) => lines.push(`  no picture: ${why.message}`));
      }
      writeFileSync(join(dir, "failure.txt"), `${lines.join("\n")}\n`);
      return join(dir, "failure.txt");
    },
    /**
     * Put an app on the node as an agent of the owner's own would, from outside any forge: its source under
     * `name`, its main page, and its named pages as `{ name, title, kind, html }`.
     */
    async deploy({ source, name, main, pages = [] }) {
      const builder = stack.builderToken();
      fine(await node(builder, "POST", "/automatons", name ? source.replace(/(@temper\.automaton\(name: ")[^"]+/, `$1${name}`) : source), "the node did not take the app");
      const app = name ?? source.match(/@temper\.automaton\(name: "([^"]+)"/)[1];
      const html = { "Content-Type": "text/html; charset=utf-8" };
      if (main) fine(await node(builder, "POST", `/automatons/${app}/surface`, main, html), "the node did not take the app's page");
      for (const page of pages) {
        const query = new URLSearchParams({ title: page.title ?? "", kind: page.kind ?? "page" });
        fine(await node(builder, "POST", `/automatons/${app}/surfaces/${page.name}?${query}`, page.html, html), `the node did not take the page ${page.name}`);
      }
      return app;
    },
    /** A move on one of Molten's own records as the steward, which is who lists templates and reports installs. */
    asSteward: async (record, id, move, input) => fine(await node(stack.token({ subject: "molten-steward", roles: ["steward"] }), "POST", `/automatons/${SYSTEM}/${record}('${id}')/App.${move}`, input), `the steward's ${move} was refused`),
    /** A browser of somebody's own. Anything a page throws fails whatever is waited for next. */
    async person(options = {}) {
      const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, ...options });
      const page = await context.newPage();
      page.failures = [];
      page.complaints = [];
      page.on("pageerror", (error) => page.failures.push(error));
      page.on("console", (message) => { if (message.type() === "error") page.complaints.push(message.text()); });
      people.push(page);
      page.on("dialog", (dialog) => dialog.accept());
      page.setDefaultTimeout(15_000);
      return page;
    },
  };
}

// ---- What a person does on a screen

const hashOf = (page) => new URL(page.url()).hash;
const forgeIn = (page) => hashOf(page).split("/")[2];

/** Go to a screen of the shell's own in the forge that is open: `""` for home, `settings` or `manage`. */
export async function open(page, screen = "") {
  const to = `#/f/${forgeIn(page)}${screen ? `/-/${screen}` : ""}`;
  if (hashOf(page) !== to) await page.evaluate((hash) => { location.hash = hash; }, to);
  await page.locator(screen ? `main[data-screen="${screen}"]` : "main.home:not([data-screen])").waitFor();
}

/** The menu behind a person's own name, open. */
export async function menu(page) {
  const sheet = page.locator(".menu .sheet");
  if (!(await sheet.isVisible())) await page.getByLabel("You", { exact: true }).click();
  await sheet.waitFor();
  return sheet;
}

/** The page in the ask slot. */
export const asking = (page) => page.frameLocator("[data-slot-ask] iframe");

/** Ask the agent through whatever fills the ask slot, and wait for the run to end. Answers with the run. */
export async function ask(page, text) {
  const run = await asked(page, text);
  await run.and(asking(page).locator('[data-status="Done"], [data-status="Failed"]')).waitFor({ timeout: 45_000 });
  return run;
}

/** Ask, and answer with the run as soon as it is there, while it may still be running. */
export async function asked(page, text) {
  const box = asking(page);
  const runs = box.locator("li[data-run]");
  // The same thing may have been asked before, so the run is the one that was not there.
  const were = await runs.evaluateAll((all) => all.map((li) => li.dataset.run));
  await box.getByLabel("Ask the agent").fill(text);
  await box.getByRole("button", { name: "Ask", exact: true }).click();
  const run = box.locator(`li[data-run]${were.map((id) => `:not([data-run="${id}"])`).join("")}`).last();
  await run.waitFor();
  return box.locator(`li[data-run="${await run.getAttribute("data-run")}"]`);
}

/** Have an admin make an invite link for a role. */
export async function invite(admin, role) {
  await open(admin, "manage");
  await admin.getByLabel("They come in as").selectOption(role);
  await admin.getByRole("button", { name: "Make a link" }).click();
  return admin.locator('[data-manage="invites"] .link input').inputValue();
}

/** Set up a model by API in the settings that are open, as a person does, and wait until the runner tried it. */
export async function connectModel(page, { title, model, key }) {
  await open(page, "settings");
  const add = page.locator('[data-models="add"]');
  await add.getByLabel("What to call it").fill(title);
  await add.getByLabel("Model", { exact: true }).fill(model);
  await add.getByLabel("Key", { exact: true }).fill(key);
  await add.getByRole("button", { name: "Connect" }).click();
  const row = page.locator("[data-connection]", { hasText: title });
  await row.and(page.locator('[data-checked="ok"], [data-checked="no"]')).waitFor();
  return row;
}
