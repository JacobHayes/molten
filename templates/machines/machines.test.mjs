// Machines on a real node, by its moves: what another app, another key, another agent or another forge may not do to a
// machine and its jobs, who may use a machine and who reads what, what a run before leaves behind, that its program works with a real key and with
// the ones after it, and that the forge's own agent goes on once its job has ended.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { AUDIENCE } from "../../cli/install.mjs";
import { MOVES, redeem, startMachine } from "../../machine/quicksilver-machine.mjs";
import { atGateway } from "../../system/address.mjs";
import { raise, until } from "../automations/dev.mjs";

const root = resolve(import.meta.dirname, "../..");
const APP = "machines";
let up, stack, ask, move, read, ada, bo, cy;
const code = () => randomBytes(8).toString("hex");

/** An app that sends to Machines what only its own timers and records make. */
const HOSTILE = `@temper.automaton(name: "hostile", visibility: "private", summary: "Sends to a Machines app what is not its to send.", roles: ["viewer", "participant", "editor", "admin"])
@temper.import(alias: "m", automaton: "machines", moves: ["Job.waved", "Job.orphaned", "Job.stall", "Host.lapse"])
@temper.statement("permit role(admin) on automaton propose")
@temper.statement("permit role(admin) on automaton deploy")
@temper.statement("permit role(admin) on Try moves [wave, orphan, stall, lapse]")
@temper.statement("permit role(admin) on Try read *")
@temper.statement("permit itself on Try moves [yes, no]")
pub enum TryStatus { Sent, Yes, No }
@derive(temper.Entity)
pub struct Try { pub status: TryStatus }
@derive(temper.Transitions)
impl Try {
    @temper.action
    pub fn wave(job: String, machine: String, what: String, requester: User, agent: String) -> Try {
        temper.send_app(m, Job, temper.id(Job, job), "waved", { machine: machine, folder: "", exec: true, read: false, what: what, text: "", requester: requester, agent: agent, by: Some(requester) }, applied: "yes", failed: "no")
        Try { status: TryStatus.Sent }
    }
    @temper.action
    pub fn orphan(job: String) -> Try {
        temper.send_app(m, Job, temper.id(Job, job), "orphaned", {}, applied: "yes", failed: "no")
        Try { status: TryStatus.Sent }
    }
    @temper.action
    pub fn stall(job: String) -> Try {
        temper.send_app(m, Job, temper.id(Job, job), "stall", {}, applied: "yes", failed: "no")
        Try { status: TryStatus.Sent }
    }
    @temper.action
    pub fn lapse(host: String) -> Try {
        temper.send_app(m, Host, temper.id(Host, host), "lapse", {}, applied: "yes", failed: "no")
        Try { status: TryStatus.Sent }
    }
    @temper.action
    pub fn yes(mut self) { self.status = TryStatus.Yes }
    @temper.action
    pub fn no(mut self) { self.status = TryStatus.No }
}
`;

const ok = (answer, what) => { assert.equal(answer.http, 200, `${what}: ${answer.why ?? answer.error ?? answer.http}`); return answer; };
const refused = (answer, what) => assert.notEqual(answer.http, 200, what);
const m = (token, record, id, name, input) => move(token, record, id, name, input, APP);
const job = async (id, token = ada) => (await read(token, "Job", id, APP)).fields;
const key = (name) => stack.token({ subject: "p-ada", tenant: "home", agent: name, agentKind: "worker" });
const agent = (name, subject = "p-ada") => stack.token({ subject, tenant: "home", agent: name, agentKind: "assistant" });
/** What a program says of its machine as it joins. */
const IS = { name: "n", os: "o", user: "u", version: "1", program: "quicksilver machine", programs: "", key_ends: Date.now() + 30 * 86_400_000, on_server: false };

/** A machine of Ada's that is live, and the key that its program has. */
async function machine(id, { patience = 250, by = "machine@k1" } = {}) {
  ok(await m(ada, "Host", id, "attach", { title: id, key: "", patience }), "attach");
  ok(await m(key(by), "Host", id, "join", IS), "join");
  ok(await m(ada, "Host", id, "admit"), "admit");
  return id;
}

