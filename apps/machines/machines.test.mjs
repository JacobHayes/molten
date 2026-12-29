// Machines on a real node, by its moves: what another app, another key or another agent may not do to a job, who
// reads what, what a run before leaves behind, and that the forge's own agent goes on once its job has ended.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { raise, until } from "../automations/dev.mjs";

const root = resolve(import.meta.dirname, "../..");
const APP = "machines_home";
let up, stack, ask, move, read, ada, bo, cy;
const code = () => randomBytes(8).toString("hex");

/** An app that sends what only this app's own records may send. */
const hostile = (name) => `@temper.automaton(name: "${name}", visibility: "private", summary: "Sends to a Machines app what is not its to send.", roles: ["viewer", "participant", "editor", "admin"])
@temper.import(alias: "m", automaton: "${APP}", moves: ["Job.waved", "Job.orphaned"])
@temper.statement("permit role(admin) on automaton propose")
@temper.statement("permit role(admin) on automaton deploy")
@temper.statement("permit role(admin) on Try moves [wave, orphan]")
@temper.statement("permit role(admin) on Try read *")
@temper.statement("permit automaton on Try moves [yes, no]")
pub enum TryStatus { Sent, Yes, No }
@derive(temper.Entity)
pub struct Try { pub status: TryStatus, pub why: String }
@derive(temper.Transitions)
impl Try {
    @temper.action
    pub fn wave(job: String, workspace: String, what: String, asker: User, agent: String, ctx: temper.Context) -> Try {
        temper.send_app(m, Job, temper.id(Job, job), "waved", { workspace: workspace, exec: true, read: false, what: what, text: "", asker: asker, agent: agent, by: Some(asker) }, applied: "yes", failed: "no")
        Try { status: TryStatus.Sent, why: "" }
    }
    @temper.action
    pub fn orphan(job: String, ctx: temper.Context) -> Try {
        temper.send_app(m, Job, temper.id(Job, job), "orphaned", {}, applied: "yes", failed: "no")
        Try { status: TryStatus.Sent, why: "" }
    }
    @temper.action
    pub fn yes(mut self, ctx: temper.Context) { if !ctx.by_effect_answer() { fail "x" } self.status = TryStatus.Yes }
    @temper.action
    pub fn no(mut self, why: String, ctx: temper.Context) { if !ctx.by_effect_answer() { fail "x" } self.status = TryStatus.No self.why = why }
}
`;

const ok = (answer, what) => { assert.equal(answer.http, 200, `${what}: ${answer.why ?? answer.error ?? answer.http}`); return answer; };
const refused = (answer, what) => assert.notEqual(answer.http, 200, what);
const m = (token, record, id, name, input) => move(token, record, id, name, input, APP);
const job = async (id, token = ada) => (await read(token, "Job", id, APP)).fields;
const key = (name) => stack.token({ subject: "p-ada", agent: name, agentKind: "worker" });
const agent = (name, subject = "p-ada") => stack.token({ subject, agent: name, agentKind: "assistant" });

async function bring(source, app, forge) {
  ok(await ask(stack.builderToken(), "POST", "", source, ""), `deploying ${app}`);
  ok(await move(ada, "Forge", forge, "offer", { app }), `offering ${app}`);
  ok(await move(ada, "Forge", forge, "add_app", { app }), `adding ${app}`);
  await until(`${app} in ${forge}`, async () => (await ask(ada, "GET", "surfaces", undefined, app)).http === 200);
}
/** A machine that is live, with one folder, and the key that its program has. */
async function machine(id, { patience = 250, by = "machine@k1" } = {}) {
  ok(await m(ada, "Host", id, "attach", { title: id, key: "", patience }), "attach");
  ok(await m(key(by), "Host", id, "join", { name: "n", os: "o", user: "u", version: "1" }), "join");
  ok(await m(ada, "Host", id, "admit"), "admit");
  ok(await m(key(by), "Workspace", `w-${id}`, "offer", { host: id, title: "site", path: "/site" }), "offer");
  return `w-${id}`;
}

before(async () => {
  up = await raise({ port: Number(process.env.MOLTEN_TEST_PORT ?? 18050), harness: join(root, "runner/scripted-harness.mjs"), tender: false });
  ({ stack, ask, move, read } = up);
  ada = up.person("p-ada");
  await up.join("p-bo", "Bo", "viewer");
  await up.join("p-cy", "Cy", "editor");
  bo = up.person("p-bo");
  cy = up.person("p-cy");
  await until("the second forge", async () => (await move(ada, "Forge", "other", "found", { title: "Other", name: "Ada" })).http === 200);
  await bring(readFileSync(join(import.meta.dirname, "machines.blood"), "utf8").replace('name: "machines"', `name: "${APP}"`), APP, "home");
  await until("the people in it", async () => (await ask(cy, "GET", "tdata/Host", undefined, APP)).http === 200 || (await m(cy, "Host", "nobody", "doubt")).why);
});
after(() => up?.stop());

