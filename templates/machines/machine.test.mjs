// What the machine's program decides by itself, without a node: where a path leads, how much of an
// output is kept, and what it takes for a code. The rest of it is checked end to end in `e2e.mjs`.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { endOf, endOfKey, marksOf, pace, pathFrom, plain, readCode, serviceFile, starting, startMachine, tellEvery } from "../../machine/quicksilver-machine.mjs";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "quicksilver-machine-test-")));
const folder = join(dir, "work");
mkdirSync(folder);
after(() => rmSync(dir, { recursive: true, force: true }));

test("a path is a full one, one from the folder that a job starts in, or one from the home folder", () => {
  assert.equal(pathFrom(folder, "sub/new.txt"), join(folder, "sub/new.txt"));
  assert.equal(pathFrom(folder, "../beside"), join(dir, "beside"));
  assert.equal(pathFrom(folder, "/etc/hosts"), "/etc/hosts");
  assert.equal(pathFrom(folder, "~/x"), join(homedir(), "x"));
  assert.equal(pathFrom(homedir(), ""), homedir(), "and where a job says none it starts at home");
});

test("the end of an output is kept whole characters, and says when something was left off", () => {
  assert.deepEqual(endOf("short"), { text: "short", cut: false });
  const kept = endOf(`${"a".repeat(50)}${"é".repeat(50)}`, 31);
  assert.equal(kept.cut, true);
  assert.equal(kept.text, "é".repeat(15));
  assert.ok(Buffer.byteLength(kept.text) <= 31);
});

test("a code is what the page made, and anything else is said to be none", () => {
  assert.deepEqual(readCode("0123456789abcdef.a1b2c3d4e5f6"), { code: "0123456789abcdef", host: "a1b2c3d4e5f6" }, "a code to fetch the key with, and the machine it is for");
  assert.throws(() => readCode("hello"));
  assert.throws(() => readCode("0123456789abcdef"), "a code without its machine is none");
});

test("what a terminal would act on is left out of an output, and the words stay", () => {
  assert.equal(plain("\u001b[1;31mFAIL\u001b[0m 2 tests\r\n"), "FAIL 2 tests\n");
  assert.equal(plain("10%\r50%\r100%\ndone"), "100%\ndone", "a line drawn over itself keeps its last drawing");
  assert.equal(plain("\u001b]0;a window title\u0007a\tb"), "a\tb");
  assert.equal(plain("plain text, with [brackets] and 100%"), "plain text, with [brackets] and 100%");
});

test("how often the program speaks follows from how long the forge waits for it", () => {
  assert.deepEqual(pace(), { beat: 120_000, quiet: 90 }, "as it always was, where nothing else is said");
  const quick = pace(20);
  assert.ok(quick.beat * 2 < 20_000, "it says it is there twice before its time runs out");
  assert.equal(quick.quiet, 7, "and what it runs may be quiet for as long as the app takes for such a machine");
});

test("the service starts this program's `run` with the node it was set up with, on the systems it knows", () => {
  for (const platform of ["linux", "darwin"]) {
    const file = serviceFile({ platform, node: "/opt/node/bin/node", program: "/home/a b/quicksilver-machine.mjs", name: "mm-test", kept: "/kept/here", path: "/usr/bin" });
    for (const part of ["/opt/node/bin/node", "/home/a b/quicksilver-machine.mjs", "run", "/kept/here", "mm-test"]) assert.ok(`${file.path}\n${file.text}`.includes(part), `${platform}: ${part}`);
  }
  assert.equal(serviceFile({ platform: "win32" }), null, "and says where it knows no way");
  const was = process.env.QUICKSILVER_MACHINE_HOME;
  process.env.QUICKSILVER_MACHINE_HOME = "beside";
  try { for (const platform of ["linux", "darwin"]) assert.ok(serviceFile({ platform }).text.includes(resolve("beside")), "a service starts in another folder, so it is told the whole path"); } finally { if (was === undefined) delete process.env.QUICKSILVER_MACHINE_HOME; else process.env.QUICKSILVER_MACHINE_HOME = was; }
});

