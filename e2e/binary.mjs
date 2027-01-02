// The `quicksilver` binary on a machine that has nothing of ours: an empty home, and a PATH with neither Node nor mise.
//
//   It serves a stack. Its link makes an owner of a browser, who opens an app. `quicksilver sign-in owner-link` signs a
//   second browser in, and `quicksilver feedback list` reads what was said in the first. Another empty home gets the binary from the server with one
//   line, joins as a machine and passes the run that every machine passes. What there is to say about the install is
//   said, a copy of its records is taken, and the same binary rehearses on them. Then everything is stopped, and
//   nothing it started is left.
//
//   node e2e/binary.mjs      builds one first. QUICKSILVER_BINARY names one that is there. Ports as in e2e/e2e.mjs
//
// With QUICKSILVER_E2E_SSH a machine that ssh reaches (a Mac, for one) joins as well, through a tunnel, from a folder
// of its own that is taken away again. If it is another system, QUICKSILVER_BINARIES has the folder with its binary:
//
//   mise run release -- --version 0.1.0
//   cd .quicksilver/release/v0.1.0 && gunzip -k quicksilver-linux-x64.gz && chmod +x quicksilver-linux-x64 && cd -
//   QUICKSILVER_BINARY=.quicksilver/release/v0.1.0/quicksilver-linux-x64 QUICKSILVER_BINARIES=$PWD/.quicksilver/release/v0.1.0 QUICKSILVER_E2E_SSH=jrh-mini node e2e/binary.mjs
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { buildBinary } from "../release/build.mjs";
import { cases, seenIn } from "./cases.mjs";
import { forgeIn, open } from "./lib.mjs";
import { machineRun } from "./machine-run.mjs";

/** An app that a service outside sends letters. */
const POST = `@temper.automaton(name: "post", roles: ["admin"])
@temper.secret("post_key")
@temper.ingress(name: "letters", path: "/letters", verifier: "system/webhooks.github", secrets: ["post_key"], target_record: "Letter", target_move: "come")
@temper.statement("permit role(admin) on automaton propose")
@temper.statement("permit role(admin) on automaton deploy")
@temper.statement("permit role(admin) on automaton write_vault_key")
@temper.statement("permit hook on Letter moves [come]")
pub enum Place { Here }
@derive(temper.Entity)
pub struct Letter { pub place: Place }
@derive(temper.Transitions)
impl Letter {
    @temper.action
    pub fn come() -> Letter { Letter { place: Place.Here } }
}
`;

const port = Number(process.env.QUICKSILVER_E2E_PORT ?? 18050);
const dir = mkdtempSync(join(tmpdir(), "quicksilver-binary-"));
const PATH = "/usr/bin:/bin";
const far = process.env.QUICKSILVER_E2E_SSH;
for (const name of ["node", "mise"]) for (const at of PATH.split(":")) assert.ok(!existsSync(join(at, name)), `${name} is in ${at}, so this would show nothing`);