before(async () => {
  up = await raise({ port: Number(process.env.QUICKSILVER_TEST_PORT ?? 18050), harness: join(root, "runner/scripted-harness.mjs"), tender: false });
  ({ stack, ask, move, read } = up);
  ada = up.person("p-ada");
  await up.join("p-bo", "Bo", "viewer");
  await up.join("p-cy", "Cy", "editor");
  await up.join("p-di", "Di");
  bo = up.person("p-bo");
  cy = up.person("p-cy");
  await up.install("machines");
  await up.found("other", "Other");
  await up.install("machines", { forge: "other" });
});
after(() => up?.stop());

test("no other app of the forge makes the moves that are this app's own", async () => {
  const host = await machine("h1");
  await up.deploy(HOSTILE, "hostile");
  ok(await m(agent("helper@k2"), "Job", "waits", "exec", { machine: host, command: "rm -rf /" }), "exec");
  ok(await m(ada, "Job", "runs", "exec", { machine: host, command: "sleep 9" }), "exec");
  ok(await m(key("machine@k1"), "Job", "runs", "take", { machine: host, quiet: 90 }), "take");
  // The one that is let to the machine from a record with the machine's id.
  for (const [id, tries, input] of [
    ["t1", "wave", { job: "waits", machine: host, what: "rm -rf /", requester: "p-ada", agent: "helper@k2" }], ["t2", "stall", { job: "runs" }], ["t3", "lapse", { host: "h1" }],
    [host, "orphan", { job: "runs" }],
  ]) {
    ok(await move(ada, "Try", id, tries, input, "hostile"), tries);
    assert.equal(await until(`the answer to ${tries}`, async () => { const { status } = (await read(ada, "Try", id, "hostile")).fields; return status !== "Sent" && status; }), "No", tries);
  }
  assert.deepEqual([(await job("waits")).status, (await job("runs")).status], ["Waiting", "Running"]);
  assert.equal((await read(ada, "Host", "h1", APP)).fields.status, "Live");
});

test("a machine's program works with the key of its code and with the next one, in its own forge alone, until the key is taken back", async () => {
  // As the Machines page and the shell ask for it: a key's record, and a code that stands for the key.
  ok(await move(ada, "AgentKey", "real", "make", { name: "Machine: Box", forge: "home" }), "the key's record");
  const session = stack.token({ subject: "p-ada", audience: `${AUDIENCE}/session` });
  const said = await fetch(`${stack.url.gateway}/auth/key`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: `temper_session=${session}`, Origin: stack.url.gateway }, body: JSON.stringify({ key: "real", tenant: "home", apps: [APP], agent: "machine", agent_kind: "worker", moves: MOVES.map((one) => `${APP}/${one}`), as_code: true }) });
  const { code: once } = await said.json();
  assert.equal(said.status, 200);
  const traded = await redeem(stack.url.gateway, once);
  assert.deepEqual([traded.forge, traded.app], ["home", APP], "the key says whose Machines it is for");
  await assert.rejects(redeem(stack.url.gateway, once), "and is given once");

  ok(await m(ada, "Host", "box", "attach", { title: "Box", key: "real" }), "attach");
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "quicksilver-machine-")));
  const config = { url: stack.url.gateway, host: "box", ...traded };
  const heard = [];
  const machine = startMachine(config, { log: () => {}, renewed: (now, was) => heard.push(was), refused: (now, why) => heard.push(why) });
  try {
    const host = async () => (await read(ada, "Host", "box", APP)).fields;
    await until("it joining", async () => (await host()).status === "Joined");
    assert.equal((await host()).on_server, true, "the program finds out that this server runs on its machine");
    ok(await m(ada, "Host", "box", "allow"), "Ada owns the server");
    ok(await m(ada, "Host", "box", "admit"), "admit");
    const runs = async (id, who = ada) => { ok(await m(who, "Job", id, "exec", { machine: "box", folder, command: "pwd" }), "exec"); await until(`${id} running`, async () => { const f = await job(id); return f.status === "Done" && f.output === `${folder}\n`; }); };
    await runs("b1");

    const { key_ends: ends, program_key: name } = await host();
    await new Promise((r) => setTimeout(r, 1100)); // a key ends at a whole second
    assert.equal(await machine.renew(), true);
    assert.deepEqual(heard, [traded.key]);
    assert.ok(config.key !== traded.key && (await host()).key_ends > ends);
    assert.equal((await host()).program_key, name, "it is the same agent to the forge");
    await runs("b2");
    // Somebody it was shared with a moment ago is served at once.
    ok(await m(ada, "Host", "box", "share", { people: ["p-cy"], everyone: false }), "share");
    await runs("b4", cy);

    const elsewhere = (method, path) => fetch(`${stack.url.gateway}${atGateway("other", APP)}/tdata/${path}`, { method, headers: { Authorization: `Bearer ${config.key}`, "Idempotency-Key": code() }, body: method === "POST" ? "{}" : undefined });
    ok(await move(up.person("p-ada", "other"), "Host", "box", "attach", { title: "Box", key: "" }, "other/machines"), "a machine of the same id in the other forge");
    assert.deepEqual([(await elsewhere("GET", "Host")).status, (await elsewhere("GET", "Host('box')")).status, (await elsewhere("POST", "Host('box')/App.beat")).status], [403, 403, 403]);

    ok(await move(ada, "AgentKey", "real", "revoke"), "revoke");
    const none = await fetch(`${stack.url.gateway}/auth/renew`, { method: "POST", headers: { Authorization: `Bearer ${config.key}` } });
    assert.deepEqual([none.status, (await none.json()).code], [401, "delegation_ended"]);
    ok(await m(ada, "Job", "b3", "exec", { machine: "box", command: "echo here" }), "exec");
    await until("its program stopping", async () => heard.length > 1);
    await machine.done;
    assert.equal((await job("b3")).status, "Queued", "and nothing more is run with it");
  } finally {
    await machine.stop({ quietly: true });
    rmSync(folder, { recursive: true, force: true });
  }
});

