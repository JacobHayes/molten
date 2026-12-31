// The binary: what it unpacks and starts, how it is installed, and what `install.sh` does with it. `e2e/binary.mjs` has a whole
// Quicksilver served from one.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { gzipSync } from "node:zlib";
import { installer } from "../cli/offer.mjs";
import { newer } from "../cli/service.mjs";
import { buildBinary } from "./build.mjs";

const PORT = Number(process.env.QUICKSILVER_TEST_PORT ?? 18034);
const platform = `${process.platform}-${process.arch}`;
let dir, binary, homes = 0;

const home = () => { const at = join(dir, `home-${homes++}`); mkdirSync(at); return { HOME: at, PATH: "/usr/bin:/bin" }; };
const run = (command, args, env) => new Promise((done) => execFile(command, args, { env, cwd: env.HOME, encoding: "utf8", timeout: 60_000 }, (error, out, err) => done({ code: error ? error.code : 0, out, err })));

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "quicksilver-binary-test-"));
  binary = join(dir, "quicksilver");
  await buildBinary({ out: binary, version: "1.2.3", level: 1 });
});
after(() => rmSync(dir, { recursive: true, force: true }));

test("several that start at once for the first time all find the whole of it, and it comes back when it was deleted", async () => {
  const env = home();
  const all = await Promise.all([1, 2, 3, 4].map(() => run(binary, ["version", "--short"], env)));
  assert.deepEqual(all.map((one) => [one.code, one.out.trim()]), all.map(() => [0, "1.2.3"]), all.map((one) => one.err).join("\n"));
  const cache = join(env.HOME, ".cache/quicksilver");
  assert.equal(readdirSync(cache).length, 1);
  rmSync(cache, { recursive: true });
  assert.equal((await run(binary, ["version", "--short"], env)).out.trim(), "1.2.3");
});

test("it runs a script as Node does, with its arguments", async () => {
  const env = home();
  const script = join(env.HOME, "said.mjs");
  writeFileSync(script, 'import { realpathSync } from "node:fs"; import { fileURLToPath } from "node:url"; console.log(JSON.stringify([realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)), ...process.argv.slice(2)]));');
  assert.deepEqual(JSON.parse((await run(binary, [script, "--version", "a b"], env)).out), [true, "--version", "a b"]);
});

test("a command that is not there ends as one that failed", async () => {
  assert.notEqual((await run(binary, ["nonsense"], home())).code, 0);
});

test("install puts it in place of an older one, and leaves a newer one, a checkout's link and what is no quicksilver", async () => {
  const env = home();
  const at = join(env.HOME, ".local/bin/quicksilver");
  const install = () => run(binary, ["install"], env);
  const stand = (text) => { rmSync(at, { force: true }); writeFileSync(at, `#!/bin/sh\n${text}\n`); chmodSync(at, 0o755); };
  assert.equal((await install()).code, 0);
  assert.equal((await run(at, ["version", "--short"], env)).out.trim(), "1.2.3");

  stand("echo 1.2.2");
  assert.equal((await install()).code, 0);
  assert.equal((await run(at, ["version", "--short"], env)).out.trim(), "1.2.3");

  stand("echo 1.10.0");
  assert.equal((await install()).code, 0);
  assert.equal((await run(at, ["version", "--short"], env)).out.trim(), "1.10.0");

  const checkout = join(env.HOME, "checkout/bin");
  mkdirSync(checkout, { recursive: true });
  writeFileSync(join(checkout, "quicksilver"), "#!/bin/sh\necho source\n");
  chmodSync(join(checkout, "quicksilver"), 0o755);
  rmSync(at);
  symlinkSync(join(checkout, "quicksilver"), at);
  assert.equal((await install()).code, 0);
  assert.ok(lstatSync(at).isSymbolicLink());

  assert.ok(newer("0.10.0", "0.9.9") && !newer("0.9.9", "0.10.0") && !newer("1.2.3", "1.2.3"));
});

test("install.sh gets it from the server that is joined, runs what it is told to, and does not fetch it twice", async () => {
  const env = home();
  const asked = [];
  const packed = gzipSync(readFileSync(binary), { level: 1 });
  const server = createServer((request, answer) => {
    asked.push(request.url);
    if (request.url === `/apps/quicksilver/ui/bin/quicksilver-${platform}.gz`) return answer.end(packed);
    answer.writeHead(404).end();
  });
  await new Promise((done) => server.listen(PORT, "127.0.0.1", done));
  try {
    const script = join(env.HOME, "install.sh");
    writeFileSync(script, installer({ version: "1.2.3", server: `http://127.0.0.1:${PORT}` }));
    const first = await run("/bin/sh", [script, "version", "--short"], env);
    assert.deepEqual([first.code, first.out.trim().split("\n").at(-1)], [0, "1.2.3"], first.err);
    assert.ok(existsSync(join(env.HOME, ".local/bin/quicksilver")));
    assert.equal((await run(join(env.HOME, ".local/bin/qs"), ["version", "--short"], env)).out.trim(), "1.2.3");
    assert.equal(asked.length, 1);
    assert.equal((await run("/bin/sh", [script, "version", "--short"], env)).out.trim(), "1.2.3");
    assert.equal(asked.length, 1);

    // The address that is joined is the one that is asked, whatever the script was written with.
    const other = home();
    writeFileSync(script, installer({ version: "1.2.3", server: "http://127.0.0.1:9" }));
    await run("/bin/sh", [script, "machine", "join", `http://127.0.0.1:${PORT}/`, "nocode"], other);
    assert.ok(existsSync(join(other.HOME, ".local/bin/quicksilver")));
  } finally { server.closeAllConnections(); await new Promise((done) => server.close(done)); }
});
