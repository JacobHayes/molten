// An agent program on a machine that answers in Quicksilver, whole: a real node and gateway, the runner with its own harness, the
// machine's program with a key of its own, and a small agent of ours (`harness/fake-agent.mjs`) in the place of a real one.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { raise, until } from "../templates/automations/dev.mjs";
import { startMachine } from "../machine/quicksilver-machine.mjs";
import { AUDIENCE } from "../cli/install.mjs";
import { atPages } from "../system/address.mjs";
import { joinRecord, openTalk } from "../system/channel.mjs";

const BOXES = "boxes";
const root = resolve(import.meta.dirname, "..");
const code = () => randomBytes(8).toString("hex");
const dir = mkdtempSync(join(tmpdir(), "quicksilver-machines-test-"));
const env = { ...process.env };
let up, ada, bo, box;

/** The agent program of this machine, which does as `how` says. */
const agent = (how) => {
  mkdirSync(join(dir, "bin"), { recursive: true });
  writeFileSync(join(dir, "bin/goose"), `#!/bin/sh\nFAKE_AGENT='${JSON.stringify(how)}' exec "${process.execPath}" "${join(root, "runner/harness/fake-agent.mjs")}"\n`);
  chmodSync(join(dir, "bin/goose"), 0o755);
};
const key = () => up.stack.token({ subject: "p-ada", tenant: "home", agent: "machine@k1", agentKind: "worker", ttl: 3600, audience: AUDIENCE });
const start = async () => {
  const lines = [];
  box = startMachine({ url: up.stack.url.gateway, forge: "home", app: BOXES, host: "box", key: key() }, { log: (line) => lines.push(line) });
  box.lines = lines;
  await until("the machine being there", async () => ["Live", "Joined"].includes((await up.read(ada, "Host", "box", BOXES)).fields?.status) && lines.some((line) => line.includes("joined")));
};
const fine = (answer, what) => { assert.equal(answer.http, 200, `${what}: ${answer.why ?? JSON.stringify(answer)}`); return answer; };
const connection = async (id) => until(`${id} being tried`, async () => { const { fields } = await up.read(ada, "Connection", id); return fields.checked && { ...fields, checked: JSON.parse(fields.checked) }; }, 40_000);
async function run(who, text, more = {}) {
  const id = `r-${code()}`;
  fine(await up.move(who, "Run", id, "start", { forge: "home", app: "chores", thread: id, wide: false, text, brief: "", ...more }), "the run");
  return until("the run's end", async () => { const { fields } = await up.read(who, "Run", id); return ["Done", "Failed"].includes(fields.status) && fields; }, 60_000);
}

before(async () => {
  agent({ http: true, systemPrompt: "override", tellsSystem: false, calls: "find_app" });
  process.env.PATH = `${join(dir, "bin")}:/usr/bin:/bin`;
  up = await raise({ port: Number(process.env.QUICKSILVER_TEST_PORT ?? 18050), harness: join(root, "runner/harness/index.mjs"), tender: false });
  ada = up.person("p-ada");
  bo = up.person("p-bo");
  await up.join("p-bo", "Bo", "participant");
  // An app of the forge's own with what the template says, under another name: what it provides is what it is found by.
  await up.deploy(readFileSync(join(root, "templates/machines/machines.blood"), "utf8").replace('name: "machines"', `name: "${BOXES}"`), BOXES);
  fine(await up.move(ada, "Forge", "home", "provide", { what: "machines", app: BOXES }), "the pick");
  fine(await up.move(ada, "Host", "box", "attach", { title: "Box", key: "", patience: 250 }, BOXES), "attach");
  await start();
  // It is the machine that this server runs on, and Ada owns that.
  fine(await up.move(ada, "Host", "box", "allow", {}, BOXES), "allow");
  fine(await up.move(ada, "Host", "box", "admit", {}, BOXES), "admit");
  await until("the machine hearing that it is admitted", () => box.lines.some((line) => line.includes("admitted")));
});
after(async () => {
  await box?.stop();
  await up?.stop();
  Object.assign(process.env, env);
  rmSync(dir, { recursive: true, force: true });
});

test("a machine says which agent programs it has, and one of them answers as a model with the tools of the run", async () => {
  const programs = JSON.parse((await up.read(ada, "Host", "box", BOXES)).fields.programs);
  assert.ok(programs.some((one) => one.id === "goose"));
  fine(await up.move(ada, "Connection", "k-goose", "add_on_machine", { forge: "home", title: "Goose on Box", settings: JSON.stringify({ machine: "box", program: "goose" }) }), "the connection");
  const { checked } = await connection("k-goose");
  assert.equal(checked.ok, true, checked.reason);
  assert.deepEqual(checked.models.map((m) => m.id), ["small", "big"]);
  fine(await up.move(ada, "Forge", "home", "prefer", { connection: "k-goose" }), "prefer");
  const asked = `héllo "there" \nx\\é`;
  const said = await run(ada, asked);
  assert.equal(said.status, "Done", said.reply);
  assert.equal(said.connection, "k-goose");
  const report = JSON.parse(said.reply);
  assert.equal(report.prompt, asked, "what was asked arrives as it was");
  assert.deepEqual([report.quicksilverTool, report.ownTool], ["yes", "no"], "it has Quicksilver's tools and none of its own");
  assert.deepEqual(JSON.parse(report.receipt).apps.map((app) => app.name), ["chores"], "and Quicksilver's answer to a call came back to it");
  const sessions = await until("the sessions being over", async () => { const { rows } = await up.ask(ada, "GET", "Session", undefined, BOXES); return rows.length >= 2 && rows.every((row) => row.fields.status === "Closed") && rows; });
  assert.ok(sessions.every((row) => row.fields.machine === "box"));
  assert.equal((await up.ask(bo, "GET", "Session", undefined, BOXES)).rows.length, 0);
});

