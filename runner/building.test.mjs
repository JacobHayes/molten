// What an agent that builds is told by the node, and what its run leaves for the person, on a real node: a move that
// nobody may make, and each form that the node refuses. A harness that calls what it is told to stands in for a model.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { SYSTEM, startStack } from "../scripts/dev.mjs";
import { advised } from "./runner.mjs";

let stack, dir, ada;
const code = () => randomBytes(12).toString("hex");
async function until(what, look, ms = 30_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
async function call(method, path, body, { app = SYSTEM, as = ada } = {}) {
  const headers = { Authorization: `Bearer ${as}`, ...(method === "POST" ? { "Idempotency-Key": code() } : {}) };
  const answer = await fetch(`${stack.url.node}/automatons/${app}/${path}`, { method, headers, body: body && JSON.stringify(body) });
  return { ...(await answer.json().catch(() => ({}))), http: answer.status };
}
const move = (record, id, name, input = {}, more) => call("POST", `${record}('${id}')/App.${name}`, input, more);

/** Have the agent make these calls in one run: what each answered, and the run as it ended. */
async function agent(calls) {
  const id = code();
  const asked = await move("Run", id, "ask", { forge: "home", app: "notes", thread: code(), wide: true, brief: "", text: JSON.stringify(calls) });
  assert.equal(asked.http, 200, JSON.stringify(asked));
  const run = await until("the run's end", async () => { const { fields } = await call("GET", `Run('${id}')`); return ["Done", "Failed"].includes(fields.status) && fields; });
  assert.equal(run.status, "Done", run.reply);
  // The answer is one line of JSON, and what the runner adds for the person comes after it.
  const [answers, ...left] = run.reply.split("\n\n");
  return { run, answers: JSON.parse(answers), left: left.join("\n\n") };
}

/** An app of slips that is right as it is. Each test changes one thing in it. */
const slips = (name, change = (source) => source) => change(`@temper.automaton(name: "${name}", visibility: "private", summary: "Slips.", roles: ["viewer", "participant", "editor", "admin"])
@temper.statement("permit role(admin) on automaton propose")
@temper.statement("permit role(admin) on automaton deploy")
@temper.statement("permit role(admin) on Slip read *")
@temper.statement("permit role(admin) on Slip moves [cut, sign]")
@temper.statement("permit automaton(${name}) on Slip moves [lapse]")

pub enum SlipStatus { Cut, Signed, Lapsed }

@derive(temper.Entity)
@temper.timer(name: "late", action: "lapse")
pub struct Slip {
    pub status: SlipStatus,
    pub title: String,
    pub note: String,
}

@derive(temper.Transitions)
impl Slip {
    @temper.action
    pub fn cut(title: String) -> Slip {
        Slip { status: SlipStatus.Cut, title: title, note: "" }
    }

    @temper.action
    pub fn sign(mut self, by: String, days: i64, ctx: temper.Context) {
        self.note = by
        self.status = SlipStatus.Signed
    }

    @temper.action
    pub fn lapse(mut self) {
        self.status = SlipStatus.Lapsed
    }
}
`);
const put = (from, to) => (source) => { assert.ok(source.includes(from), from); return source.replace(from, to); };

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "molten-building-"));
  stack = await startStack({ dataDir: dir, port: Number(process.env.MOLTEN_TEST_PORT ?? 18034), harness: resolve(import.meta.dirname, "scripted-harness.mjs") });
  ada = stack.token({ subject: "p-ada" });
  await move("Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] });
  await until("the owner's grant", async () => (await move("Forge", "home", "found", { title: "Home", name: "Ada" })).http === 200);
  const built = await fetch(`${stack.url.node}/automatons`, { method: "POST", headers: { Authorization: `Bearer ${stack.builderToken()}`, "Idempotency-Key": code() }, body: slips("notes") });
  assert.equal(built.status, 200, await built.text());
  await move("Forge", "home", "offer", { app: "notes" });
  await move("Forge", "home", "add_app", { app: "notes" });
  await until("the forge's list reaching the app", async () => (await call("GET", "Slip", undefined, { app: "notes" })).http === 200);
  await move("Forge", "home", "trust", { app: "notes", wide: true });
  const connected = await move("Connection", "k", "add", { forge: "home", title: "Scripted", settings: JSON.stringify({ api: "openai-completions", baseUrl: "https://example.com/v1", model: "none" }), sealed: "" });
  assert.equal(connected.http, 200, JSON.stringify(connected));
});
after(async () => {
  await stack?.stop();
  rmSync(dir, { recursive: true, force: true });
});

test("a move that nobody may make is told to the model with the answer, and to the person only if it was left so", async () => {
  const unlet = put("moves [cut, sign]", "moves [cut]");
  const left = await agent([["construct_app", { temper: slips("left", unlet), why: "Slips." }]]);
  assert.ok(left.answers[0].ok);
  const told = left.answers[0].texts.slice(1).join("\n");
  assert.ok(told.includes("`sign`") && !told.includes("`cut`") && !told.includes("`lapse`"), told);
  assert.ok(left.left.includes("sign"), "the person reads in the answer what nobody can do yet");

  const mended = await agent([
    ["construct_app", { temper: { spec: slips("mended", unlet) }, why: "Slips." }],
    ["evolve_app", { app: "mended", base: 1, temper: slips("mended"), why: "So that slips are signed." }],
  ]);
  assert.ok(mended.answers.every((a) => a.ok), mended.run.reply);
  assert.ok(mended.answers[0].texts.length > 1);
  assert.equal(mended.answers[1].texts.length, 1, "nothing is left to say of the version that is right");
  assert.equal(mended.left, "", "and the person is not told of what was mended in the same turn");
  const broken = await agent([["evolve_app", { app: "mended", base: 2, temper: slips("mended", unlet), why: "Fewer rights." }]]);
  assert.ok(broken.left.includes("sign"), "a change is looked at as a new app is");
});