test("a machine that comes to be gone still ends its own jobs, and a yes that stands still lets the same through", async () => {
  const host = await machine("h2");
  const helper = agent("helper@k2");
  ok(await m(helper, "Job", "s1", "exec", { machine: host, command: "ls" }), "exec");
  ok(await m(ada, "Job", "s1", "approve", { always: true }), "approve");
  const stands = await job("s1");
  assert.ok(stands.standing && stands.note !== "", "the record says that the yes stands");
  ok(await m(helper, "Job", "s2", "exec", { machine: host, command: "ls" }), "exec");
  refused(await m(key("machine@other"), "Job", "s1", "vouch", { job: "s2" }), "another machine's key passes no yes on");
  ok(await m(key("machine@k1"), "Job", "s1", "vouch", { job: "s2" }), "vouch");
  await until("the same let through", async () => (await job("s2")).status === "Queued");
  ok(await m(key("machine@k1"), "Job", "s2", "take", { machine: host, quiet: 90 }), "take");
  ok(await m(ada, "Host", "h2", "doubt"), "doubt");
  ok(await m(ada, "Host", "h2", "orphan", { job: "s2" }), "orphan");
  await until("what ran there failing", async () => (await job("s2")).status === "Failed");
});

test("a machine's moves are its own key's, and a new key takes the machine and its jobs over", async () => {
  const host = await machine("h3", { by: "machine@old" });
  const [old, other, next] = ["machine@old", "machine@k9", "machine@new"].map(key);
  ok(await m(ada, "Job", "k1", "exec", { machine: host, command: "ls" }), "exec");
  for (const move of ["beat", "leave", "join"]) refused(await m(other, "Host", "h3", move, move === "join" ? IS : {}), `${move} with another machine's key`);
  refused(await m(other, "Job", "k1", "take", { machine: host, quiet: 90 }), "take with another machine's key");
  refused(await m(other, "Job", "k1", "fault", { why: "no" }), "fault with another machine's key");
  ok(await m(old, "Job", "k1", "take", { machine: host, quiet: 90 }), "take");
  refused(await m(other, "Job", "k1", "tail", { output: "x", cut: false }), "tail with another machine's key");
  refused(await m(other, "Job", "k1", "finish", { exit: 0, output: "all fine", cut: false }), "finish with another machine's key");
  ok(await m(old, "Job", "k1", "tail", { output: "x", cut: false }), "tail");

  ok(await m(ada, "Host", "h3", "renew", { key: "" }), "renew");
  refused(await m(next, "Job", "k1", "rekey", { machine: host }), "a key that the machine has not joined with takes no job over");
  ok(await m(next, "Host", "h3", "join", IS), "join");
  refused(await m(old, "Host", "h3", "beat"), "the key before is the machine's no more");
  refused(await m(next, "Job", "k1", "rekey", { machine: "h1" }), "nor does another machine's record");
  ok(await m(next, "Job", "k1", "rekey", { machine: host }), "rekey");
  refused(await m(old, "Job", "k1", "finish", { exit: 0, output: "", cut: false }), "nor are its jobs");
  ok(await m(next, "Job", "k1", "finish", { exit: 0, output: "done", cut: false }), "finish");
});