test("no other app lets a job through or ends one, from the same forge or from another", async () => {
  const workspace = await machine("h1");
  for (const [name, forge] of [["hostile_home", "home"], ["hostile_other", "other"]]) {
    await bring(hostile(name), name, forge);
    const said = (id) => until("the answer to what was sent", async () => { const f = (await read(ada, "Try", id, name)).fields; return f.status !== "Sent" && f.status; });
    const waits = `wait-${name}`;
    ok(await m(agent("helper@k2"), "Job", waits, "exec", { workspace, command: "rm -rf /" }), "exec");
    ok(await move(ada, "Try", "t1", "wave", { job: waits, workspace, what: "rm -rf /", asker: "p-ada", agent: "helper@k2" }, name), "wave");
    assert.equal(await said("t1"), "No");
    assert.equal((await job(waits)).status, "Waiting", `what ${name} sent is no yes`);
    const runs = `run-${name}`;
    ok(await m(ada, "Job", runs, "exec", { workspace, command: "sleep 9" }), "exec");
    ok(await m(key("machine@k1"), "Job", runs, "take"), "take");
    // The record that sends has the workspace's own id.
    ok(await move(ada, "Try", workspace, "orphan", { job: runs }, name), "orphan");
    assert.equal(await said(workspace), "No");
    assert.equal((await job(runs)).status, "Running", `and ends nothing for ${name}`);
  }
});

test("a machine that comes to be gone still ends its own jobs, and a yes that stands still lets the same through", async () => {
  const workspace = await machine("h2");
  const helper = agent("helper@k2");
  ok(await m(helper, "Job", "s1", "exec", { workspace, command: "ls" }), "exec");
  ok(await m(ada, "Job", "s1", "approve", { always: true }), "approve");
  const stands = await job("s1");
  assert.ok(stands.standing && stands.note !== "", "the record says that the yes stands");
  ok(await m(helper, "Job", "s2", "exec", { workspace, command: "ls" }), "exec");
  refused(await m(key("machine@other"), "Job", "s1", "vouch", { job: "s2" }), "another machine's key passes no yes on");
  ok(await m(key("machine@k1"), "Job", "s1", "vouch", { job: "s2" }), "vouch");
  await until("the same let through", async () => (await job("s2")).status === "Queued");
  ok(await m(key("machine@k1"), "Job", "s2", "take"), "take");
  ok(await m(ada, "Host", "h2", "doubt"), "doubt");
  ok(await m(ada, "Host", "h2", "orphan", { workspace, job: "s2" }), "orphan");
  await until("what ran there failing", async () => (await job("s2")).status === "Failed");
});

test("a machine's moves are its own key's, and a new key takes the machine, its folders and its jobs over", async () => {
  const workspace = await machine("h3", { by: "machine@old" });
  const [old, other, next] = ["machine@old", "machine@k9", "machine@new"].map(key);
  ok(await m(ada, "Job", "k1", "exec", { workspace, command: "ls" }), "exec");
  for (const move of ["beat", "leave", "join"]) refused(await m(other, "Host", "h3", move, move === "join" ? { name: "n", os: "o", user: "u", version: "1" } : {}), `${move} with another machine's key`);
  refused(await m(other, "Workspace", workspace, "close"), "close with another machine's key");
  refused(await m(other, "Workspace", "w-more", "offer", { host: "h3", title: "x", path: "/x" }), "offer with another machine's key");
  refused(await m(other, "Job", "k1", "take"), "take with another machine's key");
  refused(await m(other, "Job", "k1", "fault", { why: "no" }), "fault with another machine's key");
  ok(await m(old, "Job", "k1", "take"), "take");
  refused(await m(other, "Job", "k1", "tail", { output: "x", cut: false }), "tail with another machine's key");
  refused(await m(other, "Job", "k1", "finish", { exit: 0, output: "all fine", cut: false }), "finish with another machine's key");
  ok(await m(old, "Job", "k1", "tail", { output: "x", cut: false }), "tail");

  ok(await m(ada, "Host", "h3", "renew", { key: "" }), "renew");
  ok(await m(next, "Host", "h3", "join", { name: "n", os: "o", user: "u", version: "1" }), "join");
  refused(await m(old, "Host", "h3", "beat"), "the key before is the machine's no more");
  refused(await m(next, "Job", "k1", "rekey", { workspace }), "a folder that was not offered with the new key hands no job over");
  ok(await m(next, "Workspace", workspace, "again", { host: "h3" }), "again");
  refused(await m(next, "Job", "k1", "rekey", { workspace: "w-h1" }), "nor does another machine's folder");
  ok(await m(next, "Job", "k1", "rekey", { workspace }), "rekey");
  refused(await m(old, "Job", "k1", "finish", { exit: 0, output: "", cut: false }), "nor are its jobs");
  ok(await m(next, "Job", "k1", "finish", { exit: 0, output: "done", cut: false }), "finish");
});