test("whoever the machine is not shared with has nothing answered by it", async () => {
  fine(await up.move(bo, "Connection", "k-his", "add_on_machine", { forge: "home", title: "Ada's Goose", settings: JSON.stringify({ machine: "box", program: "goose" }) }), "the connection");
  const said = await run(bo, "hello");
  assert.equal(said.status, "Failed");
  assert.equal(box.lines.filter((line) => line.includes("goose answers")).length, 2);
  fine(await up.move(ada, "Host", "box", "share", { people: ["p-bo"], everyone: false }, BOXES), "share");
  assert.equal((await run(bo, "hello")).status, "Done");
  const forged = await up.move(bo, "Session", "forged", "open", { machine: "box", program: "goose", requester: "p-ada", person: "p-ada", run: "" }, BOXES);
  assert.notEqual(forged.http, 200, "and nobody but the runner opens a session");
});

test("a run that is stopped ends the program, and one whose program does not answer says why", async () => {
  agent({ http: true, hang: true, calls: "find_app" });
  const id = `r-${code()}`;
  fine(await up.move(ada, "Run", id, "start", { forge: "home", app: "chores", thread: id, wide: false, text: "hello", brief: "" }), "the run");
  await until("the program being asked", async () => (await up.read(ada, "Run", id)).fields.status === "Running" && box.lines.filter((line) => line.includes("goose answers")).length === 4);
  fine(await up.move(ada, "Run", id, "stop"), "stop");
  await until("the session being over", async () => (await up.ask(ada, "GET", "Session", undefined, BOXES)).rows.every((row) => row.fields.status === "Closed"));
  agent({ signedOut: true });
  const said = await run(ada, "hello");
  assert.equal(said.status, "Failed");
  assert.match(said.reply, /Box/);
  agent({ http: true, calls: "find_app" });
});

test("what a command writes is seen as it writes it by whoever looks on", async () => {
  fine(await up.move(ada, "Job", "j1", "exec", { machine: "box", command: "echo one; sleep 1; printf 'tw'; sleep 0.5; echo 'o'; sleep 4" }, BOXES), "exec");
  let text = "";
  const texts = [];
  const page = joinRecord({
    address: `${up.stack.url.gateway.replace(/^http/, "ws")}${atPages("home", BOXES)}/ws/Job/j1`, token: () => up.stack.token({ subject: "p-ada", tenant: "home", audience: AUDIENCE }),
    onShown: () => page.signal("output"),
    onStream: (channel, data) => {
      if (data.ready) return page.signal("output");
      text = text.slice(data.skip, data.skip + data.keep) + data.text;
      texts.push(text);
    },
  });
  try {
    await until("the whole of it", () => text === "one\ntwo\n");
    assert.equal((await up.read(ada, "Job", "j1", BOXES)).fields.status, "Running", "while it still runs");
    assert.ok(texts.length >= 2, "a piece at a time");
  } finally { page.close(); }
});

test("two programs that talk over a record hear each other whole and in order, whatever the size and though the connection breaks", async () => {
  const sockets = [];
  const plain = globalThis.WebSocket;
  globalThis.WebSocket = class extends plain { constructor(...said) { super(...said); sockets.push(this); } };
  const talk = (as, from, heard) => openTalk({
    address: `${up.stack.url.gateway.replace(/^http/, "ws")}${atPages("home", BOXES)}/ws/Host/box`, token: () => up.stack.token({ subject: as, tenant: "home", audience: AUDIENCE }),
    from, onMessage: (message) => heard.push(message),
  });
  const [hers, his] = [[], []];
  const a = talk("p-ada", "p-bo", hers);
  const b = talk("p-bo", "p-ada", his);
  try {
    assert.deepEqual(await Promise.all([a.met, b.met]), [true, true]);
    const messages = Array.from({ length: 12 }, (_, n) => ({ n, text: `é${n}`.repeat(n % 3 === 0 ? 150_000 : 10) }));
    for (const message of messages) { a.send(message); b.send({ n: message.n }); }
    await until("some of it", () => his.length > 2);
    sockets[0].close();
    await until("the rest", () => his.length >= messages.length && hers.length >= messages.length);
    assert.deepEqual(his, messages);
    assert.deepEqual(hers, messages.map(({ n }) => ({ n })));
  } finally { a.close(); b.close(); globalThis.WebSocket = plain; }
});

test("a machine that is away says so in the run and offers the other models, and none of them is asked until the person picks it", async () => {
  await box.stop();
  await until("the machine being away", async () => (await up.read(ada, "Host", "box", BOXES)).fields.status === "Away");
  const other = (await up.ask(ada, "GET", "Connection")).rows.find((row) => row.fields.title === "Stub One").id;
  const said = await run(ada, "hello");
  assert.equal(said.status, "Failed");
  assert.match(said.reply, /Box/);
  assert.deepEqual(said.others, [{ id: other, title: "Stub One" }]);
  const picked = await run(ada, "hello", { connection: other });
  assert.equal(picked.connection, other);
  // It was shared with them, but it is not theirs to say what else the owner has.
  await start();
  assert.equal((await run(ada, "hello")).status, "Done", "and it answers again once the machine is back");
});