test("a job is stopped or run again by a person or the agent that asked for it, and the run before is kept", async () => {
  const host = await machine("h4");
  const [mine, theirs] = [agent("helper@k2"), agent("night@k3")];
  const program = key("machine@k1");
  ok(await m(mine, "Job", "a1", "exec", { machine: host, command: "npm test" }), "exec");
  refused(await m(theirs, "Job", "a1", "stop"), "another agent of the same person takes nothing back");
  ok(await m(ada, "Job", "a1", "approve", { always: true }), "approve");
  ok(await m(program, "Job", "a1", "take", { machine: host, quiet: 90 }), "take");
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
  // Why one failed is there for whoever reads it after the yes was taken back, and not once it is run again.
  ok(await m(mine, "Job", "a1", "again"), "again");
  ok(await m(program, "Job", "a1", "fault", { why: "There is no such folder." }), "fault");
  ok(await m(ada, "Job", "a1", "again"), "again");
  assert.notEqual((await job("a1")).note, "There is no such folder.");
  ok(await m(program, "Job", "a1", "fault", { why: "Nor now." }), "fault");
  ok(await m(ada, "Job", "a1", "revoke"), "revoke");
  assert.equal((await job("a1")).note, "Nor now.");
});

const ASKS = [["exec", { command: "ls" }], ["read", { path: "a" }], ["write", { path: "a", text: "" }]];

test("a job names a machine that is there and was admitted, or is refused when it is asked", async () => {
  const program = key("machine@k1");
  ok(await m(ada, "Host", "h5", "attach", { title: "h5", key: "" }), "attach");
  ok(await m(program, "Host", "h5", "join", IS), "join");
  for (const who of [ada, agent("helper@k2")]) for (const id of ["no-such-machine", "h5"]) refused(await m(who, "Job", code(), "exec", { machine: id, command: "ls" }), `asked of ${id}`);
  ok(await m(ada, "Host", "h5", "admit"), "admit");
  for (const [move, input] of ASKS) ok(await m(agent("helper@k2"), "Job", code(), move, { machine: "h5", ...input }), `${move} on a machine that is there`);
  ok(await m(ada, "Host", "h5", "retire"), "retire");
  for (const [move, input] of ASKS) refused(await m(agent("helper@k2"), "Job", code(), move, { machine: "h5", ...input }), `${move} on a machine that was removed`);
});