test("the service starts with the Node it was set up with, and once that is gone with the newest beside it or the one on the PATH", { skip: process.platform === "win32" }, () => {
  const nodes = join(dir, "node versions");
  const put = (version, age) => {
    const file = join(nodes, version, "bin/node");
    mkdirSync(join(nodes, version, "bin"), { recursive: true });
    writeFileSync(file, `#!/bin/sh\necho "${version} $*"; command -v node\n`);
    chmodSync(file, 0o755);
    utimesSync(file, 1e9 - age, 1e9 - age);
    return file;
  };
  const other = join(dir, "usr/bin");
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, "node"), '#!/bin/sh\necho "other $*"\n', { mode: 0o755 });
  const was = put("v22.1.0", 0);
  put("v9.9.0", 500);
  const next = put("v24.0.1", 100);
  const [shell, ...args] = starting(was, ["a b.mjs", "run"]);
  const starts = () => spawnSync(shell, args, { env: { PATH: `${other}:/usr/bin:/bin` }, encoding: "utf8" }).stdout.split("\n");
  assert.equal(starts()[0], "v22.1.0 a b.mjs run");
  rmSync(join(nodes, "v22.1.0"), { recursive: true });
  assert.deepEqual(starts().slice(0, 2), ["v24.0.1 a b.mjs run", next], "what a command runs finds the same Node");
  rmSync(nodes, { recursive: true });
  assert.equal(starts()[0], "other a b.mjs run");
});

test("a machine is known again by its marks, which say nothing without the salt they were made with", () => {
  const marks = marksOf("a");
  assert.ok(marks.length > 0, "this system has something to go by");
  assert.deepEqual(marksOf("a"), marks);
  assert.ok(marksOf("b").every((mark) => !marks.includes(mark)));
});

// ---- Its key, against a stand-in for Quicksilver

const DAY = 86_400_000;
const program = resolve(import.meta.dirname, "../../machine/quicksilver-machine.mjs");
const keyUntil = (at, name = "k") => `x.${Buffer.from(JSON.stringify({ exp: Math.floor(at / 1000), name })).toString("base64url")}.y`;
/** A Quicksilver that takes the keys in `takes`, has one machine and no jobs, and gives `next` for a key that is renewed. While `hides` it has no Machines app for them. */
async function quicksilver({ takes, next = null, hides = () => false }) {
  const asked = [];
  const server = createServer((request, response) => {
    const key = request.headers.authorization?.slice(7);
    const path = decodeURIComponent(request.url);
    const say = (status, body) => { response.writeHead(status, { "Content-Type": "application/json" }); response.end(JSON.stringify(body)); };
    asked.push({ key, path });
    if (path === "/auth/renew") return next ? say(200, { key: next, expiresAt: endOfKey(next) }) : say(404, { error: "no such page" });
    if (!takes.has(key)) return say(401, { error: "not taken" });
    if (hides()) return say(404, { code: "no_such_automaton", why: "there is no automaton" });
    const host = { status: "Live", title: "Box", patience: 250, program_key: "machine@k" };
    if (path.includes("$events")) return path.includes("timeout_ms=0") ? say(200, { after: 1, rows: [] }) : setTimeout(() => say(200, { after: 1, rows: [] }), 300);
    if (request.method === "GET") return say(200, { rows: [] });
    return say(200, { id: "h", fields: host });
  });
  await new Promise((done) => server.listen(Number(process.env.QUICKSILVER_TEST_SERVICE_PORT ?? 0), "127.0.0.1", done));
  return { asked, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); return new Promise((done) => server.close(done)); } };
}
const seen = async (what, look) => { for (const end = Date.now() + 10_000; ; await new Promise((r) => setTimeout(r, 50))) { const now = look(); if (now) return now; if (Date.now() > end) throw new Error(`${what} did not happen`); } };

