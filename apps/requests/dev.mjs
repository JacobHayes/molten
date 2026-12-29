// The Requests app and the Lunch demo on a stack of their own, for working on their pages and for their checks.
//
//   node apps/requests/dev.mjs       run until stopped, and say the links to open
//
// It starts a fresh install on ports 18068 to 18071 (MOLTEN_PORT says another first one), makes Ada its owner
// with a forge called Home, and has the forge install Requests and Lunch from the catalog, as an admin does
// under Manage. A browser becomes Ada by a device link, and anybody else by an invite link. The data is in a
// temporary directory that goes when it stops.
//
// `raise(options)` is the same for the checks: `requests.test.mjs` and `e2e.mjs`.
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startStack } from "../../scripts/dev.mjs";
import { atNode, SYSTEM, SYSTEM_TENANT, tenantOf } from "../../system/address.mjs";

const code = () => randomBytes(12).toString("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
 * A stack with a forge `home` that has Requests and Lunch. `automations` adds Automations, whose
 * whole-forge automations seek an admin's yes through Requests.
 * No runner of models is started unless `harness` names the module that runs them (MOLTEN_HARNESS in scripts/dev.mjs).
 * Answers with the stack, ways to act as a person over the node's API, links for a browser, and `stop`, which
 * also takes the data away.
 */
export async function raise({ port = Number(process.env.MOLTEN_PORT ?? 18068), automations = false, harness = "none" } = {}) {
  for (let p = port; p < port + 4; p++) if (!(await free(p))) throw new Error(`port ${p} is in use`);
  const dir = mkdtempSync(join(tmpdir(), "molten-requests-"));
  const stack = await startStack({ dataDir: dir, port, harness });
  const stop = async () => {
    await stack.stop();
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    // Somebody, or an agent of theirs, is what their token says of them, and the forge they are using. A token is
    // good in one tenant, so each request has one for the app it is for. Molten's own programs bring a role and
    // reach every forge.
    const person = (subject, forge) => ({ subject, forge });
    const token = ({ forge = "home", ...who }, app = SYSTEM) => stack.token({ ...who, tenant: who.roles ? SYSTEM_TENANT : tenantOf(app === SYSTEM ? "" : forge) });
    async function ask(who, method, path, body, app = SYSTEM) {
      const headers = { Authorization: `Bearer ${token(who, app)}` };
      if (method === "POST") headers["Idempotency-Key"] = code();
      const answer = await fetch(`${stack.url.node}${atNode(app === SYSTEM ? "" : who.forge ?? "home", app)}/${path}`, { method, headers, body: body && JSON.stringify(body) });
      return { ...(await answer.json().catch(() => ({}))), http: answer.status };
    }
    const move = (who, record, id, name, input = {}, app = SYSTEM) => ask(who, "POST", `${record}('${id}')/App.${name}`, input, app);
    const read = (who, record, id, app = SYSTEM) => ask(who, "GET", `${record}('${id}')`, undefined, app);
    const fine = (answer, what) => {
      if (answer.http !== 200) throw new Error(`${what}: ${JSON.stringify(answer)}`);
      return answer;
    };

    const ada = "p-ada";
    fine(await move(person(ada), "Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] }), "the claim");
    await until("the owner's grant", async () => (await move(person(ada), "Forge", "home", "found", { title: "Home", name: "Ada" })).http === 200);

    /** Have the forge install a template, and wait until its people are the app's people. */
    async function install(template, forge = "home") {
      await until(`the catalog offering ${template}`, async () => (await read(person(ada), "Template", template)).http === 200);
      fine(await move(person(ada), "Forge", forge, "install", { template, wide: false }), `asking for ${template}`);
      await until(`${template} coming into the forge`, async () => (await ask(person(ada, forge), "GET", "surfaces", undefined, template)).http === 200, 30_000);
    }
    for (const template of ["requests", "lunch", ...(automations ? ["automations"] : [])]) await install(template);

    const ui = `${stack.url.gateway}/apps/molten/ui/`;
    return {
      stack, stop, ada, person, token, ask, move, read, install,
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
      /** Somebody who is in the forge without a browser. */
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
  const up = await raise();
  await up.join("p-bo", "Bo");
  await up.join("p-cy", "Cy");
  console.log(`Requests and Lunch are up at ${up.stack.url.gateway}/apps/molten/ui/`);
  console.log(`  Be Ada, the owner (works once):  ${await up.deviceLink(up.ada)}`);
  console.log(`  Be Bo (works once):              ${await up.deviceLink("p-bo")}`);
  console.log(`  Join as somebody new:            ${await up.inviteLink()}`);
  let stopping = null;
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { stopping ??= up.stop().then(() => process.exit(0)); });
}
