// What the end-to-end scripts share: a stack of their own with the stand-in
// for the model, apps put on it from outside, and the few things a person does on every screen.
//
// A new forge gets the Agent app (`apps/agent`) in its chat slot from the steward, so that is what is written to through
// here. It is driven only by what its page promises anyone: the label of its box, its Send button, `data-run` and
// `data-status` on a run, `data-outcome` on a step, and `role="status"` on what it says when no provider is
// connected. What else that app does is checked by its own `apps/agent/e2e.mjs`.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { chromium } from "playwright";
import { OUTBOUND } from "../cli/install.mjs";
import { startStack } from "../scripts/dev.mjs";
import { compile } from "../shell/js/theme.js";
import { atNode, OWN_AT_GATEWAY, OWN_AT_NODE } from "../system/address.mjs";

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
 * listens there already, since the stack would otherwise start half and fail somewhere less clear. `templates`
 * are folders that the catalog offers besides the apps that come with Molten, each as `apps/<name>` is, and
 * `harness` is another stand-in for the model than `stub-harness.mjs`. `reaches` are addresses that this stack lists as ones
 * its apps and model connections may reach, for a stand-in on this machine.
 */
export async function start(port, { templates = [], harness = join(here, "stub-harness.mjs"), reaches = [] } = {}) {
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
    // The steward offers every folder of one folder, so the apps that come with Molten and the extra ones are
    // put side by side in one of this stack's own.
    const offered = join(dir, "templates");
    cpSync(join(root, "apps"), offered, { recursive: true });
    for (const folder of templates) cpSync(folder, join(offered, basename(folder)), { recursive: true });
    mkdirSync(join(dir, "data"), { mode: 0o700 });
    writeFileSync(join(dir, "data", OUTBOUND), reaches.map((address) => `${address}\n`).join(""));
    stack = await startStack({ dataDir: join(dir, "data"), port, harness, templates: offered });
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
    get stack() { return stack; }, browser, stop, node,
    /** Stop the stack and start it again on the same records, with `between` done while nothing runs. */
    async restart(between) {
      await stack.stop();
      await between?.();
      stack = await startStack({ dataDir: join(dir, "data"), port, harness, templates: join(dir, "templates") });
    },
    /** Where this stack keeps its records and keys, for a command that is run beside it. */
    data: join(dir, "data"),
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
     * Put an app in a forge as an agent of the owner's own would, from outside: its source, under `name` if another
     * than its own is given, its main page, and its named pages as `{ name, title, kind, html }`. The forge has it a
     * moment later by itself. Answers with the app's name.
     */
    async deploy({ forge, source, name, main, pages = [] }) {
      const builder = stack.builderToken(forge);
      const app = name ?? source.match(/@temper\.automaton\(name: "([^"]+)"/)[1];
      const at = atNode(forge, app);
      fine(await node(builder, "POST", `/tenants/${forge}/automatons`, source.replace(/(@temper\.automaton\(name: ")[^"]+/, `$1${app}`)), "the node did not take the app");
      const html = { "Content-Type": "text/html; charset=utf-8" };
      if (main) fine(await node(builder, "POST", `${at}/surface`, main, html), "the node did not take the app's page");
      for (const page of pages) {
        const query = new URLSearchParams({ title: page.title ?? "", kind: page.kind ?? "page" });
        fine(await node(builder, "POST", `${at}/surfaces/${page.name}?${query}`, page.html, html), `the node did not take the page ${page.name}`);
      }
      return app;
    },
    /** A move on one of Molten's own records as the steward, which is who lists templates and reports installs. */
    asSteward: async (record, id, move, input) => fine(await node(stack.token({ subject: "molten-steward", roles: ["steward"] }), "POST", `${OWN_AT_NODE}/${record}('${id}')/App.${move}`, input), `the steward's ${move} was refused`),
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
/** The id of the forge that is open. */
export const forgeIn = (page) => hashOf(page).split("/")[2];

/**
 * Go to a screen of the shell's own in the forge that is open: `""` for home, `settings` or `manage`. Manage has
 * parts, each at an address of its own: `part` is `people`, `apps`, `look` or `secrets`. A script that names none
 * gets every part on one screen (`/-/manage/all`), so that it finds whatever it looks for; what a person gets at
 * the bare address is the first part, which is `open(page, "manage", "people")`.
 */
export async function open(page, screen = "", part = "") {
  const to = `#/f/${forgeIn(page)}${screen ? `/-/${screen}` : ""}${screen === "manage" ? `/${part || "all"}` : ""}`;
  if (hashOf(page) !== to) await page.evaluate((hash) => { location.hash = hash; }, to);
  await page.locator(screen === "manage" ? `main[data-screen="manage"][data-section="${part}"]` : screen ? `main[data-screen="${screen}"]` : "main.home:not([data-screen])").waitFor();
}

/** The menu behind a person's own name, open. */
export async function menu(page) {
  const sheet = page.locator(".menu .sheet");
  if (!(await sheet.isVisible())) await page.locator(".menu > summary").click();
  await sheet.waitFor();
  return sheet;
}

/**
 * Wait for the screen of somebody who is in no forge, with no forge's screen behind it. The screen
 * says what happened (`data-nowhere`): `why` is "left", "removed" or "new", or nothing for any of them.
 */
export async function noForge(page, why = "") {
  await page.locator(why ? `main[data-nowhere="${why}"]` : "main[data-nowhere]").waitFor();
  await page.waitForFunction(() => !document.querySelector("main.home, main.stage, main[data-screen], main.card-screen form:not([data-ways-in])"));
}

/** Whether something is on the part of the page that shows now, all of it. */
export const inView = (locator) => locator.evaluate((el) => {
  const box = el.getBoundingClientRect();
  return box.height > 0 && box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth;
});

/** The page in the chat slot. */
export const chatBar = (page) => page.frameLocator("[data-slot-chat] iframe");

/** The box that is written in, once whatever fills the chat slot offers one: it does not without a provider. */
export const chatBox = (page) => chatBar(page).getByLabel("Message the agent").filter({ visible: true });

/** What the page in the chat slot says when nothing would pay for a run. It has a button that leads to Settings. */
export const noProvider = (page) => chatBar(page).getByRole("status").filter({ visible: true });

/** Write to the agent through whatever fills the chat slot, and wait for the run to end. Answers with the run. */
export async function chat(page, text) {
  const run = await sent(page, text);
  await run.and(chatBar(page).locator('[data-status="Done"], [data-status="Failed"]')).waitFor({ timeout: 45_000 });
  return run;
}

/** Send, and answer with the run as soon as it is there, while it may still be running. */
export async function sent(page, text) {
  const box = chatBar(page);
  const runs = box.locator("[data-run]");
  // The same thing may have been written before, so the run is the one that was not there.
  const were = await runs.evaluateAll((all) => all.map((node) => node.dataset.run));
  await chatBox(page).fill(text);
  await box.getByRole("button", { name: "Send", exact: true }).click();
  const run = box.locator(`[data-run]${were.map((id) => `:not([data-run="${id}"])`).join("")}`).last();
  await run.waitFor();
  return box.locator(`[data-run="${await run.getAttribute("data-run")}"]`);
}

/** The steps of a run that came out one way: `ok`, `refused` or `failed`. */
export const steps = (run, outcome) => run.locator(`[data-outcome="${outcome}"]`);

/**
 * Have a person give an agent of their own a key, under Settings. Answers with a way to make one tool call as that
 * agent, from outside: `(tool, args) => { status, ok, text }`.
 *
 * This is the one place that knows how an agent from outside reaches Molten. It reads the address and the
 * credential from what the screen hands the person to paste into an MCP client, and posts to it.
 */
export async function outsideAgent(page, name) {
  await open(page, "settings");
  await page.getByLabel("What the agent is called").fill(name);
  return handed(page, () => page.getByRole("button", { name: "Make a key" }).click());
}

/** Do what has the screen hand over a key, and answer with a way to call tools with what it handed over. */
async function handed(page, act) {
  const snippet = page.getByLabel("MCP settings");
  const was = (await snippet.count()) > 0 ? await snippet.inputValue() : "";
  await act();
  for (let i = 0; i < 150 && ((await snippet.count()) === 0 || (await snippet.inputValue()) === was); i++) await new Promise((r) => setTimeout(r, 100));
  const { url, headers } = JSON.parse(await snippet.inputValue()).mcpServers.molten;
  let calls = 0;
  const call = async (tool, args) => {
    const answer = await fetch(url, { method: "POST", headers: { ...headers, "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++calls, method: "tools/call", params: { name: tool, arguments: args } }) });
    const said = await answer.json().catch(() => null);
    return { status: answer.status, ok: answer.ok && said?.result?.isError !== true, text: said?.result?.content?.map((c) => c.text).join("\n") ?? JSON.stringify(said) };
  };
  /** The same agent as MCP's own client, which starts as a real one does. */
  call.client = async () => {
    const client = new Client({ name: "check", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }));
    return client;
  };
  call.address = url;
  return call;
}

/**
 * Have a person ask for a key for the whole forge, under Settings. An admin is asked whether to approve it
 * themselves, and these pages say yes to what they are asked. Answers with the key's row there.
 */
export async function askForgeKey(page, name) {
  await open(page, "settings");
  await page.getByLabel("What the agent is called").fill(name);
  await page.locator("[data-connect]").getByRole("checkbox").check();
  await page.getByRole("button", { name: "Make a key" }).click();
  const row = page.locator("[data-connect] [data-key]", { hasText: name });
  await row.waitFor();
  return row;
}

/** The agent of a key for the whole forge that was approved, as `outsideAgent` answers for a key for some apps. */
export async function forgeAgent(page, name) {
  await open(page, "settings");
  const row = page.locator('[data-connect] [data-key][data-key-state="approved"]', { hasText: name });
  return handed(page, () => row.getByRole("button", { name: "Show the key" }).click());
}

/** Have an admin make an invite link for a role. */
export async function invite(admin, role) {
  await open(admin, "manage", "people");
  await admin.getByLabel("They come in as").selectOption(role);
  // A link from before may still be shown: the new one is the one that is not it.
  const shown = admin.locator('[data-manage="invites"] .link input');
  const before = (await shown.count()) > 0 ? await shown.inputValue() : "";
  await admin.getByRole("button", { name: "Make a link" }).click();
  for (const end = Date.now() + 15_000; ;) {
    const now = (await shown.count()) > 0 ? await shown.inputValue().catch(() => "") : "";
    if (now && now !== before) return now;
    if (Date.now() > end) throw new Error("no new invite link was shown");
    await new Promise((done) => setTimeout(done, 50));
  }
}

/** One of the ways to connect a model under Settings, open: `key`, `plan` or `program`. */
export async function wayToConnect(page, way) {
  await open(page, "settings");
  const at = page.locator(`[data-models="add"] [data-way="${way}"]`);
  const line = at.locator("button[aria-expanded]");
  if ((await line.getAttribute("aria-expanded")) !== "true") await line.click();
  await at.locator(".way-body").waitFor();
  return at;
}

/**
 * Connect a model with a key under Settings, as a person does, and wait until the runner tried it. `url` is a
 * provider that the form does not know, which speaks as OpenAI does. Without one it is a known
 * provider, which the stand-in for the harness calls none of. `provider` is a known one as it is.
 */
export async function connectModel(page, { title, model, key, url, provider, decide }) {
  const add = await wayToConnect(page, "key");
  await add.getByLabel("Provider").selectOption(url ? "custom" : provider ?? "openrouter");
  if (url) {
    await add.getByLabel("Address").fill(url);
    await add.getByLabel("It speaks").selectOption("openai-completions");
  } else if (decide) await add.locator("details.more summary").click();
  await add.getByLabel("What to call it").fill(title);
  await add.getByLabel("Model", { exact: true }).fill(model);
  await add.getByLabel("Key", { exact: true }).fill(key);
  if (decide) {
    if (url) await add.locator("details.more summary").click();
    await add.getByLabel("Questions from apps are answered by").selectOption(decide);
  }
  await add.getByRole("button", { name: "Connect" }).click();
  const row = page.locator("[data-connection]", { hasText: title });
  await row.and(page.locator('[data-checked="ok"], [data-checked="no"]')).waitFor();
  return row;
}

// ---- What a person has on screen

export const pageOf = (page) => page.frameLocator("main.stage iframe");
export const openApp = async (page, app = "chores") => {
  await open(page);
  await page.locator(`[data-app="${app}"]`).getByRole("link", { name: "Open" }).click();
};
/** The frame of a page that a person has on screen, to run something in as that page. */
export const frameOf = async (page, selector) => (await page.locator(selector).elementHandle()).contentFrame();
export const stage = (page) => frameOf(page, "main.stage iframe");

export async function until(what, look, ms = 15_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** The colour a theme has for something, as a browser says a colour. */
export const shade = (theme, scheme, name) => {
  const hex = compile(theme)[scheme][name];
  return `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
};
/** Wait until a page's frame, or the shell around it, is drawn with what a theme says. */
export async function wears(what, where, theme, scheme) {
  const read = () => where.locator("body").evaluate((body) => `${getComputedStyle(body).color} ${getComputedStyle(body).fontFamily.split(",")[0].replaceAll('"', "")}`);
  const want = `${shade(theme, scheme, "color-text")} ${compile(theme)[scheme]["font-body"].split(",")[0].replaceAll('"', "")}`;
  for (let i = 0; i < 100 && (await read()) !== want; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(await read(), want, what);
}

/** Read one of Molten's own records with the sign-in of a page's browser, or make a move on it with `input`. */
export const own = (page, path, input) => page.evaluate(async ([url, input]) => {
  const { token } = await (await fetch("/auth/session", { method: "POST" })).json();
  const answer = await fetch(url, { method: input ? "POST" : "GET", headers: { Authorization: `Bearer ${token}`, ...(input ? { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() } : {}) }, body: input && JSON.stringify(input) });
  return { status: answer.status, text: await answer.text() };
}, [`${OWN_AT_GATEWAY}/tdata/${path}`, input]);
/** A forge as somebody in it reads it. */
export const forgeOf = async (page, id) => JSON.parse((await own(page, `Forge('${id}')`)).text).fields;

/** Install these apps from the catalog, on Manage's Apps: each is asked for before the next, and then all are there. */
export async function installs(page, apps) {
  const row = (app, state) => page.locator(`[data-template="${app}"]${state}`);
  try {
    for (const app of apps) {
      await row(app, "").getByRole("button", { name: /^Install / }).click();
      await row(app, ':not([data-state="offered"])').waitFor();
    }
    for (const app of apps) await row(app, '[data-state="installed"]').waitFor();
  } catch (error) {
    throw new Error(`${error.message}\nThe catalog says: ${await page.locator('[data-manage="catalog"]').innerText().catch(String)}`);
  }
}
