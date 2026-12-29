// The moves that Molten's own records make on each other are made for nobody else: not for an app of the same node,
// whether it is in the forge or in none, and whatever it calls its records.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { SYSTEM, startStack } from "../scripts/dev.mjs";

const code = () => randomBytes(12).toString("hex");
let stack, dir;
const ada = () => stack.token({ subject: "p-ada" });
const kim = () => stack.token({ subject: "p-kim" });
const system = () => stack.token({ subject: "temper-gateway", roles: ["system"] });
const runner = () => stack.token({ subject: "molten-runner", roles: ["runner"] });
const builder = () => stack.builderToken();

async function ask(token, method, path, body) {
  const headers = { Authorization: `Bearer ${token}` };
  if (method === "POST") headers["Idempotency-Key"] = code();
  const answer = await fetch(`${stack.url.node}/automatons${path}`, { method, headers, body: typeof body === "string" ? body : body && JSON.stringify(body) });
  return { ...(await answer.json().catch(() => ({}))), http: answer.status };
}
const move = (token, record, id, name, input = {}, app = SYSTEM) => ask(token, "POST", `/${app}/${record}('${id}')/App.${name}`, input);
const read = async (token, record, id, app = SYSTEM) => (await ask(token, "GET", `/${app}/${record}('${id}')`)).fields;
async function done(answer) {
  const said = await answer;
  assert.equal(said.http, 200, JSON.stringify(said));
  return said;
}
async function until(what, look) {
  for (let i = 0; i < 250; i++) {
    const seen = await look();
    if (seen) return seen;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`${what} did not happen`);
}

/** Each of those moves, and the record it is tried on. */
const MOVES = [
  ["App", "free", "adopt"], ["App", "fresh", "begin"], ["App", "draft", "settle"], ["App", "draft", "vacate"],
  ["App", "lists", "forget"], ["App", "lists", "release"],
  ["AgentKey", "wide", "approve"], ["AgentKey", "wide", "end"],
  ["Forge", "home", "app_bound"], ["Forge", "home", "app_refused"], ["Forge", "home", "app_gone"], ["Forge", "home", "app_stays"],
];

/** An app whose record makes each of those moves on the record it is told, and keeps what came of it. */
const puppets = (name) => `@temper.automaton(name: "${name}", visibility: "private", summary: "Sends what is not its to send.", roles: ["admin"])
@temper.import(alias: "molten", automaton: "${SYSTEM}", moves: [${MOVES.map(([record, , sent]) => `"${record}.${sent}"`).join(", ")}])
@temper.statement("permit role(admin) on automaton propose")
@temper.statement("permit role(admin) on automaton deploy")
@temper.statement("permit role(admin) on Puppet read *")
@temper.statement("permit role(admin) on Puppet moves [open, ${MOVES.map(([, , sent]) => `try_${sent}`).join(", ")}]")
@temper.statement("permit automaton on Puppet moves [took, turned_away]")

pub enum PuppetStatus { Idle, Sent, Took, TurnedAway }

@derive(temper.Entity)
pub struct Puppet {
    pub status: PuppetStatus,
    pub who: User,
    pub code: String,
}

@derive(temper.Transitions)
impl Puppet {
    @temper.action
    pub fn open(who: User) -> Puppet {
        Puppet { status: PuppetStatus.Idle, who: who, code: "" }
    }
${MOVES.map(([record, , sent]) => `
    @temper.action
    pub fn try_${sent}(mut self, to: String) {
        temper.send_app(molten, ${record}, temper.id(${record}, to), "${sent}", ${sent === "approve" ? '{ who: self.who, by: self.who }' : "{}"}, applied: "took", failed: "turned_away")
        self.status = PuppetStatus.Sent
    }
