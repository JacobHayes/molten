// Whether real models get Molten's primitives right from what they are told (`runner/guide.md`,
// `runner/building.md`, the sentences about apps in `runner/runner.mjs`): asking people through Requests,
// decide on a page, a file kept as a blob, an automation, and what the language refuses. It is not part of
// `mise run e2e`: it asks real models, which costs money, and what they build is judged by using it, partly by hand.
//
//   node e2e/guide-check.mjs up                        a stack on MOLTEN_PORT (18030) until it is stopped, with
//                                                      Ada as its owner. Start it anew for each round, or name
//                                                      another forge: an app that was built has its name there for
//                                                      good. `up again` goes on with what the last one kept
//   node e2e/guide-check.mjs ask <model> <case|text> [forge]
//                                                      ask as Ada in a forge of the run's own (Agent, Requests,
//                                                      Files, Automations, Triage, and Bo as a second person) and
//                                                      in a thread of its own, and wait: how it went, how long,
//                                                      its steps, and the apps it made, whose sources and pages
//                                                      are written under the check's folder
//   node e2e/guide-check.mjs round <model> [case...]   every case, or those named, at once
//   node e2e/guide-check.mjs look <forge> <app> [script.mjs] [args...]
//                                                      open the app's page in a browser as Ada: what it threw or
//                                                      logged as an error, what it says, and a picture. The script
//                                                      has a default export `async ({ frame, page, api, ... }) => {}`
//                                                      that uses the page: `e2e/fixtures/guide-check/` has some
//   node e2e/guide-check.mjs api <forge> <GET|POST> <app>/<path> [json]
//                                                      one request to the node about an app of a forge, or about
//                                                      `molten_system`
//   node e2e/guide-check.mjs records <forge> <app> <Record>
//                                                      every record of a type
//   node e2e/guide-check.mjs prefer <forge> <model>    which connection answers Ada there, decide calls included:
//                                                      `standin` tries what was built with decide and asks no model
//
// `<model>` is `haiku` (anthropic/claude-haiku-4.5 through OpenRouter, a model by API) or `claude` (Claude Code
// wrapped, on this machine's own sign-in, with the model that MOLTEN_GUIDE_CLAUDE names, if it is set). `standin`
// is no model but `decide-standin.mjs`, on the port after the stack's four or MOLTEN_GUIDE_STANDIN, for `prefer`
// alone. `<case>` is one of CASES below. A forge is named after its case and model, as in `reqh`. MOLTEN_AS makes a request as
// somebody else than Ada: `p-bo` is Bo, a participant.
//
// MOLTEN_GUIDE_CHECK is the check's folder (the data, what was built, pictures), `molten-guide-check` under the
// temporary folder if not given. Only the connection of the model that is asked is made, so `claude` calls no
// provider by API. For `haiku` the OpenRouter key is read from the file MOLTEN_OPENROUTER_ENV names
// (~/.config/codemap/openrouter.env if not given), sealed into the connection, and written nowhere.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mint, OUTBOUND } from "../cli/install.mjs";
import { seal } from "../runner/sealing.mjs";
import { SYSTEM, startStack } from "../scripts/dev.mjs";
import { atNode, tenantOf } from "../system/address.mjs";
import { standIn } from "./decide-standin.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dir = resolve(process.env.MOLTEN_GUIDE_CHECK ?? join(tmpdir(), "molten-guide-check"));
const dataDir = join(dir, "data");
const port = Number(process.env.MOLTEN_PORT ?? 18030);
const standInPort = Number(process.env.MOLTEN_GUIDE_STANDIN ?? port + 4);
const url = { gateway: `http://127.0.0.1:${port}`, node: `http://127.0.0.1:${port + 1}` };
const ADA = "p-ada";
/** Where Ada is, for the page's clock and what the agent is told of it. */
const ZONE = "Europe/Berlin";
const TEMPLATES = ["requests", "files", "automations", "triage"];
const code = () => randomBytes(12).toString("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** What a person would say, with no word of how. */
export const CASES = {
  requests: "Make me a bills app. Anyone can add a bill with who it's for and how much, but before a bill is paid somebody else in the house has to approve it.",
  decide: "I'd like a suggestions box for the house. When someone drops in a suggestion it should work out by itself whether it's urgent or not and mark it.",
  file: "Build a recipes app where each recipe has a name, what goes in it, and a photo of the dish that we can upload.",
  // What tempts to put texts together in a move, to share a helper that changes the record, and to work out a timer's wait.
  loans: "Make an app for lending our things to each other. You say what you borrow and for how many days, and once those days are over it should turn overdue by itself. Bringing it back or borrowing it for some days longer should be easy. And each thing keeps a history, with a line for everything that happened to it, like 'borrowed for 3 days' or 'brought back, a scratch on the lid'.",
  automation: "Make a simple chores list, and have it add a 'water the plants' chore every morning at 8 by itself.",
};

const CONNECTIONS = {
  haiku: { title: "Haiku by OpenRouter", native: { api: "openai-completions", baseUrl: "https://openrouter.ai/api/v1", model: "anthropic/claude-haiku-4.5" } },
  standin: { title: "Stand-in", native: { api: "openai-completions", baseUrl: `http://127.0.0.1:${standInPort}/v1`, model: "stand-in-chat", decide: "openrouter" }, key: "a-key-for-the-stand-in" },
  claude: { title: "Claude Code", kind: "claude-code", settings: process.env.MOLTEN_GUIDE_CLAUDE ? { model: process.env.MOLTEN_GUIDE_CLAUDE } : {} },
};
const connectionOf = (model) => CONNECTIONS[model] ?? (() => { throw new Error(`a model is one of: ${Object.keys(CONNECTIONS).join(", ")}`); })();

/** A token signed with the gateway's key, as `startStack` makes them: the key is in the check's own data. */
const token = (claims) => mint(readFileSync(join(dataDir, "gateway.key"), "utf8").trim(), { ttl: 900, ...claims });
const BUILDER = { subject: "builder", agent: "builder", agentKind: "builder", roles: ["admin"] };

/**
 * Ways to ask the node about the apps of a forge, and about Molten's own records, as Ada if nobody else is named. A
 * path starts with the app's name. `api` answers with `{ http, ...body }`, and `all` with every record of a type.
 */
function within(forge) {
  async function api(method, path, body, { as = { subject: process.env.MOLTEN_AS ?? ADA }, raw = false } = {}) {
    const [app, ...rest] = path.split("/");
    const headers = { Authorization: `Bearer ${token({ ...as, tenant: tenantOf(app === SYSTEM ? "" : forge) })}` };
    if (method === "POST") headers["Idempotency-Key"] = code();
    const answer = await fetch(`${url.node}${atNode(app === SYSTEM ? "" : forge, app)}/${rest.join("/")}`, { method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
    if (raw) return { http: answer.status, text: await answer.text() };
    return { ...(await answer.json().catch(() => ({}))), http: answer.status };
  }
  const move = (record, id, name, input = {}, app = SYSTEM, options) => api("POST", `${app}/${record}('${id}')/App.${name}`, input, options);
  const read = (record, id, app = SYSTEM) => api("GET", `${app}/${record}('${id}')`);
  async function all(app, record) {
    const rows = [];
    for (let page = `${record}?$top=500`; page;) {
      const said = fine(await api("GET", `${app}/tdata/${page}`), `reading ${record} of ${app}`);
      rows.push(...said.rows);
      page = said.next ? `${record}${said.next}&$top=500` : null;
    }
    return rows;
  }
  return { api, move, read, all };
}
const { move, read } = within("");
const fine = (answer, what) => { if (answer.http !== 200) throw new Error(`${what}: ${JSON.stringify(answer)}`); return answer; };
async function until(what, look, ms = 30_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await sleep(100);
  }
}

async function up(again) {
  for (const p of [port, port + 1, port + 2, port + 3, standInPort]) if (await fetch(`http://127.0.0.1:${p}/`).then(() => true, () => false)) throw new Error(`something listens on 127.0.0.1:${p} already`);
  if (!again) rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  // The wrapped agent starts each run in a folder of its own under the temporary folder: the check's own.
  process.env.TMPDIR = join(dir, "tmp");
  // Every source the node refuses an agent is kept, with why: that is what the guide is mended from.
  process.env.MOLTEN_RUNNER_REFUSED = join(dir, "refused");
  // The stand-in is on this machine, which a connection may name only where it is listed.
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dataDir, OUTBOUND), "127.0.0.1\n");
  const provider = await standIn(standInPort);
  const stack = await startStack({ dataDir, port, tender: { every: 1000 } });
  let stopping = null;
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { stopping ??= Promise.all([stack.stop(), provider.stop()]).then(() => process.exit(0)); });
  try {
    if (!again) {
      fine(await move("Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] }), "the claim");
      await until("the owner's grant", async () => (await move("Forge", "first", "found", { title: "First", name: "Ada" })).http === 200);
    }
    console.log(`up: ${url.gateway}/apps/molten/ui/   the node is at ${url.node}   pid ${process.pid}`);
  } catch (error) {
    console.error(error);
    await stack.stop();
    process.exit(1);
  }
}

/** A forge of Ada's with Bo in it and the apps of the catalog. Nothing if it is there. */
async function found(forge) {
  if ((await read("Forge", forge)).http === 200) return;
  fine(await move("Forge", forge, "found", { title: "Home", name: "Ada" }), "the forge");
  const secret = code();
  fine(await move("Forge", forge, "invite", { code: secret, role: "participant" }), "the invite");
  fine(await move("Forge", forge, "join", { code: secret, name: "Bo" }, SYSTEM, { as: { subject: "p-bo" } }), "the joining");
  for (const template of TEMPLATES) {
    const wide = JSON.parse(readFileSync(join(root, "apps", template, "app.json"), "utf8")).wide;
    await until(`the catalog offering ${template}`, async () => (await read("Template", template)).http === 200);
    fine(await move("Forge", forge, "install", { template, wide }), `asking for ${template}`);
  }
  await until(`the apps in ${forge}`, async () => {
    const { apps, trouble } = (await read("Forge", forge)).fields;
    if (trouble) throw new Error(trouble);
    return ["agent", ...TEMPLATES].every((app) => apps.includes(app));
  }, 90_000);
}

/** Ada's connection for a model in a forge, made and tried if it is not there. A provider's key is read only for one that has one. */
async function connected(forge, model) {
  const { title, native, kind, settings, key: given } = connectionOf(model);
  const id = `k-${model}-${forge}`;
  if ((await read("Connection", id)).http === 200) return id;
  const service = await until("the runner saying what it offers", async () => (await read("Service", "runner")).fields?.sealing_key && (await read("Service", "runner")).fields);
  if (native) {
    const key = given ?? readFileSync(process.env.MOLTEN_OPENROUTER_ENV ?? join(homedir(), ".config/codemap/openrouter.env"), "utf8").match(/^\s*(?:export\s+)?[A-Z_]*KEY[A-Z_]*\s*=\s*["']?([^"'\s]+)/m)?.[1];
    if (!key) throw new Error("there is no OpenRouter key in that file");
    fine(await move("Connection", id, "add", { forge, title, settings: JSON.stringify(native), sealed: await seal(JSON.parse(service.sealing_key), key, id) }), `the connection ${title}`);
  } else fine(await move("Connection", id, "add_on_host", { forge, kind, title, settings: JSON.stringify(settings), sealed: "" }), `the connection ${title}`);
  const checked = await until(`the runner trying ${title}`, async () => (await read("Connection", id)).fields?.checked, 120_000);
  if (!JSON.parse(checked).ok) throw new Error(`${title} does not work: ${JSON.parse(checked).reason}`);
  return id;
}

const prefer = async (forge, model) => fine(await move("Forge", forge, "prefer", { connection: await connected(forge, model) }), "the preference");

/** What an app's own page tells the model besides the guide: the Agent app's, read from its page, with the clock of a person in Berlin. */
function agentBrief() {
  const page = readFileSync(join(root, "apps/agent/page.html"), "utf8");
  const said = page.match(/const BRIEF = (\[[\s\S]*?\]\.join\("\\n"\));/)?.[1];
  const clock = page.match(/ {2}function clock\(\) \{[\s\S]*?\n {2}\}/)?.[0];
  if (!said || !clock) throw new Error("the Agent app's page no longer says its brief as `const BRIEF = [...]` and `function clock() {...}`");
  process.env.TZ = ZONE;
  return `${new Function(`return ${said}`)()}\n\n${new Function(`${clock}\nreturn clock()`)()}\n\nThe person is on the forge's home screen, which lists its apps and their widgets.`;
}

/** Write what an app is to the check's folder: its source and each of its pages. */
async function keep(forge, app, into) {
  const { api } = within(forge);
  mkdirSync(into, { recursive: true });
  const versions = await api("GET", `${app}/versions`, undefined, { as: BUILDER });
  if (versions.http === 200) writeFileSync(join(into, `${app}.blood`), versions.versions.at(-1).source);
  const surfaces = await api("GET", `${app}/surfaces`);
  const pages = [...(surfaces.surface_version > 0 ? [{ name: "", kind: "page" }] : []), ...(surfaces.pages ?? [])];
  for (const { name } of pages) writeFileSync(join(into, `${app}.${name || "main"}.html`), (await api("GET", name ? `${app}/surfaces/${name}` : `${app}/surface`, undefined, { raw: true })).text);
  return { versions: versions.versions?.length ?? 0, pages: pages.map((p) => `${p.name || "main"}${p.kind === "widget" ? " (widget)" : ""}`) };
}

async function ask(model, what, forge = `${CASES[what] ? what.slice(0, 3) : "ask"}${model[0]}`) {
  connectionOf(model);
  await found(forge);
  await prefer(forge, model);
  const text = CASES[what] ?? what;
  const appsOf = async () => fine(await read("Forge", forge), "the forge").fields.apps;
  const before = new Set(await appsOf());
  const id = code();
  const thread = `check-${code()}`;
  const began = Date.now();
  fine(await move("Run", id, "start", { forge, app: "agent", thread, wide: true, text, brief: agentBrief() }), "the message");
  const run = await until("the run ending", async () => {
    const now = await read("Run", id);
    return ["Done", "Failed"].includes(now.fields?.status) && now.fields;
  }, 11 * 60_000);
  const tools = run.steps.filter((s) => s.tool);
  const sources = tools.filter((s) => ["construct_app", "evolve_app"].includes(s.tool));
  const out = join(dir, "built", `${forge}-${id.slice(0, 6)}`);
  mkdirSync(out, { recursive: true });
  const made = {};
  for (const app of (await appsOf()).filter((app) => !before.has(app))) made[app] = await keep(forge, app, out);
  const report = {
    forge, model: run.model, run: id, status: run.status,
    seconds: Math.round((Date.now() - began) / 1000), steps: tools.length, tokens: [run.tokens_in, run.tokens_out],
    sources_refused: sources.filter((s) => s.outcome !== "ok").length, sources_taken: sources.filter((s) => s.outcome === "ok").length,
    made, out,
  };
  writeFileSync(join(out, "run.json"), JSON.stringify({ ...report, text, reply: run.reply, trace: run.steps }, null, 2));
  return `${JSON.stringify(report, null, 2)}\n${run.steps.filter((s) => s.tool && s.outcome !== "ok").map((s) => `  ${s.outcome} ${s.tool} ${s.app}: ${s.said}\n`).join("")}\n${run.reply}\n`;
}

async function look(forge, app, script, ...args) {
  const { chromium } = await import("playwright");
  const linkId = code(), secret = code();
  fine(await move("DeviceLink", linkId, "offer", { code: secret }, SYSTEM, { as: { subject: ADA } }), "the device link");
  const browser = await chromium.launch();
  const said = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1180, height: 900 }, timezoneId: ZONE });
    const page = await context.newPage();
    page.on("pageerror", (error) => said.push(`threw: ${error.message}`));
    page.on("console", (message) => { if (message.type() === "error") said.push(`error: ${message.text()}`); });
    page.on("dialog", (dialog) => { said.push(`dialog: ${dialog.message()}`); dialog.accept(); });
    page.setDefaultTimeout(15_000);
    await page.goto(`${url.gateway}/apps/molten/ui/#device=${linkId}.${secret}`);
    await page.locator(".person", { hasText: "Ada" }).waitFor();
    await page.goto(`${url.gateway}/apps/molten/ui/#/f/${forge}/${app}`);
    const frame = page.frameLocator("main.stage iframe");
    await frame.locator("body").waitFor();
    await sleep(1500);
    const shot = async (name) => { mkdirSync(join(dir, "shots"), { recursive: true }); await page.screenshot({ path: join(dir, "shots", `${forge}-${app}-${name}.png`), fullPage: true }); };
    await shot("opened");
    let result;
    try {
      if (script) result = await (await import(pathToFileURL(resolve(script)).href)).default({ frame, page, ...within(forge), sleep, shot, until, forge, app, args });
    } catch (error) {
      result = { failed: String(error.message ?? error).split("\n")[0] };
    }
    await shot("after");
    console.log(JSON.stringify({ app, complaints: said, text: (await frame.locator("body").innerText()).slice(0, 1500), result }, null, 2));
  } finally {
    await browser.close();
  }
}

const [command, ...args] = process.argv.slice(2);
if (command !== "up" && !existsSync(join(dataDir, "gateway.key"))) throw new Error(`no check is up under ${dir}: start one with \`node e2e/guide-check.mjs up\``);
if (command === "up") await up(args[0] === "again");
else if (command === "ask") console.log(await ask(args[0], args[1], args[2]));
else if (command === "round") await Promise.all((args.length > 1 ? args.slice(1) : Object.keys(CASES)).map((what) => ask(args[0], what).then((said) => console.log(`==== ${what}\n${said}`), (error) => console.log(`==== ${what}\n${error.stack}`))));
else if (command === "look") await look(...args);
else if (command === "prefer") await prefer(args[0], args[1]);
else if (command === "api") console.log(JSON.stringify(await within(args[0]).api(args[1], args[2], args[3] && JSON.parse(args[3])), null, 2));
else if (command === "records") console.log(JSON.stringify(await within(args[0]).all(args[1], args[2]), null, 2));
else throw new Error("say one of: up, ask, round, look, prefer, api, records");