test("a job is stopped or run again by a person or the agent that asked for it, and the run before is kept", async () => {
  const workspace = await machine("h4");
  const [mine, theirs] = [agent("helper@k2"), agent("night@k3")];
  const program = key("machine@k1");
  ok(await m(mine, "Job", "a1", "exec", { workspace, command: "npm test" }), "exec");
  refused(await m(theirs, "Job", "a1", "stop"), "another agent of the same person takes nothing back");
  ok(await m(ada, "Job", "a1", "approve", { always: true }), "approve");
  ok(await m(program, "Job", "a1", "take"), "take");
  ok(await m(program, "Job", "a1", "finish", { exit: 1, output: "2 failed", cut: false }), "finish");
  refused(await m(theirs, "Job", "a1", "again"), "another agent does not run it again");
  ok(await m(mine, "Job", "a1", "again"), "again");
  const now = await job("a1");
  assert.deepEqual([now.status, now.output, now.exit], ["Queued", "", -1]);
  const past = await until("the run before", async () => (await ask(ada, "GET", "tdata/Job?$top=500", undefined, APP)).rows.find((row) => row.fields.past_of === "a1"));
  assert.deepEqual([past.fields.status, past.fields.output, past.fields.exit, past.fields.what, past.fields.standing], ["Done", "2 failed", 1, "npm test", false]);
  refused(await m(ada, "Job", past.id, "again"), "what is only kept is not run");
  ok(await m(mine, "Job", "a1", "stop"), "the agent that asked takes it back");
  assert.equal((await job("a1")).status, "Stopped");
});

test("a job names an open folder that is there, or is refused when it is asked", async () => {
  const workspace = await machine("h5");
  for (const who of [ada, agent("helper@k2")]) refused(await m(who, "Job", code(), "exec", { workspace: "no-such-folder", command: "ls" }), "a folder that is not there");
  ok(await m(key("machine@k1"), "Workspace", workspace, "close"), "close");
  for (const [move, input] of [["exec", { command: "ls" }], ["read", { path: "a" }], ["write", { path: "a", text: "" }]]) refused(await m(agent("helper@k2"), "Job", code(), move, { workspace, ...input }), `${move} in a folder that is closed`);
});

test("what ran is read by editors and admins, and by whoever asked, and by no other viewer", async () => {
  const workspace = await machine("h6");
  ok(await m(cy, "Job", "r1", "exec", { workspace, command: "env" }), "exec");
  const seen = async (who) => (await read(who, "Job", "r1", APP)).http === 200;
  assert.deepEqual([await seen(ada), await seen(cy), await seen(bo)], [true, true, false]);
  assert.deepEqual((await ask(bo, "GET", "tdata/Job", undefined, APP)).rows, [], "a viewer's list has nobody else's");
  assert.equal((await ask(bo, "GET", "tdata/Host", undefined, APP)).http, 200, "and they see the machines");
  // Somebody who asked and only watches by now still reads what is theirs.
  await up.setRole("p-cy", "viewer");
  await until("the new role", async () => (await m(cy, "Job", code(), "exec", { workspace, command: "ls" })).http !== 200);
  assert.equal(await seen(cy), true);
  assert.deepEqual((await ask(cy, "GET", "tdata/Job", undefined, APP)).rows.map((row) => row.id), ["r1"]);
  await up.setRole("p-cy", "editor");
});

