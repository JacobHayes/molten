// Which Molten a command is about, when it is not told.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { findInstall, noteRunning, unitOfThis } from "./install.mjs";
import { clean } from "./logs.mjs";

const PORT = Number(process.env.MOLTEN_TEST_PORT ?? 18034);
let dir, at, server, n = 0;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "molten-find-"));
  // Stands in for the node of whatever runs on PORT. Nothing runs on any other.
  server = createServer((asked, answer) => answer.end("ok"));
  await new Promise((done, failed) => server.once("error", failed).listen(PORT + 1, "127.0.0.1", done));
});
after(async () => {
  await new Promise((done) => { server.closeAllConnections(); server.close(done); });
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => { at = join(dir, `checkout-${n++}`); mkdirSync(at); });

const folder = (name) => { const data = join(at, name); mkdirSync(data, { recursive: true }); return data; };
const find = (options = {}) => findInstall({ env: {}, at, service: () => null, ...options });
const up = (data) => ({ data, port: PORT, pid: process.pid });
const gone = (data) => ({ data, port: 1, pid: process.pid });

test("what runs is found before what was started last", async () => {
  noteRunning(up(folder("runs")), at);
  noteRunning(gone(folder("stopped")), at);
  const found = await find();
  assert.deepEqual([found.data, found.port, found.running], [join(at, "runs"), PORT, true]);
});

test("with nothing running it is the one that ran last, and one whose data is gone is forgotten", async () => {
  noteRunning(gone(folder("first")), at);
  noteRunning(gone(folder("second")), at);
  noteRunning(gone(folder("third")), at);
  rmSync(join(at, "third"), { recursive: true });
  const found = await find();
  assert.deepEqual([found.data, found.running], [join(at, "second"), false]);
});

test("two that run are not guessed between, and either can be named", async () => {
  noteRunning(up(folder("one")), at);
  noteRunning(up(folder("two")), at);
  await assert.rejects(find());
  assert.equal((await find({ data: join(at, "one") })).port, PORT);
  assert.equal((await find({ env: { MOLTEN_DATA: join(at, "two") } })).data, join(at, "two"));
});

test("a process that is gone does not run, whoever has its port now", async () => {
  noteRunning({ ...up(folder("data")), pid: 2 ** 22 + 1 }, at);
  assert.equal((await find()).running, false);
});

test("the service's is found where this checkout runs none", async () => {
  const served = { data: folder("served"), port: PORT, url: "https://molten.example" };
  noteRunning(gone(folder("mine")), at);
  const found = await find({ service: () => served });
  assert.deepEqual([found.data, found.url, found.running], [served.data, served.url, true]);
  assert.equal((await find({ service: () => ({ ...served, port: 1 }) })).data, join(at, "mine"));
});

test("one in the usual place is found without the list of what was started", async () => {
  const data = folder(".molten/data");
  writeFileSync(join(data, "running.json"), JSON.stringify(up(data)));
  const found = await find();
  assert.deepEqual([found.data, found.port, found.running], [data, PORT, true]);
});

test("the file that a start before this wrote is understood", async () => {
  const data = folder("old");
  mkdirSync(join(at, ".molten"));
  writeFileSync(join(at, ".molten/running.json"), JSON.stringify({ data, port: PORT, url: "https://molten.example" }));
  const found = await find();
  assert.deepEqual([found.data, found.port, found.url, found.running], [data, PORT, "https://molten.example", true]);
});

test("nothing that lets somebody in is left in a line of the logs", () => {
  const secret = "0123456789abcdef".repeat(4);
  for (const line of [`http://a/apps/molten/ui/#claim=${secret}`, `#device=${secret.slice(0, 24)}.${secret.slice(0, 48)}`, `Authorization: Bearer ${secret}`, `eyJhbGciOi.eyJzdWIi.${secret}`, `key ${secret}`, `sk-ant-${secret}`]) {
    assert.ok(!clean(line).includes(secret.slice(0, 24)), "a secret was left in");
  }
  assert.equal(clean("steward: the kernel is e24c2d8f926eb3df31de860a8002716cc29faae2"), "steward: the kernel is e24c2d8f926eb3df31de860a8002716cc29faae2");
});

test("a start is a service's when systemd started it, and not when a shell inside some service did", () => {
  const cgroup = "0::/user.slice/user-1000.slice/user@1000.service/app.slice/molten.service";
  assert.deepEqual(unitOfThis({ SYSTEMD_EXEC_PID: String(process.pid) }, cgroup), { name: "molten", user: true });
  assert.equal(unitOfThis({ SYSTEMD_EXEC_PID: "1" }, cgroup), null);
  assert.equal(unitOfThis({}, cgroup), null);
});