test("a key that Quicksilver refuses leaves the machine kept, with what it needs, and `run` goes back to it", async () => {
  const good = keyUntil(Date.now() + 20 * DAY);
  const takes = new Set();
  let left = false;
  const up = await quicksilver({ takes, hides: () => left });
  const kept = join(dir, "kept");
  const file = join(kept, "h.json");
  mkdirSync(kept);
  const config = { url: up.url, forge: "f", app: "machines", host: "h", key: good, title: "Box" };
  writeFileSync(file, JSON.stringify(config));
  const start = (...args) => {
    const child = spawn(process.execPath, [program, ...args], { env: { ...process.env, QUICKSILVER_MACHINE_HOME: kept }, stdio: ["ignore", "pipe", "pipe"] });
    const said = { text: "" };
    for (const out of [child.stdout, child.stderr]) out.on("data", (d) => { said.text += d; });
    return { child, said, ended: new Promise((done) => child.once("exit", done)) };
  };
  try {
    const refused = start("run");
    assert.notEqual(await refused.ended, 0);
    const { needs, ...rest } = JSON.parse(readFileSync(file, "utf8"));
    assert.deepEqual(rest, config, "what was kept is as it was");
    assert.ok(needs, "with what it needs");
    const list = start("list");
    await list.ended;
    assert.ok(list.said.text.includes(needs), "which `list` says too");
    // It was a moment's trouble: the same key is taken again.
    takes.add(good);
    const back = start("run");
    await seen("the machine being back", () => JSON.parse(readFileSync(file, "utf8")).needs === undefined);
    // Its person leaves the forge while it runs: it ends, and is kept with what it needs.
    left = true;
    assert.notEqual(await back.ended, 0);
    assert.ok(JSON.parse(readFileSync(file, "utf8")).needs);
  } finally { await up.close(); }
});

test("a key is changed for the next one before it ends where Quicksilver gives one, and else the program says that it ends", async () => {
  const [old, next] = [keyUntil(Date.now() + 5 * DAY, "old"), keyUntil(Date.now() + 30 * DAY, "next")];
  const attempt = async (given, key = old) => {
    const up = await quicksilver({ takes: new Set([old, next]), next: given });
    const lines = [], changed = [];
    const config = { url: up.url, forge: "f", app: "machines", host: "h", key };
    const machine = startMachine(config, { log: (line) => lines.push(line), renewed: (now, was) => changed.push([now.key, was]) });
    try {
      await seen("the machine joining", () => lines.some((line) => line.includes("joined")));
      await new Promise((r) => setTimeout(r, 400));
      return { config, lines, changed, asked: [...up.asked] };
    } finally { await machine.stop(); await up.close(); }
  };
  const swapped = await attempt(next);
  assert.deepEqual([swapped.config.key, swapped.changed], [next, [[next, old]]]);
  assert.ok(swapped.asked.some((one) => one.key === next && one.path.includes("App.join")), "it says with the new key when that ends");
  const told = await attempt(null);
  assert.equal(told.config.key, old);
  assert.ok(told.lines.some((line) => line.includes("New command")), "whoever runs it is told what to press");
  const fresh = await attempt(null, next);
  assert.ok(!fresh.asked.some((one) => one.path === "/auth/renew") && !fresh.lines.some((line) => line.includes("New command")), "a key that lasts is left alone");
});

test("a command that writes for hours is told of more seldom, and never more seldom than the forge waits", () => {
  const { quiet } = pace();
  let at = 0;
  for (let told = 0; told < 2000; told++) {
    const next = tellEvery(told);
    assert.ok(next >= tellEvery(Math.max(0, told - 1)) && next * 2 < quiet * 1000);
    at += next;
  }
  assert.ok(at > 10 * 3600_000, "two thousand times is more than ten hours");
});

// ---- Its jobs, against as much of a node as the program talks to

