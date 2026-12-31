// What is Quicksilver's own to do is done for no app: an app of a forge may name Quicksilver's automaton, as any tenant
// may name one of the tenant `system`, and none of what it sends there counts, whatever it calls its records.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { startStack } from "../scripts/dev.mjs";
import { atNode, OWN_AT_NODE, SYSTEM, SYSTEM_TENANT } from "./address.mjs";

const code = () => randomBytes(12).toString("hex");
let stack, dir;
const ada = () => stack.token({ subject: "p-ada" });
const kim = () => stack.token({ subject: "p-kim" });
const system = () => stack.token({ subject: "temper-gateway", roles: ["system"] });
const steward = () => stack.token({ subject: "quicksilver-steward", roles: ["steward"] });
const builder = () => stack.builderToken("home");

async function ask(token, method, path, body) {
  const headers = { Authorization: `Bearer ${token}` };
  if (method === "POST") headers["Idempotency-Key"] = code();
  const answer = await fetch(`${stack.url.node}${path}`, { method, headers, body: typeof body === "string" ? body : body && JSON.stringify(body) });
  return { ...(await answer.json().catch(() => ({}))), http: answer.status };
}
const at = (app) => (app === SYSTEM ? OWN_AT_NODE : atNode("home", app));
const move = (token, record, id, name, input = {}, app = SYSTEM) => ask(token, "POST", `${at(app)}/${record}('${id}')/App.${name}`, input);
const read = async (token, record, id, app = SYSTEM) => (await ask(token, "GET", `${at(app)}/${record}('${id}')`)).fields;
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

/** Moves that only Quicksilver makes, each with the record it is tried on and what is sent, as Blood. */
const MOVES = [
  ["AgentKey", "wide", "approve", "{ who: self.who, by: self.who }"], ["AgentKey", "wide", "end", "{}"], ["AgentKey", "wide", "revoke", "{}"],
  ["Forge", "home", "arrived", '{ app: "puppets" }'], ["Forge", "home", "gone", '{ app: "lists" }'], ["Forge", "home", "put_away", '{ app: "lists" }'],
  ["Forge", "home", "trust", '{ app: "lists", wide: true }'], ["Forge", "home", "remove", "{ who: self.who }"],
  ["Run", "r1", "stall", "{}"], ["Run", "r1", "stop", "{}"],
];

/** An app whose record makes each of those moves on the record it is told, and keeps what came of it. */
const puppets = (name) => `@temper.automaton(name: "${name}", visibility: "private", summary: "Sends what is not its to send.", roles: ["admin"])
@temper.import(alias: "quicksilver", automaton: "${SYSTEM_TENANT}/${SYSTEM}", moves: [${MOVES.map(([record, , sent]) => `"${record}.${sent}"`).join(", ")}])
@temper.statement("permit role(admin) on automaton propose")
@temper.statement("permit role(admin) on automaton deploy")
@temper.statement("permit role(admin) on Puppet read *")
@temper.statement("permit role(admin) on Puppet moves [open, ${MOVES.map(([, , sent]) => `try_${sent}`).join(", ")}]")
@temper.statement("permit itself on Puppet moves [took, turned_away]")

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
${MOVES.map(([record, , sent, input]) => `
    @temper.action
    pub fn try_${sent}(mut self, to: String) {
        temper.send_app(quicksilver, ${record}, temper.id(${record}, to), "${sent}", ${input}, applied: "took", failed: "turned_away")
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
  dir = mkdtempSync(join(tmpdir(), "quicksilver-senders-"));
  stack = await startStack({ dataDir: dir, port: Number(process.env.QUICKSILVER_TEST_PORT ?? 18034), harness: "none", templates: dir, steward: false, tender: false });
  await done(move(ada(), "Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] }));
  await done(move(ada(), "Forge", "home", "found", { title: "Home", name: "Ada" }));
  await done(ask(builder(), "POST", "/tenants/home/automatons", puppets("puppets")));
  // An app calls its records what it likes: this one has the id of the forge.
  await done(move(builder(), "Puppet", "home", "open", { who: "p-kim" }, "puppets"));
  await done(move(steward(), "Forge", "home", "arrived", { app: "lists" }));
  const invite = code();
  await done(move(ada(), "Forge", "home", "invite", { code: invite, role: "viewer" }));
  await done(move(kim(), "Forge", "home", "join", { code: invite, name: "Kim" }));
  await done(move(kim(), "AgentKey", "wide", "make_wide", { name: "Kim's agent", forge: "home" }));
  await done(move(kim(), "Forge", "home", "want_key", { key: "wide", name: "Kim's agent" }));
  await done(move(kim(), "Run", "r1", "start", { forge: "home", app: "lists", thread: "main", wide: false, text: "Slowly.", brief: "" }));
});
after(async () => {
  await stack?.stop();
  rmSync(dir, { recursive: true, force: true });
});

for (const [record, id, sent] of MOVES) {
  test(`an app of the forge does not make ${record}.${sent}`, async () => {
    const look = () => read(record === "Run" ? kim() : record === "Forge" ? ada() : system(), record, id);
    const was = await look();
    await done(move(builder(), "Puppet", "home", `try_${sent}`, { to: id }, "puppets"));
    const came = await until("the answer", async () => { const now = await read(builder(), "Puppet", "home", "puppets"); return now.status !== "Sent" && now; });
    assert.deepEqual([came.status, came.code], ["TurnedAway", "not_allowed"]);
    assert.deepEqual(await look(), was, "and the record is as it was");
  });
}

test("nor does an app hear what happens in Quicksilver's own records, or in another forge", async () => {
  const listens = (to) => ask(builder(), "POST", "/tenants/home/automatons", puppets("listener").replace("@temper.statement(", `@temper.subscribe(automaton: "${to}", record: "Forge", moves: ["invite"], to: "Puppet.took")\n@temper.statement(`));
  for (const far of [`${SYSTEM_TENANT}/${SYSTEM}`, "next/lists"]) assert.notEqual((await listens(far)).http, 200);
  await done(listens("lists"));
});

test("the forge itself still approves and ends a key", async () => {
  await done(move(ada(), "Forge", "home", "approve_key", { key: "wide" }));
  await until("the key's approval", async () => (await read(system(), "AgentKey", "wide")).approved_by === "p-ada");
  await done(move(ada(), "Forge", "home", "end_key", { key: "wide" }));
  await until("the key's end", async () => (await read(system(), "AgentKey", "wide")).who === null);
});