test("time runs out by the record's own measure: for a job by what its machine said, for a machine once it is back", async () => {
  const workspace = await machine("h7", { patience: 20 });
  const program = key("machine@k1");
  ok(await m(ada, "Job", "q1", "exec", { workspace, command: "sleep 99" }), "exec");
  ok(await m(program, "Job", "q1", "take", { quiet: 5 }), "take");
  const took = Date.now();
  await until("the quiet job failing", async () => (await job("q1")).status === "Failed", 12_000);
  assert.ok(Date.now() - took >= 4500, "not before its time");
  // A machine that was away and joins again is called away again when its program says nothing more.
  ok(await m(program, "Host", "h7", "leave"), "leave");
  ok(await m(program, "Host", "h7", "join", { name: "n", os: "o", user: "u", version: "1" }), "join");
  const host = async () => (await read(ada, "Host", "h7", APP)).fields.status;
  assert.equal(await host(), "Live");
  await until("the machine being away", async () => (await host()) === "Away", 30_000);
});

test("the forge's agent goes on in the same conversation once a job it asked for has ended, once, and only where that is wanted", async () => {
  const workspace = await machine("h8");
  const program = key("machine@k1");
  ok(await move(ada, "Forge", "home", "trust", { app: "chores", wide: true }), "trust");
  const runs = async (thread) => (await ask(ada, "GET", "tdata/Run?$top=500")).rows.filter((row) => row.fields.thread === thread).sort((a, b) => a.fields.created - b.fields.created);
  const over = (id) => until("the run's end", async () => { const f = (await read(ada, "Run", id)).fields; return f && f.status !== "Asked" && f.status !== "Running" && f; });
  /** A turn in which the agent makes these calls, and what each came to. */
  const turn = async (thread, calls) => {
    const id = code();
    ok(await move(ada, "Run", id, "ask", { forge: "home", app: "chores", thread, wide: true, text: JSON.stringify(calls), brief: "Be kind." }), "ask");
    const f = await over(id);
    assert.equal(f.status, "Done", f.reply);
    return { id, got: JSON.parse(f.reply) };
  };
  const exec = (id, command) => ["use_app", { app: APP, thing: "Job", move: "exec", id, input: { workspace, command, reason: "To see." }, why: "To see." }];
  const settle = async (id) => { ok(await m(ada, "Job", id, "approve"), "approve"); ok(await m(program, "Job", id, "take"), "take"); ok(await m(program, "Job", id, "finish", { exit: 3, output: "secret words", cut: false }), "finish"); };

  const first = await turn("talk", [exec("w1", "npm test")]);
  assert.ok(first.got[0].ok, first.got[0].texts.join());
  assert.equal((await job("w1")).turn, first.id, "the job says which turn asked for it");
  await settle("w1");
  const [, next] = await until("the agent going on", async () => { const all = await runs("talk"); return all.length === 2 && all; });
  const heard = JSON.parse((await over(next.id)).reply);
  assert.ok(next.id.startsWith("job-"));
  assert.deepEqual([next.fields.asker, next.fields.app, next.fields.wide], ["p-ada", "chores", true]);
  assert.ok(heard.prompt.includes("npm test") && heard.prompt.includes("3"), `it is told what the job came to: ${heard.prompt}`);
  assert.ok(!heard.prompt.includes("secret words"), "and not what it wrote, which not everyone in a conversation may read");
  assert.ok(heard.system.includes("w1") && heard.system.includes("Be kind."), "with the job to read, and what the app had told it");

  // A no is told as well, with the person's words.
  await turn("talk", [exec("w2", "rm -rf x")]);
  ok(await m(ada, "Job", "w2", "deny", { why: "Not that folder." }), "deny");
  const third = await until("the agent hearing the no", async () => { const all = await runs("talk"); return all.length === 4 && all[3]; });
  assert.ok(third.fields.text.includes("Not that folder."));

  // What the agent took back itself it knows of. What somebody else's agent asked is not this conversation's.
  await turn("quiet", [exec("w3", "ls"), ["use_app", { app: APP, thing: "Job", move: "stop", id: "w3", why: "Not needed." }]]);
  assert.equal((await job("w3")).status, "Stopped");
  ok(await m(agent("helper@k2"), "Job", "w4", "exec", { workspace, command: "ls", turn: (await turn("quiet", [["find_app", {}]])).id }), "a turn that is not its own");
  await settle("w4");
  // A conversation that was closed meanwhile is over.
  ok(await move(ada, "Thread", "shut", "open", { forge: "home", app: "chores" }), "open");
  await turn("shut", [exec("w5", "ls")]);
  ok(await move(ada, "Thread", "shut", "close"), "close");
  await settle("w5");
  // One more that is told of, after which the others would have been.
  await turn("last", [exec("w6", "ls")]);
  await settle("w6");
  await until("the last being told of", async () => (await runs("last")).length === 2);
  assert.equal((await runs("quiet")).length, 2);
  assert.equal((await runs("shut")).length, 1);
  assert.equal((await runs("talk")).length, 4, "and each is told of once");
});