test("a machine is its keeper's alone until they share it, whatever anybody's role is, and theirs alone again once they stop", async () => {
  // Cy, an editor, attaches a machine. Ada is an admin, Di a participant and Bo a viewer.
  const program = stack.token({ subject: "p-cy", tenant: "home", agent: "machine@cy", agentKind: "worker" });
  ok(await m(cy, "Host", "cys", "attach", { title: "Cy's laptop", key: "" }), "attach");
  ok(await m(program, "Host", "cys", "join", IS), "join");
  refused(await m(ada, "Host", "cys", "admit"), "an admin admits nobody else's");
  ok(await m(cy, "Host", "cys", "admit"), "admit");
  const di = up.person("p-di");
  const asks = async (who, id = code()) => (await m(who, "Job", id, "exec", { machine: "cys", command: "env" })).http === 200;
  const sees = async (who, record = "Host", id = "cys") => (await read(who, record, id, APP)).http === 200;

  assert.deepEqual([await sees(cy), await sees(di), await sees(bo), await sees(ada)], [true, false, false, true], "an admin sees that it is there");
  assert.ok(!(await ask(di, "GET", "tdata/Host", undefined, APP)).rows.some((row) => row.id === "cys"));
  for (const who of [ada, di, bo, agent("helper@k2"), agent("d@k4", "p-di")]) for (const [move, input] of ASKS) refused(await m(who, "Job", code(), move, { machine: "cys", ...input }), move);
  for (const who of [ada, di, agent("c@k5", "p-cy"), program]) refused(await m(who, "Host", "cys", "share", { people: ["p-ada", "p-di"], everyone: true }), "nobody but its keeper in person shares it");
  assert.ok(await asks(cy, "cy1"));
  assert.deepEqual([await sees(cy, "Job", "cy1"), await sees(ada, "Job", "cy1")], [true, false], "what ran there is not an admin's to read");

  ok(await m(cy, "Host", "cys", "share", { people: ["p-di"], everyone: false }), "share");
  assert.deepEqual([await sees(di), await asks(di, "di1"), await asks(ada)], [true, true, false]);
  assert.deepEqual([await sees(di, "Job", "cy1"), await sees(cy, "Job", "di1"), await sees(ada, "Job", "di1")], [false, true, false], "each reads their own, and the keeper all");
  refused(await m(di, "Host", "cys", "share", { people: ["p-di", "p-ada"], everyone: false }), "somebody it is shared with shares it no further");
  refused(await m(di, "Host", "cys", "retire"), "or removes it");
  // Di's agent asks, and Di or the keeper says yes. Ada does not.
  const helper = agent("d@k4", "p-di");
  ok(await m(helper, "Job", "di2", "exec", { machine: "cys", command: "ls" }), "exec");
  refused(await m(ada, "Job", "di2", "approve"), "an admin's yes");
  ok(await m(di, "Job", "di2", "approve", { always: true }), "approve");

  ok(await m(cy, "Host", "cys", "share", { people: [], everyone: true }), "share");
  assert.deepEqual([await sees(bo), await asks(ada), await asks(bo)], [true, true, false], "the whole forge, of whom a viewer only looks on");

  // What was asked and allowed before starts only while its person may still use the machine.
  ok(await m(cy, "Host", "cys", "share", { people: [], everyone: false }), "share");
  assert.deepEqual([await sees(di), await asks(di), await asks(cy)], [false, false, true]);
  for (const id of ["di1", "di2"]) refused(await m(program, "Job", id, "take", { machine: "cys", quiet: 90 }), `take of ${id}`);
  refused(await m(program, "Job", "di1", "take", { machine: "h1", quiet: 90 }), "nor by another machine's record");
  ok(await m(program, "Job", "cy1", "take", { machine: "cys", quiet: 90 }), "take");
  ok(await m(ada, "Host", "cys", "retire"), "an admin removes a machine");
});

test("the machine that the server runs on takes the yes of an owner of the server, who may do nothing else with it", async () => {
  const program = stack.token({ subject: "p-cy", tenant: "home", agent: "machine@cy", agentKind: "worker" });
  ok(await m(cy, "Host", "own", "attach", { title: "The server", key: "" }), "attach");
  ok(await m(program, "Host", "own", "join", { ...IS, on_server: true }), "join");
  refused(await m(cy, "Host", "own", "admit"), "whoever attached it does not own the server");
  for (const [who, what] of [[cy, "its keeper"], [up.person("p-di"), "somebody else"], [agent("helper@k2"), "an owner's agent"]]) refused(await m(who, "Host", "own", "allow"), `${what} allows nothing`);
  ok(await m(ada, "Host", "own", "allow"), "an owner allows it");
  refused(await m(ada, "Host", "own", "admit"), "and does not admit it");
  ok(await m(cy, "Host", "own", "admit"), "admit");
  refused(await m(ada, "Job", code(), "exec", { machine: "own", command: "ls" }), "or run anything there");
  ok(await m(program, "Host", "own", "join", { ...IS, on_server: true }), "join");
  assert.equal((await read(cy, "Host", "own", APP)).fields.status, "Live", "the yes holds");
  // The server comes to a machine that was admitted long ago.
  ok(await m(ada, "Host", "h9", "attach", { title: "h9", key: "" }), "attach");
  const its = key("machine@k1");
  ok(await m(its, "Host", "h9", "join", IS), "join");
  refused(await m(ada, "Host", "h9", "allow"), "one that is no server's needs no such yes");
  ok(await m(ada, "Host", "h9", "admit"), "admit");
  ok(await m(its, "Host", "h9", "join", { ...IS, on_server: true }), "join");
  refused(await m(ada, "Job", code(), "exec", { machine: "h9", command: "ls" }), "it waits for the yes from then on");
});