/** Records, their changes and the program's own moves. `refuse(path)` has it away for some, `before(move)` holds an answer back. */
async function node(status) {
  const records = { Host: new Map([["h", { title: "Box", status, patience: 250, program_key: "machine@k", keeper: "ada", everyone: false, people: [] }]]), Job: new Map(), Session: new Map() };
  const changes = [], waiting = new Set();
  const at = { seen: [], refuse: () => false, before: () => {}, job: (id) => records.Job.get(id) };
  at.set = (record, id, fields) => {
    records[record].set(id, { ...records[record].get(id), ...fields });
    changes.push({ record, id, fields: records[record].get(id) });
    for (const wake of waiting) wake();
  };
  at.asks = (id, what) => at.set("Job", id, { status: "Queued", machine: "h", folder: "", kind: "Exec", what, text: "", requester: "ada", answered_by: null, program_key: "machine@k", started: null });
  let clock = 0;
  const whileIt = (status, does) => (id, input) => { if (records.Job.get(id).status !== status) return "not now"; does(id, input); };
  const moves = {
    "Host.beat": () => at.set("Host", "h", { status: "Live" }),
    "Job.take": whileIt("Queued", (id) => at.set("Job", id, { status: "Running", started: ++clock })),
    "Job.tail": whileIt("Running", () => {}),
    "Job.finish": whileIt("Running", (id, input) => at.set("Job", id, { ...input, status: "Done" })),
    "Job.fault": (id, input) => at.set("Job", id, { ...input, status: "Failed" }),
  };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://x");
    const say = (status, body) => { response.writeHead(status, { "Content-Type": "application/json" }); response.end(JSON.stringify(body)); };
    const path = decodeURIComponent(url.pathname).split("/tdata/")[1];
    let text = "";
    for await (const part of request) text += part;
    if (!path) return say(404, {});
    const [, record, id, move] = path.match(/^(\w+)\('(.+)'\)(?:\/App\.(\w+))?$/) ?? [];
    at.seen.push(move ? `${record}.${move}` : path);
    if (at.refuse(path)) return say(503, { why: "away for a moment" });
    if (move) {
      const why = moves[`${record}.${move}`]?.(id, JSON.parse(text));
      await at.before(`${record}.${move}`);
      return why ? say(409, { why }) : say(200, { fields: records[record].get(id) });
    }
    if (record) return say(200, { fields: records[record].get(id) });
    if (path !== "$events") return say(200, { rows: [...records[path]].map(([id, fields]) => ({ id, fields })), next: null });
    const [set, after] = [url.searchParams.get("set"), Number(url.searchParams.get("after"))];
    if (!url.searchParams.has("after")) return say(200, { after: changes.length, rows: [] });
    const rows = () => changes.slice(after).filter((one) => one.record === set);
    if (rows().length === 0) await new Promise((wake) => { const on = () => { if (rows().length > 0) { waiting.delete(on); wake(); } }; waiting.add(on); });
    say(200, { after: changes.length, rows: rows() });
  });
  await new Promise((done) => server.listen(Number(process.env.QUICKSILVER_TEST_SERVICE_PORT ?? 0), "127.0.0.1", done));
  const machine = startMachine({ url: `http://127.0.0.1:${server.address().port}`, forge: "f", app: "machines", host: "h", key: keyUntil(Date.now() + 20 * DAY) }, { log: () => {} });
  at.close = async () => { at.refuse = () => false; await machine.stop({ quietly: true }); server.closeAllConnections(); await new Promise((done) => server.close(done)); };
  await seen("the program following", () => at.seen.filter((one) => one === "$events").length >= 6);
  return at;
}
const times = (up, what) => up.seen.filter((one) => one === what).length;

test("what is asked again before the program heard that it had ended runs again", async () => {
  const up = await node("Live");
  try {
    up.before = async (move) => {
      if (move !== "Job.finish" || times(up, move) > 1) return;
      up.asks("j", "echo hi");
      await new Promise((done) => setTimeout(done, 200));
    };
    up.asks("j", "echo hi");
    await seen("the second run", () => times(up, "Job.finish") === 2 && up.job("j").status === "Done");
  } finally { await up.close(); }
});

test("a command that the forge took for lost is ended, and what is asked again meanwhile is taken up", async () => {
  const up = await node("Live");
  const file = join(dir, "lost");
  try {
    up.asks("j", `echo x >> ${file}; [ $(wc -l < ${file}) -gt 1 ] || sleep 60`);
    await seen("the command running", () => { try { return readFileSync(file, "utf8") === "x\n"; } catch { return false; } });
    up.set("Job", "j", { status: "Failed", note: "The machine went quiet while this ran." });
    up.set("Job", "j", { status: "Queued", started: null });
    await seen("the second run", () => up.job("j").status === "Done");
    assert.deepEqual([readFileSync(file, "utf8"), up.job("j").exit, times(up, "Job.fault")], ["x\nx\n", 0, 0], "and nothing is said of the first one");
  } finally { await up.close(); }
});

test("a Quicksilver that is away for a moment as the machine is live again ends nothing, and what waited is taken up", async () => {
  const up = await node("Away");
  try {
    up.asks("j", "echo hi");
    await new Promise((done) => setTimeout(done, 100));
    up.refuse = (path) => path === "Job";
    up.set("Host", "h", { status: "Live" });
    await seen("the first try", () => times(up, "Job") >= 2);
    assert.equal(up.job("j").status, "Queued");
    up.refuse = () => false;
    await seen("the job", () => up.job("j").status === "Done");
  } finally { await up.close(); }
});