const home = (name) => { const at = join(dir, name); mkdirSync(at, { recursive: true }); return { HOME: at, PATH }; };
const children = [];
/** Start a program that stays, and answer with it once it has said something. */
function start(command, args, env, awaited, ms = 60_000) {
  const child = spawn(command, args, { env, cwd: env.HOME, stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  const it = { child, text: "", ended: new Promise((done) => child.once("exit", done)) };
  return new Promise((done, failed) => {
    const late = setTimeout(() => failed(new Error(`${command} did not say ${awaited}: ${it.text}`)), ms);
    const hear = (chunk) => { it.text += chunk; if (awaited.test(it.text)) { clearTimeout(late); done(it); } };
    child.stdout.on("data", hear);
    child.stderr.on("data", hear);
    child.once("exit", (code) => { clearTimeout(late); failed(new Error(`${command} ended (${code}): ${it.text}`)); });
  });
}
const end = async ({ child, ended }) => { child.kill("SIGTERM"); await ended; };
const once = (command, args, env) => new Promise((done) => execFile(command, args, { env, cwd: env.HOME, encoding: "utf8", timeout: 240_000 }, (error, out, err) => done({ code: error ? error.code : 0, out, err })));

let browser;
seenIn(() => ({ browser, logs: join(dir, "server/.local/share/quicksilver/logs") }));
const { base, part, run } = cases();

try {
  // What later cases have from earlier ones.
  let server, binary, stack, link, at, records, version, ada;

  const quicksilver = (...args) => once(binary, args, server);
  base("the binary serves a stack where there is no Node, no mise and no checkout", async () => {
    server = { ...home("server"), ...(process.env.QUICKSILVER_BINARIES ? { QUICKSILVER_BINARIES: resolve(process.env.QUICKSILVER_BINARIES) } : {}) };
    binary = join(server.HOME, "Downloads/quicksilver");
    if (process.env.QUICKSILVER_BINARY) { mkdirSync(join(server.HOME, "Downloads")); await once("/bin/cp", [resolve(process.env.QUICKSILVER_BINARY), binary], server); }
    else await buildBinary({ out: binary, level: 6 });

    stack = await start(binary, ["serve", "--port", String(port)], server, /#claim=\w+/);
    link = stack.text.match(/https?:\S+#claim=\w+/)[0];
    at = new URL(link).origin;
    records = join(server.HOME, ".local/share/quicksilver");
    assert.ok(existsSync(join(records, "gateway.key")), "the records are where a service of this user has them");
    version = JSON.parse((await quicksilver("version", "--json")).out);
    assert.equal(version.kernel, readFileSync(new URL("../scripts/kernel.commit", import.meta.url), "utf8").trim());
  });

  const person = async () => { const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage(); page.on("dialog", (dialog) => dialog.accept()); page.setDefaultTimeout(20_000); return page; };
  base("its link makes an owner of a browser, who installs an app and opens it", async () => {
    browser = await chromium.launch();
    ada = await person();
    await ada.goto(link);
    await ada.getByLabel("Your name").fill("Ada");
    await ada.getByLabel("Your first forge").fill("Workshop");
    await ada.getByRole("button", { name: "Set up" }).click();
    await ada.locator(".person", { hasText: "Ada" }).waitFor();
    await open(ada, "manage", "apps");
    await ada.locator('[data-template="notes"]').getByRole("button", { name: "Install Notes" }).click();
    await ada.locator('[data-template="notes"][data-state="installed"]').waitFor();
    await open(ada);
    await ada.locator('[data-app="notes"]').getByRole("link", { name: "Open" }).click();
    await ada.frameLocator("main.stage iframe").getByRole("button").first().waitFor();
  });

  part("an app hears a webhook that is signed as GitHub signs, and none that is not", async () => {
    // What checks a webhook is WebAssembly, which the binary brings and runs where there is neither Blood nor Node.
    const forge = forgeIn(ada);
    const token = (await quicksilver("forge", "token", forge, "--data", records)).out.trim();
    const node = (path, body, headers) => fetch(`http://127.0.0.1:${port + 1}/tenants/${forge}/automatons${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, ...headers }, body });
    assert.equal((await node("", POST)).status, 200);
    assert.equal((await node("/post/vault/post_key", "a shared secret", { "x-temper-vault-version": "0" })).status, 200);
    const letter = JSON.stringify({ id: "one" });
    const hook = (key) => fetch(`${at}/tenants/${forge}/apps/post/hooks/letters`, { method: "POST", body: letter, headers: { "X-Hub-Signature-256": `sha256=${createHmac("sha256", key).update(letter).digest("hex")}` } });
    assert.notEqual((await hook("a guess")).status, 200);
    assert.equal((await hook("a shared secret")).status, 200);
  });

  part("owner-link signs a second browser in, status and doctor find nothing wrong, and feedback is read with the version it was given on", async () => {
    const again = (await quicksilver("sign-in", "owner-link", "--data", records)).out.match(/https?:\S+#device=\S+/)[0];
    const other = await person();
    await other.goto(again);
    await other.locator(".person", { hasText: "Ada" }).waitFor();
    const said = JSON.parse((await quicksilver("server", "status", "--json", "--data", records)).out);
    assert.equal(said.owners[0].name, "Ada");
    assert.ok(said.processes.every((one) => one.answers), JSON.stringify(said.processes));
    const found = JSON.parse((await quicksilver("server", "doctor", "--json", "--data", records)).out);
    assert.deepEqual(found.filter((one) => one.state === "fail"), []);
    await ada.locator("[data-feedback]").first().click();
    await ada.locator("[data-feedback-open] textarea").fill("From the binary");
    await ada.locator("[data-feedback-open] textarea").press("Control+Enter");
    await ada.locator("[data-said]").waitFor();
    let heard = [];
    for (const end = Date.now() + 20_000; !heard[0]?.quicksilver && Date.now() < end;) heard = JSON.parse((await quicksilver("feedback", "list", "--json", "--data", records)).out);
    assert.deepEqual(heard.map(({ text, quicksilver: of }) => [text, of]), [["From the binary", version.quicksilver]]);
  });

  part("an empty machine gets the binary from the server with one line, joins as a machine and passes the run that every machine passes", async () => {
    // Another machine, which gets all it needs from the server with one line.
    const joining = home("machine");
    const folder = join(joining.HOME, "project");
    mkdirSync(folder);
    for (let i = 0; (await fetch(`${at}/apps/quicksilver/ui/bin/quicksilver-${version.platform}.gz`, { method: "GET" })).status !== 200; i++) { assert.ok(i < 60, "the server offers its own binary"); await new Promise((r) => setTimeout(r, 500)); }
    await machineRun({ page: ada, folder, title: "Bare box", start: async ({ address, code }) => {
      const program = await start("/bin/sh", ["-c", `curl -fsSL ${address}/apps/quicksilver/ui/install.sh | sh -s -- machine join ${address} ${code}`], joining, /Bare box: joined/);
      const lock = readdirSync(join(joining.HOME, ".config/quicksilver-machine")).find((name) => name.endsWith(".lock"));
      // The shell that was typed into waits for the program, so it is the program that is told to end.
      const { pid } = JSON.parse(readFileSync(join(joining.HOME, ".config/quicksilver-machine", lock), "utf8"));
      return { stop: async () => { process.kill(pid, "SIGTERM"); await program.ended; } };
    } });
    const theirs = JSON.parse((await once(join(joining.HOME, ".local/bin/quicksilver"), ["version", "--json"], joining)).out);
    assert.deepEqual(theirs, version, "the machine has the version of its server");
  });

  part("a copy is taken while it runs, the same binary rehearses on the records, and serves from the copy", async () => {
    if (far) {
      const ssh = (...args) => execFileSync("ssh", ["-o", "BatchMode=yes", ...args], { encoding: "utf8" }).trim();
      const there = ssh(far, "mktemp -d ~/.quicksilver-e2e.XXXXXX");
      try {
        const bare = `env -i HOME=${there} PATH=${PATH}:/usr/sbin`;
        ssh(far, `mkdir ${there}/project`);
        await machineRun({ page: ada, folder: `${there}/project`, title: "Far away", ms: 60_000, start: async ({ code }) => {
          const address = `http://127.0.0.1:${port}`;
          const line = `curl -fsSL ${address}/apps/quicksilver/ui/install.sh | sh -s -- machine join ${address} ${code}`;
          const program = await start("ssh", ["-o", "BatchMode=yes", "-o", "ExitOnForwardFailure=yes", "-R", `${port}:127.0.0.1:${port}`, far, `${bare} sh -c '${line}'`], { ...process.env }, /Far away: joined/, 180_000);
          return { stop: async () => { ssh(far, `kill $(sed 's/.*"pid":\\([0-9]*\\).*/\\1/' ${there}/.config/quicksilver-machine/*.lock)`); await program.ended; } };
        } });
        const its = JSON.parse(ssh(far, `${bare} ${there}/.local/bin/quicksilver version --json`));
        assert.equal(its.quicksilver, version.quicksilver);
        console.log(`ok  ${far} (${its.platform}) gets its own binary from the server through a tunnel, joins and passes the same run`);
        assert.equal(ssh(far, `ps -axo pid,args | grep -F ${there} | grep -v grep || true`), "", "nothing is left running there");
      } finally { ssh(far, `rm -rf ${there}`); }
    }

    const copy = join(server.HOME, "copy");
    assert.equal((await quicksilver("server", "backup", copy, "--data", records)).code, 0);
    await end(stack);
    const rehearsed = await quicksilver("server", "rehearse", "--json", "--data", records, "--port", String(port));
    assert.deepEqual(JSON.parse(rehearsed.out).trouble, []);
    stack = await start(binary, ["serve", "--data", copy, "--port", String(port)], server, /the node itself is at/);
    assert.equal(JSON.parse((await quicksilver("server", "status", "--json", "--data", copy)).out).owners[0].name, "Ada");
    await end(stack);
    const left = (await once("/bin/ps", ["-eo", "args"], server)).out.split("\n").filter((line) => line.includes(dir));
    assert.deepEqual(left.filter((line) => !line.startsWith("/bin/ps")), [], "nothing it started is left");
  });

  await run();
} finally {
  await browser?.close();
  for (const child of children) if (child.exitCode === null) child.kill("SIGTERM");
  await Promise.all(children.map((child) => child.exitCode ?? child.signalCode ?? new Promise((done) => child.once("exit", done))));
  rmSync(dir, { recursive: true, force: true });
}