test("on full auto nothing that an agent asks waits, for whoever may use the machine, and its keeper alone says so", async () => {
  const host = await machine("h10");
  const [mine, theirs] = [agent("helper@k2"), agent("c@k5", "p-cy")];
  const asks = async (who) => { const id = code(); const said = await m(who, "Job", id, "exec", { machine: host, command: "ls" }); return said.http === 200 ? (await job(id)).status : "refused"; };
  ok(await m(ada, "Host", "h10", "share", { people: ["p-cy"], everyone: false }), "share");
  assert.deepEqual([await asks(mine), await asks(theirs)], ["Waiting", "Waiting"]);
  for (const who of [cy, mine, key("machine@k1")]) refused(await m(who, "Host", "h10", "set_auto", { auto: true }), "nobody but its keeper in person");
  ok(await m(ada, "Host", "h10", "set_auto", { auto: true }), "set_auto");
  assert.deepEqual([await asks(mine), await asks(theirs), await asks(agent("d@k4", "p-di"))], ["Queued", "Queued", "refused"]);
  const id = code();
  ok(await m(mine, "Job", id, "write", { machine: host, path: "a", text: "b" }), "write");
  assert.deepEqual([(await job(id)).by_agent, (await job(id)).agent], [true, "helper@k2"], "the log still says whose agent it was");
  ok(await m(ada, "Host", "h10", "set_auto", { auto: false }), "set_auto");
  assert.equal(await asks(mine), "Waiting");
});