`).join("")}
    @temper.action
    pub fn took(mut self) {
        self.status = PuppetStatus.Took
    }

    @temper.action
    pub fn turned_away(mut self, code: String) {
        self.status = PuppetStatus.TurnedAway
        self.code = code
    }
}
`;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "molten-senders-"));
  stack = await startStack({ dataDir: dir, port: Number(process.env.MOLTEN_TEST_PORT ?? 18034), harness: "none", templates: dir, steward: false, tender: false });
  await done(move(ada(), "Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] }));
  await done(move(ada(), "Forge", "home", "found", { title: "Home", name: "Ada" }));
  for (const name of ["stray", "insider"]) {
    await done(ask(builder(), "POST", "", puppets(name)));
    // An app calls its records what it likes: this one has the id of the forge.
    await done(move(builder(), "Puppet", "home", "open", { who: "p-kim" }, name));
  }
  const added = async (app) => until(`${app} coming into the forge`, async () => (await read(ada(), "Forge", "home")).apps.includes(app));
  for (const app of ["insider", "lists"]) {
    await done(move(ada(), "Forge", "home", "offer", { app }));
    await done(move(ada(), "Forge", "home", "add_app", { app }));
    await added(app);
  }
  await done(move(runner(), "Forge", "home", "built", { app: "draft" }));
  await added("draft");
  const invite = code();
  await done(move(ada(), "Forge", "home", "invite", { code: invite, role: "viewer" }));
  await done(move(kim(), "Forge", "home", "join", { code: invite, name: "Kim" }));
  await done(move(kim(), "AgentKey", "wide", "make_wide", { name: "Kim's agent", forge: "home" }));
  await done(move(kim(), "Forge", "home", "want_key", { key: "wide", name: "Kim's agent" }));
});
after(async () => {
  await stack?.stop();
  rmSync(dir, { recursive: true, force: true });
});

for (const [name, where] of [["stray", "in no forge"], ["insider", "of the forge itself"]]) {
  for (const [record, id, sent] of MOVES) {
    test(`an app ${where} does not make ${record}.${sent}`, async () => {
      const look = () => read(record === "Forge" ? ada() : system(), record, id);
      const was = await look();
      await done(move(builder(), "Puppet", "home", `try_${sent}`, { to: id }, name));
      const came = await until("the answer", async () => { const now = await read(builder(), "Puppet", "home", name); return now.status !== "Sent" && now; });
      assert.deepEqual([came.status, came.code], ["TurnedAway", "not_allowed"]);
      assert.deepEqual(await look(), was, "and the record is as it was");
    });
  }
}

test("the forge itself still makes each of them", async () => {
  const app = (id) => read(system(), "App", id);
  await done(move(ada(), "Forge", "home", "approve_key", { key: "wide" }));
  await until("the key's approval", async () => (await read(system(), "AgentKey", "wide")).approved_by === "p-ada");
  await done(move(ada(), "Forge", "home", "end_key", { key: "wide" }));
  await until("the key's end", async () => (await read(system(), "AgentKey", "wide")).who === null);

  await done(move(runner(), "Forge", "home", "settled", { app: "draft" }));
  await until("the app being built", async () => (await app("draft")).building === false);
  // One that is built is not let go of as a name that never was, and the forge hears that.
  await done(move(runner(), "Forge", "home", "unbuilt", { app: "draft" }));
  await until("the forge hearing that it stays", async () => (await read(runner(), "Forge", "home")).dropping === null);
  assert.equal((await app("draft")).forge, "home");
  await done(move(runner(), "Forge", "home", "lost", { app: "draft" }));
  await until("the deleted app leaving", async () => !(await read(ada(), "Forge", "home")).apps.includes("draft"));
  assert.equal((await app("draft")).status, "Free");
  await done(move(ada(), "Forge", "home", "remove_app", { app: "lists" }));
  await until("the app being released", async () => (await app("lists")).status === "Free");
  await done(move(runner(), "Forge", "home", "built", { app: "lists" }));
  await until("the forge hearing that the name was used", async () => (await read(ada(), "Forge", "home")).refused === "lists");
});
