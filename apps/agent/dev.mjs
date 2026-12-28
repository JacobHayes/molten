// The Agent app on a stack of its own, with a stand-in model, for working on its pages and for its checks.
//
//   node apps/agent/dev.mjs       run until stopped, and say the links to open
//
// It starts a fresh install on ports 18060 to 18063 (MOLTEN_PORT says another first one), makes Ada its owner
// with a forge called Home, deploys `agent.blood` with its pages, trusts it to act across the forge, puts its ask page in the shell's ask slot,
// and gives Ada a provider connection that the stand-in harness answers. A browser becomes Ada by a device
// link, and anybody else by an invite link. The data is in a temporary directory that goes when it stops.
//
// `raise(options)` is the same for the tests: `agent.test.mjs` and `e2e.mjs`.
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { seal } from "../../runner/sealing.mjs";
import { SYSTEM, startStack } from "../../scripts/dev.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const code = () => randomBytes(12).toString("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const manifest = JSON.parse(readFileSync(join(here, "app.json"), "utf8"));

export async function until(what, look, ms = 20_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await sleep(50);
  }
}

const free = (port) => new Promise((done) => {
  const server = createServer();
  server.once("error", () => done(false));
  server.listen(port, "127.0.0.1", () => server.close(() => done(true)));
});

/**
 * A stack with a forge `home` that has the Agent app in it under `name`, as a copy of the template is named in a
 * real forge. Answers with the stack, ways to act as a person over the node's API, links for a browser, and
 * `stop`, which also takes the data away.
 *
 * `harness` is the module that stands in for a model, or "none" for no runner. `chores` adds the Chores app, for
 * an agent to act in. `connected` gives Ada a provider connection.
 */
export async function raise({ port = Number(process.env.MOLTEN_PORT ?? 18060), name = "agent", harness = join(here, "dev-harness.mjs"), chores = false, connected = true } = {}) {
  for (let p = port; p < port + 4; p++) if (!(await free(p))) throw new Error(`port ${p} is in use`);
  const dir = mkdtempSync(join(tmpdir(), "molten-agent-"));
  const stack = await startStack({ dataDir: dir, port, harness });
  const stop = async () => {
    await stack.stop();
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    const person = (subject) => stack.token({ subject });
    async function ask(token, method, path, body, app = SYSTEM, type) {
      const headers = { Authorization: `Bearer ${token}` };
      if (method === "POST") headers["Idempotency-Key"] = code();
      if (type) headers["Content-Type"] = type;
      const answer = await fetch(`${stack.url.node}/automatons${app ? `/${app}` : ""}${path ? `/${path}` : ""}`, { method, headers, body: typeof body === "string" ? body : body && JSON.stringify(body) });
      return { ...(await answer.json().catch(() => ({}))), http: answer.status };
    }
    const move = (token, record, id, move, input = {}, app = SYSTEM) => ask(token, "POST", `${record}('${id}')/App.${move}`, input, app);
    const read = (token, record, id, app = SYSTEM) => ask(token, "GET", `${record}('${id}')`, undefined, app);
    const fine = (answer, what) => {
      if (answer.http !== 200) throw new Error(`${what}: ${JSON.stringify(answer)}`);
      return answer;
    };

    const ada = "p-ada";
    fine(await move(person(ada), "Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] }), "the claim");
    await until("the owner's grant", async () => (await move(person(ada), "Forge", "home", "found", { title: "Home", name: "Ada" })).http === 200);

    /** Deploy an app from outside, as the install's owner may, and bring it into the forge. */
    async function install(source, app) {
      fine(await ask(stack.builderToken(), "POST", "", source, ""), `deploying ${app}`);
      fine(await move(person(ada), "Forge", "home", "offer", { app }), `offering ${app}`);
      fine(await move(person(ada), "Forge", "home", "add_app", { app }), `adding ${app}`);
      // The steward gives the app the forge's list of people a moment after it comes in.
      await until(`the forge's list reaching ${app}`, async () => (await ask(person(ada), "GET", "surfaces", undefined, app)).http === 200);
    }
    /** Put a page of an app in use: its own with no name, or a named one. This is what `set_app_interface` does. */
    async function setPage(app, file, { name, title, kind } = {}) {
      const path = name ? `surfaces/${name}?title=${encodeURIComponent(title ?? "")}&kind=${kind ?? "page"}` : "surface";
      fine(await ask(stack.builderToken(), "POST", path, readFileSync(file, "utf8"), app, "text/html; charset=utf-8"), `the page ${name ?? "main"} of ${app}`);
    }

    await install(readFileSync(join(here, manifest.source), "utf8").replace('name: "agent"', `name: "${name}"`), name);
    for (const page of manifest.pages) await setPage(name, join(here, page.file), page.name ? page : {});
    fine(await move(person(ada), "Forge", "home", "trust", { app: name, wide: manifest.wide }), "the trust");
    fine(await move(person(ada), "Forge", "home", "fill", { slot: manifest.fills.slot, with: `${name}/${manifest.fills.page}` }), "the slot");
    if (chores) {
      await install(readFileSync(join(root, "apps/chores/chores.blood"), "utf8"), "chores");
      await setPage("chores", join(root, "apps/chores/page.html"));
      await setPage("chores", join(root, "apps/chores/widget.html"), { name: "glance", title: "Chores to do", kind: "widget" });
    }

    /** A provider connection of somebody's own, with its secret sealed as a browser seals it. The stand-in model says the secret when it is asked who pays. */
    async function connect(subject, { id = `k-${code()}`, secret = "a-secret", title = "Stub One" } = {}) {
      const who = person(subject);
      const service = await until("the runner saying what it offers", async () => (await read(who, "Service", "runner")).fields?.sealing_key && (await read(who, "Service", "runner")).fields);
      const sealed = await seal(JSON.parse(service.sealing_key), secret, id);
      fine(await move(who, "Connection", id, "add", { forge: "home", title, settings: JSON.stringify({ api: "openai-completions", baseUrl: "https://example.com/v1", model: "stub-1" }), sealed }), "the connection");
      return id;
    }
    if (connected && harness !== "none") await connect(ada);

    const ui = `${stack.url.gateway}/apps/molten/ui/`;
    return {
      stack, stop, name, ada, person, ask, move, read, connect,
      /** A link that signs a browser in as somebody who is known already. It works once. */
      async deviceLink(subject) {
        const id = code();
        const secret = code();
        fine(await move(person(subject), "DeviceLink", id, "offer", { code: secret }), "the device link");
        return `${ui}#device=${id}.${secret}`;
      },
      /** A link that lets a browser that is nobody yet into the forge. */
      async inviteLink(role = "participant") {
        const secret = code();
        fine(await move(person(ada), "Forge", "home", "invite", { code: secret, role }), "the invite");
        return `${ui}#join=home.${secret}`;
      },
      /** Somebody who is in the forge without a browser: for the tests of who may do what. */
      async join(subject, name, role = "participant") {
        const secret = code();
        fine(await move(person(ada), "Forge", "home", "invite", { code: secret, role }), "the invite");
        fine(await move(person(subject), "Forge", "home", "join", { code: secret, name }), "the joining");
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const up = await raise({ chores: true });
  console.log(`The Agent app is up at ${up.stack.url.gateway}/apps/molten/ui/`);
  console.log(`  Be Ada, the owner (works once):  ${await up.deviceLink(up.ada)}`);
  console.log(`  Join as somebody else:           ${await up.inviteLink()}`);
  let stopping = null;
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { stopping ??= up.stop().then(() => process.exit(0)); });
}