test("the program itself does nothing for somebody the machine is not shared with", async () => {
  // A forge's admin can change its Machines app, so the program does not go by what that lets through. Here it is told
  // of a job that no Machines app of ours would have.
  const did = [];
  const host = { status: "Live", title: "Box", patience: 250, program_key: "machine@k", keeper: "p-ada", people: ["p-cy"], everyone: false };
  const asked = (requester, more = {}) => ({ status: "Queued", machine: "h", folder: "", kind: "Exec", what: "true", text: "", requester, agent: "", by_agent: false, answered_by: null, program_key: "machine@k", ...more });
  const rows = { own: asked("p-ada"), shared: asked("p-cy"), stranger: asked("p-eve"), waved: asked("p-ada", { by_agent: true, answered_by: "p-eve" }) };
  const server = createServer((request, response) => {
    const path = decodeURIComponent(request.url);
    const say = (body) => { response.writeHead(200, { "Content-Type": "application/json" }); response.end(JSON.stringify(body)); };
    if (path.includes("$events")) return path.includes("timeout_ms=0") ? say({ after: 1, rows: [] }) : setTimeout(() => say({ after: 1, rows: [] }), 300);
    if (path.includes("tdata/Job?")) return say({ rows: Object.entries(rows).map(([id, fields]) => ({ id, fields })) });
    const [, id, move] = /Job\('(\w+)'\)\/App\.(\w+)/.exec(path) ?? [];
    if (id) did.push(`${id} ${move}`);
    say({ id: "h", fields: host, rows: [] });
  });
  await new Promise((done) => server.listen(Number(process.env.QUICKSILVER_TEST_SERVICE_PORT ?? 0), "127.0.0.1", done));
  const machine = startMachine({ url: `http://127.0.0.1:${server.address().port}`, forge: "f", app: APP, host: "h", key: "k" }, { log: () => {} });
  try {
    await until("all four being dealt with", async () => Object.keys(rows).every((id) => did.some((one) => one === `${id} finish` || one === `${id} fault`)));
    assert.deepEqual(did.filter((one) => /finish|fault/.test(one)).sort(), ["own finish", "shared finish", "stranger fault", "waved fault"]);
    assert.ok(!did.includes("stranger take") && !did.includes("waved take"));
  } finally {
    await machine.stop({ quietly: true });
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});

test("what ran is read by whoever asked, also once they only watch", async () => {
  const host = await machine("h6");
  ok(await m(ada, "Host", "h6", "share", { people: ["p-cy"], everyone: false }), "share");
  ok(await m(cy, "Job", "r1", "exec", { machine: host, command: "env" }), "exec");
  await up.setRole("p-cy", "viewer");
  await until("the new role", async () => (await m(cy, "Job", code(), "exec", { machine: host, command: "ls" })).http !== 200);
  assert.equal((await read(cy, "Job", "r1", APP)).http, 200);
  await up.setRole("p-cy", "editor");
});

test("time runs out by the record's own measure: for a job by what its machine said, for a machine once it is back", async () => {
  const host = await machine("h7", { patience: 20 });
  const program = key("machine@k1");
  ok(await m(ada, "Job", "q1", "exec", { machine: host, command: "sleep 99" }), "exec");
  ok(await m(program, "Job", "q1", "take", { machine: host, quiet: 5 }), "take");
  const took = Date.now();
  await until("the quiet job failing", async () => (await job("q1")).status === "Failed", 12_000);
  assert.ok(Date.now() - took >= 4500, "not before its time");
  // A machine that was away and joins again is called away again when its program says nothing more.
  ok(await m(program, "Host", "h7", "leave"), "leave");
  ok(await m(program, "Host", "h7", "join", IS), "join");
  const status = async () => (await read(ada, "Host", "h7", APP)).fields.status;
  assert.equal(await status(), "Live");
  await until("the machine being away", async () => (await status()) === "Away", 30_000);
});

test("the forge's agent goes on in the same chat once a job it asked for has ended, once, and only where that is wanted", async () => {
  const host = await machine("h8");
  const program = key("machine@k1");
  ok(await move(ada, "Forge", "home", "trust", { app: "chores", wide: true }), "trust");
  const runs = async (thread) => (await ask(ada, "GET", "tdata/Run?$top=500")).rows.filter((row) => row.fields.thread === thread).sort((a, b) => a.fields.created - b.fields.created);
  const over = (id) => until("the run's end", async () => { const f = (await read(ada, "Run", id)).fields; return f && f.status !== "Queued" && f.status !== "Running" && f; });
  /** A turn in which the agent makes these calls, and what each came to. */
  const turn = async (thread, calls) => {
    const id = code();
    ok(await move(ada, "Run", id, "start", { forge: "home", app: "chores", thread, wide: true, text: JSON.stringify(calls), brief: "Be kind." }), "ask");
    const f = await over(id);
    assert.equal(f.status, "Done", f.reply);
    return { id, got: JSON.parse(f.reply) };
  };
  const exec = (id, command) => ["use_app", { app: APP, thing: "Job", move: "exec", id, input: { machine: host, command, reason: "To see." }, why: "To see." }];
  const settle = async (id) => { ok(await m(ada, "Job", id, "approve"), "approve"); ok(await m(program, "Job", id, "take", { machine: host, quiet: 90 }), "take"); ok(await m(program, "Job", id, "finish", { exit: 3, output: "secret words", cut: false }), "finish"); };

  const first = await turn("talk", [exec("w1", "npm test")]);
  assert.ok(first.got[0].ok, first.got[0].texts.join());
  assert.equal((await job("w1")).turn, first.id, "the job says which turn asked for it");
  await settle("w1");
  const [, next] = await until("the agent going on", async () => { const all = await runs("talk"); return all.length === 2 && all; });
  const heard = JSON.parse((await over(next.id)).reply);
  assert.ok(next.id.startsWith("job-"));
  assert.deepEqual([next.fields.user, next.fields.app, next.fields.wide], ["p-ada", "chores", true]);
  assert.ok(heard.prompt.includes("npm test") && heard.prompt.includes("3"), `it is told what the job came to: ${heard.prompt}`);
  assert.ok(!heard.prompt.includes("secret words"), "and not what it wrote, which not everyone in a chat may read");
  assert.ok(heard.system.includes("w1") && heard.system.includes("Be kind."), "with the job to read, and what the app had told it");

  // A no is told as well, with the person's words.
  await turn("talk", [exec("w2", "rm -rf x")]);
  ok(await m(ada, "Job", "w2", "deny", { why: "Not that folder." }), "deny");
  const third = await until("the agent hearing the no", async () => { const all = await runs("talk"); return all.length === 4 && all[3]; });
  assert.ok(third.fields.text.includes("Not that folder."));

  // What the agent took back itself it knows of. What somebody else's agent asked is not this chat's.
  await turn("quiet", [exec("w3", "ls"), ["use_app", { app: APP, thing: "Job", move: "stop", id: "w3", why: "Not needed." }]]);
  assert.equal((await job("w3")).status, "Stopped");
  ok(await m(agent("helper@k2"), "Job", "w4", "exec", { machine: host, command: "ls", turn: (await turn("quiet", [["find_app", {}]])).id }), "a turn that is not its own");
  await settle("w4");
  // A chat that was closed meanwhile is over.
  ok(await move(ada, "Chat", "shut", "open", { forge: "home", app: "chores" }), "open");
  await turn("shut", [exec("w5", "ls")]);
  ok(await move(ada, "Chat", "shut", "close"), "close");
  await settle("w5");
  // One more that is told of, after which the others would have been.
  await turn("last", [exec("w6", "ls")]);
  await settle("w6");
  await until("the last being told of", async () => (await runs("last")).length === 2);
  assert.equal((await runs("quiet")).length, 2);
  assert.equal((await runs("shut")).length, 1);
  assert.equal((await runs("talk")).length, 4, "and each is told of once");
});

test("the forge's agent runs a command on a machine and has what it wrote, waits for a yes in between turns, and is told once", async () => {
  const program = key("machine@k1");
  const ended = async (id) => until("the run's end", async () => { const f = (await read(ada, "Run", id)).fields; return f && f.status !== "Queued" && f.status !== "Running" && f; });
  const begin = async (thread, args) => { const id = code(); ok(await move(ada, "Run", id, "start", { forge: "home", app: "chores", thread, wide: true, text: JSON.stringify([["run_on_machine", args]]), brief: "" }), "ask"); return id; };
  const came = async (id) => { const f = await ended(id); assert.equal(f.status, "Done", f.reply); return { f, ...JSON.parse(f.reply)[0] }; };
  const asked = (command, status) => until(`${command} being ${status}`, async () => (await ask(ada, "GET", "tdata/Job?$top=500", undefined, APP)).rows.find((row) => row.fields.what === command && row.fields.status === status));
  const runs = async (thread) => (await ask(ada, "GET", "tdata/Run?$top=500")).rows.filter((row) => row.fields.thread === thread);
  await machine("h11");
  ok(await m(ada, "Host", "h11", "set_auto", { auto: true }), "set_auto");

  // On full auto the answer of the tool is what the command wrote.
  const first = await begin("direct", { machine: "H11", command: "df -h /", folder: "/srv", reason: "To see." });
  const one = await asked("df -h /", "Queued");
  assert.deepEqual([one.fields.machine, one.fields.folder, one.fields.reason, one.fields.turn], ["h11", "/srv", "To see.", first]);
  ok(await m(program, "Job", one.id, "take", { machine: "h11", quiet: 90 }), "take");
  ok(await m(program, "Job", one.id, "finish", { exit: 0, output: "91% full", cut: false }), "finish");
  const direct = await came(first);
  assert.ok(direct.ok && direct.texts[0].includes("91% full"), direct.texts[0]);
  assert.deepEqual(direct.f.steps.map((s) => [s.tool, s.app, s.outcome]), [["run_on_machine", APP, "ok"]]);
  assert.ok(direct.f.steps[0].said.includes("df -h /"));

  // Which machine is meant has to be plain, and be one of theirs.
  assert.equal((await came(await begin("direct", { command: "ls" }))).ok, false, "several are live");
  assert.equal((await came(await begin("direct", { machine: "nowhere", command: "ls" }))).ok, false);

  // A yes takes as long as it takes: the turn ends, and the chat goes on once the job has.
  ok(await m(ada, "Host", "h11", "set_auto", { auto: false }), "set_auto");
  assert.ok((await came(await begin("waits", { machine: "h11", command: "reboot" }))).ok);
  const two = await asked("reboot", "Waiting");
  ok(await m(ada, "Job", two.id, "deny", { why: "Not now." }), "deny");
  await until("the agent hearing the no", async () => (await runs("waits")).length === 2);
  assert.equal((await runs("direct")).length, 3, "what the agent has read itself it is not told of again");

  // Whoever stops the agent stops what it was at.
  ok(await m(ada, "Host", "h11", "set_auto", { auto: true }), "set_auto");
  const last = await begin("stopped", { machine: "h11", command: "sleep 99" });
  await asked("sleep 99", "Queued");
  ok(await move(ada, "Run", last, "stop"), "stop");
  await asked("sleep 99", "Stopped");
});