test("each form that the node refuses reaches the model whole, with where it stands", async () => {
  const forms = {
    helper: put("    @temper.action\n    pub fn lapse", "    pub fn stamp(mut self) { self.note = \"\" }\n\n    @temper.action\n    pub fn lapse"),
    filled: put("self.note = by", 'self.note = "signed by ${by}"'),
    dollar: put("self.note = by", 'self.note = "$by"'),
    timer: put("self.note = by", 'temper.arm_timer("late", days(days))'),
    word: put("pub fn cut(", "pub fn return("),
  };
  for (const [form, change] of Object.entries(forms)) {
    const source = slips(`bad_${form}`, change);
    // What the node itself says of it, to whoever asks it straight.
    const straight = await fetch(`${stack.url.node}/automatons`, { method: "POST", headers: { Authorization: `Bearer ${stack.builderToken()}`, "Idempotency-Key": code() }, body: source });
    const why = (await straight.json()).error;
    assert.equal(straight.status, 422, form);
    const line = Number(why.match(/^line (\d+), column \d+: /)?.[1]);
    assert.ok(source.split("\n")[line - 1] !== undefined && line > 1, `${form} has its place: ${why}`);
    const { run, answers } = await agent([["construct_app", { temper: source, why: "Slips." }]]);
    assert.ok(!answers[0].ok);
    assert.ok(answers[0].texts.some((text) => text.includes(why) || text.includes(JSON.stringify(why).slice(1, -1))), `${form}: ${answers[0].texts.join("\n")}`);
    const step = run.steps.find((s) => s.tool === "construct_app");
    assert.equal(step.outcome, "failed");
    assert.ok(step.said.includes(why.slice(0, 80)), `the step says why: ${step.said}`);
    assert.ok(!(await call("GET", "Forge('home')")).fields.apps.includes(`bad_${form}`));
  }
});

test("texts are joined with format, a move knows its agent's name, and an enum grows at its end and nowhere else", async () => {
  const kinds = put("Signed, Lapsed }", "Signed, Lapsed }\n\npub enum Kind { Plain, Lined }");
  const kept = (source) => put("pub note: String,", "pub note: String,\n    pub kind: Kind,")(put('note: "" }', 'note: "", kind: Kind.Lined }')(source));
  const base = slips("grown", (source) => put("self.note = by", 'self.note = format("{} for {}", [ctx.agent_name(), by])')(kept(kinds(source))));
  const { answers } = await agent([
    ["construct_app", { temper: base, why: "Slips." }],
    ["use_app", { app: "grown", thing: "Slip", id: "s", move: "cut", input: { title: "Milk" }, why: "One." }],
    ["use_app", { app: "grown", thing: "Slip", id: "s", move: "sign", input: { by: "Bo", days: 1 }, why: "Signed." }],
    ["evolve_app", { app: "grown", base: 1, temper: base.replace("{ Plain, Lined }", "{ Plain, Dotted, Lined }"), why: "In the middle." }],
    ["evolve_app", { app: "grown", base: 1, temper: base.replace("{ Plain, Lined }", "{ Plain, Lined, Dotted }"), why: "At the end." }],
  ]);
  assert.deepEqual(answers.map((a) => a.ok), [true, true, true, false, true], JSON.stringify(answers));
  const slip = (await call("GET", "Slip('s')", undefined, { app: "grown" })).fields;
  assert.equal(slip.note, "notes-agent for Bo");
  assert.equal(slip.kind, "Lined");
});

test("what the node advises is told apart: moves nobody may make, and what is worth a look", () => {
  const answer = (advisories, limits = []) => JSON.stringify({ app: "a", proof: { advisories, limits } });
  const said = advised(answer(["Slip: no policy statement permits the move `sign`, so nobody can make it. Add ...", "Slip: no run reached the status Signed."], ["Slip: the walk stopped at 5000 states."]));
  assert.deepEqual(said, { nobody: [["Slip", "sign"]], other: ["Slip: no run reached the status Signed."] });
  assert.deepEqual(advised("no JSON"), { nobody: [], other: [] });
});

test("an answer says nothing of how far the checker got, which nobody can mend in the source", async () => {
  // It counts on without end, so the walk stops somewhere.
  const counts = (source) => put('note: "" }', 'note: "", signed: 0 }')(put("pub note: String,", "pub note: String,\n    pub signed: i64,")(put("self.note = by", "self.signed += 1\n        self.note = by")(source)));
  const source = slips("counted", counts);
  const straight = await fetch(`${stack.url.node}/automatons`, { method: "POST", headers: { Authorization: `Bearer ${stack.builderToken()}`, "Idempotency-Key": code() }, body: source.replace('"counted"', '"counted_too"') });
  assert.ok((await straight.json()).limits.length > 0, "the node says where it stopped");
  const { answers } = await agent([["construct_app", { temper: source, why: "Slips." }]]);
  assert.equal(answers[0].texts.length, 1, answers[0].texts.join("\n"));
  const said = JSON.parse(answers[0].texts[0]);
  assert.deepEqual([said.app, said.version, said.proof.advisories], ["counted", 1, []]);
  assert.equal(said.proof.limits, undefined);
  assert.equal(said.proof.proofs, undefined);
});
