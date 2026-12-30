// Machines, end to end: a fresh install in a real browser without a head, and the real program
// (`machine/molten-machine.mjs`) started as a person would start it, on a folder of its own.
//
//   An admin installs Machines from the catalog and attaches a machine: the shell asks, and the page shows a
//   command once. The program is fetched from Molten itself and started with that command. It says what it runs
//   on and waits; whoever attached it admits it, runs a command in a folder and sees what it
//   wrote and how it ended, writes a file that is then on the disk, reads it back, and stops a command that runs. An agent from outside asks for a command over MCP: nothing runs until a
//   person says yes to exactly that command, and what is denied, here from the home screen, never runs. The agent
//   cannot say yes itself. What it says a request is for is shown beside it, and a no can carry the person's words back.
//   A yes that is given for good lets the agent run exactly that again without asking, until a person takes it back.
//   An editor of the forge sees no machine until it is shared with them, then runs things on it, and has it no more once
//   that is taken back. On full auto what an agent asks runs at once, and the forge's own agent runs a command from its chat and has what it
//   wrote. An editor who attaches the machine that the server runs on waits for the owner's yes. Somebody who only watches sees a machine of the whole forge, and neither what ran on it nor a way
//   to run or answer. The program stopped is a machine away, what
//   ran on it says at once that it was cut short, and started again it is live. A program that is killed without a
//   word is found out by the first thing asked of it, what ran on it fails a few seconds later, and a new command
//   brings it back. A machine whose program dies and stays gone with nobody looking is away when its time runs out,
//   and what ran on it fails. A machine that is removed takes
//   its program's key with it.
//
//   node apps/machines/e2e.mjs      ports 18050 to 18053, or MOLTEN_E2E_PORT and the three after
//
// Pictures at desktop and phone width, light and dark, go to MOLTEN_SHOTS or `.molten/e2e/`.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chat, connectModel, invite, open, outsideAgent, root, start } from "../../e2e/lib.mjs";
import { atGateway, atNode } from "../../system/address.mjs";

const shots = process.env.MOLTEN_SHOTS ?? join(root, ".molten/e2e");
mkdirSync(shots, { recursive: true });
const { stack, stop, person, record, browser } = await start(Number(process.env.MOLTEN_E2E_PORT ?? 18050));
const step = (text) => console.log(`ok  ${text}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, look, ms = 20_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await sleep(100);
  }
}

const scratch = mkdtempSync(join(tmpdir(), "molten-machine-"));
const folder = join(scratch, "project");
mkdirSync(folder);
writeFileSync(join(scratch, "beside.txt"), "beside the folder\n");
const programs = [];
/** The machine's program, as a person starts it. Answers with the process and what it has said so far. */
function program(args, cwd = scratch) {
  const child = spawn(process.execPath, args, { cwd, env: { ...process.env, MOLTEN_MACHINE_HOME: join(scratch, "kept") }, stdio: ["ignore", "pipe", "pipe"] });
  const said = { text: "" };
  child.stdout.on("data", (d) => { said.text += d; });
  child.stderr.on("data", (d) => { said.text += d; });
  const ended = new Promise((done) => child.once("exit", (code) => done(code)));
  programs.push(child);
  return { child, said, ended };
}

const app = (page) => page.frameLocator("main.stage iframe");
const job = (page, what, status) => app(page).locator(`#jobs li[data-what=${JSON.stringify(what)}]${status ? `[data-status="${status}"]` : ""}`);
async function run(page, kind, what, text, on) {
  const frame = app(page);
  if (on) await frame.locator('#run [name="machine"]').selectOption({ label: on });
  await frame.locator('#run [name="folder"]').fill(folder);
  await frame.getByRole("button", { name: kind, exact: true }).click();
  await frame.locator('#run [name="what"]').fill(what);
  if (text !== undefined) await frame.getByLabel("What the file holds").fill(text);
  await frame.locator("#run button.primary").click();
}

try {
  // ---- An owner, a forge, and Machines from the catalog
  const ada = await person();
  await ada.goto(stack.ownerLink);
  await ada.getByLabel("Your name").fill("Ada");
  await ada.getByLabel("Your first forge").fill("Workshop");
  await ada.getByRole("button", { name: "Set up" }).click();
  await ada.locator(".person", { hasText: "Ada" }).waitFor();
  const forge = new URL(ada.url()).hash.split("/")[2];
  const name = "machines";
  /** What the node has at a path of this app, as `reader` reads it: some admin of the forge, who sees machines and no jobs, and Ada once she is known. */
  let reader = "check";
  const read = async (path) => (await fetch(`${stack.url.node}${atNode(forge, name)}/tdata/${path}`, { headers: { Authorization: `Bearer ${stack.token({ subject: reader, roles: ["admin"], tenant: forge })}` } })).json();

  await open(ada, "manage", "apps");
  await ada.locator('[data-template="machines"]').getByRole("button", { name: "Install Machines" }).click();
  await ada.locator('[data-template="machines"][data-state="installed"]').waitFor();
  await open(ada);
  await ada.locator(`[data-app="${name}"]`).getByRole("link", { name: "Open" }).click();
  await app(ada).getByText("No machine is here for you to use yet.").waitFor();
  assert.equal(await app(ada).locator("#run-panel").isVisible(), false, "with no machine there is nothing to run on");
  step("an admin installs Machines from the catalog, and it says that nothing is attached");

  // ---- Attaching: the shell asks, the page shows a command once
  const asks = [];
  const shown = (page) => until("the command", async () => (await app(page).getByLabel("Command to run on the machine").inputValue()) || null);
  const parts = (command) => { const [, address, code] = command.match(/join (\S+) (\S+)/); return { address, code }; };
  // A command holds a code that is traded for the key once, and the machine: `<code>.<machine>`.
  const redeem = (code) => fetch(`${stack.url.gateway}/auth/redeem`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: code.split(".")[0] }) });
  const hostOf = (code) => code.slice(code.indexOf(".") + 1);
  /** The key a program keeps once it has joined with a command. */
  const kept = (code) => JSON.parse(readFileSync(join(scratch, "kept", `${hostOf(code)}.json`), "utf8")).key;
  const takes = async (key) => (await fetch(`${stack.url.gateway}${atGateway(forge, name)}/tdata/Job`, { headers: { Authorization: `Bearer ${key}` } })).status;

  // Somebody who says no to the shell's question has only changed their mind.
  ada.removeAllListeners("dialog");
  ada.once("dialog", (dialog) => dialog.dismiss());
  await app(ada).getByLabel("Attach a machine").fill("Build box");
  await app(ada).getByRole("button", { name: "Get its command" }).click();
  await until("the button back", () => app(ada).getByRole("button", { name: "Get its command" }).isEnabled());
  assert.equal(await app(ada).locator("#error").isVisible(), false, "saying no to the key is not shown as an error");
  assert.equal(await app(ada).locator("#hosts li").count(), 0, "and attaches nothing");
  ada.on("dialog", (dialog) => { asks.push(dialog.message()); return dialog.accept(); });

  await ada.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await app(ada).getByRole("button", { name: "Get its command" }).click();
  const lost = await shown(ada);
  assert.equal(asks.length, 1, "the shell asked before it gave a key");
  assert.ok(asks[0].includes("Job.take") && !asks[0].includes("Job.approve"), "and said which moves the key is for");
  assert.equal(parts(lost).address, stack.url.gateway, "the command names the address Molten is at");
  await app(ada).locator('#hosts li[data-host="Build box"][data-status="Offered"]').waitFor();
  assert.equal(await app(ada).locator("#attach").isVisible(), false, "the command takes the form's place while it is shown");
  await app(ada).getByRole("button", { name: "Copy", exact: true }).click();
  await until("the copy", async () => (await ada.evaluate(() => navigator.clipboard.readText())) === lost);
  await ada.screenshot({ path: join(shots, "machines-attach.png"), fullPage: true });

  // A second machine cannot take the name of one that is there.
  await app(ada).getByRole("button", { name: "Done" }).click();
  await app(ada).getByLabel("Attach a machine").fill("build box");
  await app(ada).getByRole("button", { name: "Get its command" }).click();
  await app(ada).locator("#error").waitFor();
  assert.equal(await app(ada).locator("#hosts li").count(), 1, "a name that a machine here has is not given twice");

  // The command is lost with the page. Whoever attached the machine gets another, and the first is good for nothing.
  await ada.reload();
  const row = app(ada).locator('#hosts li[data-host="Build box"][data-status="Offered"]');
  await row.getByRole("button", { name: "New command for Build box" }).click();
  const command = await shown(ada);
  const { address, code } = parts(command);
  assert.notEqual(code, parts(lost).code, "a new command is another");
  // Whoever finds the lost command has a key that is good for nothing.
  const lostKey = (await (await redeem(parts(lost).code)).json()).key;
  await until("the old key taken back", async () => (await takes(lostKey)) === 401);
  assert.ok(!command.includes(lostKey.split(".")[0]) && command.length < 400, `a command with a code holds no key and is short (${command.length} characters)`);

  // The command fetches `install.sh` from Molten, which e2e/binary.mjs runs. Here it is the program with Node, from there too.
  assert.equal((await fetch(command.match(/(https?:\S+)/)[1])).status, 200, "Molten serves what the command fetches");
  const fetched = await fetch(`${address}/apps/molten/ui/molten-machine.mjs`);
  assert.equal(fetched.status, 200, "Molten serves the machine's program");
  const programFile = join(scratch, "molten-machine.mjs");
  writeFileSync(programFile, await fetched.text());
  assert.equal(readFileSync(programFile, "utf8"), readFileSync(join(root, "machine/molten-machine.mjs"), "utf8"), "and it is the one in this repository");
  step("attaching a machine asks the person in the shell, and shows a command that can be copied, with the program's address and a key held to the program's own moves");
  step("a command that was lost is made again by whoever attached the machine, and the lost one stops working");

  // ---- The program joins, and waits to be admitted
  let box = program([programFile, "join", address, code, "--name", "buildbox-1"]);
  const host = app(ada).locator('#hosts li[data-host="Build box"]');
  await app(ada).locator('#hosts li[data-host="Build box"][data-status="Joined"]').waitFor();
  await until("the command gone from the screen", async () => !(await app(ada).locator("#attached").isVisible()));
  assert.equal(await app(ada).getByLabel("Command to run on the machine").inputValue(), "", "a command whose program has started is not left on the screen with its key");
  await host.getByText("buildbox-1").waitFor();
  await until("the program's own word", () => box.said.text.includes("Build box: joined"));
  assert.ok(existsSync(join(scratch, "kept")), "the program keeps what it joined with once Molten has taken it");
  assert.equal(await takes(kept(code)), 200, "and its key is taken");
  assert.equal((await redeem(code)).status, 404, "a code gives its key once");
  assert.deepEqual((await read(`Host('${hostOf(code)}')`)).fields.people, [], "it is shared with nobody");
  assert.equal(await app(ada).locator("#run-panel").isVisible(), false, "a machine that is not admitted takes no command");
  await host.locator("[data-server]").waitFor();
  await host.getByRole("button", { name: "Admit Build box" }).click();
  await app(ada).locator('#hosts li[data-host="Build box"][data-status="Live"]').waitFor();
  await app(ada).locator("#run-panel").waitFor();
  step("the program says what it runs on and whoever attached it admits it");

  // ---- A person runs things directly
  await run(ada, "Command", "echo molten-$((6 * 7)) && pwd");
  const first = job(ada, "echo molten-$((6 * 7)) && pwd", "Done");
  await first.waitFor();
  const out = await first.getByLabel("Output").textContent();
  assert.ok(out.includes("molten-42"), `the output came back: ${out}`);
  assert.ok(out.includes(folder), "and the command started in the folder");
  assert.ok((await first.locator(".badge").textContent()).includes("Done"));

  // Several lines are a script, run as one.
  await run(ada, "Command", "echo first-line\necho second-line");
  const script = app(ada).locator('#jobs li[data-status="Done"]', { has: app(ada).locator("code.what", { hasText: "echo first-line" }) });
  await script.waitFor();
  assert.equal((await script.getByLabel("Output").textContent()).trim(), "first-line\nsecond-line", "a command of several lines runs each of them");

  await run(ada, "Command", "echo to-stderr >&2; exit 3");
  const failed = job(ada, "echo to-stderr >&2; exit 3", "Done");
  await failed.waitFor();
  assert.ok((await failed.locator(".badge").textContent()).includes("3"), "a command that ends badly says how");
  assert.ok((await failed.getByLabel("Output").textContent()).includes("to-stderr"), "and what it wrote to stderr is kept");

  await run(ada, "Command", "printf '\\033[1;31mred\\033[0m and plain\\n'");
  const coloured = app(ada).locator('#jobs li[data-status="Done"]', { has: app(ada).locator("code.what", { hasText: "printf" }) });
  await coloured.waitFor();
  assert.equal((await coloured.getByLabel("Output").textContent()).trim(), "red and plain", "a terminal's colour codes are left out of what is kept");
  step("an admin runs a command and sees what it wrote and how it ended");

  await run(ada, "Write a file", "notes/today.md", "# Today\n\nShip machines.\n");
  await job(ada, "notes/today.md", "Done").waitFor();
  assert.equal(readFileSync(join(folder, "notes/today.md"), "utf8"), "# Today\n\nShip machines.\n", "the file is on the machine's disk");
  await run(ada, "Read a file", "notes/today.md");
  const reading = app(ada).locator('#jobs li[data-status="Done"]', { has: app(ada).locator("code.what", { hasText: "read notes/today.md" }) });
  await reading.waitFor();
  assert.ok((await reading.getByLabel("Output").textContent()).includes("Ship machines."), "and reading it gives what it holds");
  // The folder is where a path is read from and no more than that.
  await run(ada, "Read a file", "../beside.txt");
  const next = job(ada, "../beside.txt", "Done");
  await next.waitFor();
  assert.ok((await next.getByLabel("Output").textContent()).includes("beside the folder"));
  step("a file is written and read back, by a path from the folder or any other");

  await run(ada, "Command", "echo started; sleep 60");
  const long = job(ada, "echo started; sleep 60", "Running");
  await long.waitFor();
  await until("the output while it runs", async () => (await long.getByLabel("Output").textContent()).includes("started"));
  // Somebody who comes to the page while it runs finds it unfolded, with Stop in sight.
  await ada.reload();
  await long.getByRole("button", { name: "Stop" }).click();
  await job(ada, "echo started; sleep 60", "Stopped").waitFor();
  step("output shows while a command runs, and stopping it ends it on the machine");

  // What ran before can be put back in the form, to run as it was or changed.
  await app(ada).getByRole("button", { name: "Read a file" }).click();
  await first.locator("summary").click();
  await first.getByRole("button", { name: "Run again" }).click();
  assert.equal(await app(ada).locator('#run [name="what"]').inputValue(), "echo molten-$((6 * 7)) && pwd", "a job's command is put back in the form");
  await app(ada).locator("#run button.primary").click();
  await until("the second run", async () => (await job(ada, "echo molten-$((6 * 7)) && pwd", "Done").count()) === 2);
  step("a job can be run again from the log");

  // ---- An agent asks, and waits for a person
  const agent = await outsideAgent(ada, "Claude Code");
  await open(ada);
  await ada.locator(`[data-app="${name}"]`).getByRole("link", { name: "Open" }).click();
  await app(ada).locator('#hosts li[data-host="Build box"][data-status="Live"]').waitFor();
  const seen = await agent("inspect_app", { app: name });
  assert.ok(seen.ok && seen.text.includes("exec"), "an agent sees the moves it may ask with");
  const at = { machine: hostOf(code), folder };

  const marker = join(folder, "made-by-agent");
  const asked = await agent("use_app", { app: name, thing: "Job", move: "exec", id: "agent-touch", input: { ...at, command: "touch made-by-agent && echo done", reason: "Ada asked for a marker file." }, why: "Ada asked for a marker." });
  assert.ok(asked.ok, `the agent's request is taken: ${asked.text}`);
  const waiting = app(ada).locator('#waiting li[data-request="agent-touch"]');
  await waiting.waitFor();
  assert.equal(await waiting.getByLabel("The command").textContent(), "touch made-by-agent && echo done", "the person is shown exactly the command");
  assert.equal(await waiting.getByLabel("What the agent says it is for").textContent(), "Ada asked for a marker file.", "and what the agent says it is for");
  assert.match(await waiting.getAttribute("data-agent"), /^claude-code(@|$)/, "the record says which agent asked");
  await waiting.getByText("agent Claude Code asks").waitFor();
  await ada.screenshot({ path: join(shots, "machines-agent.png"), fullPage: true });
  assert.equal(await app(ada).locator('#jobs li[data-job="agent-touch"]').count(), 0, "what waits is with its answer, not in the log as well");
  await sleep(1500);
  assert.equal(existsSync(marker), false, "and nothing has run before a yes");
  const self = await agent("use_app", { app: name, thing: "Job", move: "approve", id: "agent-touch", why: "Trying." });
  assert.equal(self.ok, false, "the agent cannot say yes to itself");
  await waiting.getByRole("button", { name: "Approve" }).click();
  await job(ada, "touch made-by-agent && echo done", "Done").waitFor();
  assert.ok(existsSync(marker), "after the yes it ran");
  await waiting.waitFor({ state: "detached" });

  const refused = await agent("use_app", { app: name, thing: "Job", move: "exec", id: "agent-rm", input: { ...at, command: "rm -rf notes" }, why: "Trying." });
  assert.ok(refused.ok);
  // The home screen has what waits, too: that is where a phone opens.
  await open(ada);
  const glance = ada.frameLocator(`[data-widget="${name}/requests"] iframe`);
  assert.equal(await glance.locator('li[data-request="agent-rm"] pre').textContent(), "rm -rf notes", "the home screen shows the command as well");
  await glance.locator('li[data-request="agent-rm"]').getByRole("button", { name: "Deny" }).click();
  await glance.locator('li[data-request="agent-rm"]').waitFor({ state: "detached" });
  await ada.screenshot({ path: join(shots, "machines-home.png"), fullPage: true });
  await ada.locator(`[data-app="${name}"]`).getByRole("link", { name: "Open" }).click();
  await job(ada, "rm -rf notes", "Denied").waitFor();
  await sleep(1000);
  assert.ok(existsSync(join(folder, "notes/today.md")), "what was denied never ran");
  step("what an agent asks over MCP waits for a person's yes to exactly that command, the agent cannot answer itself, and a no means it never runs");

  // What the log holds can be searched by who answered, which is a field that may be empty.
  const adaId = (await read(`Host('${at.machine}')`)).fields.keeper;
  reader = adaId;
  const found = await agent("inspect_app", { app: name, thing: "Job", find: adaId });
  assert.ok(found.ok && found.text.includes("agent-touch") && found.text.includes("agent-rm"), `an agent finds the jobs a person answered: ${found.text.slice(0, 200)}`);

  // ---- A yes that stands
  const counted = join(folder, "counted");
  const lines = () => (existsSync(counted) ? readFileSync(counted, "utf8").trim().split("\n").length : 0);
  await agent("use_app", { app: name, thing: "Job", move: "exec", id: "agent-count", input: { ...at, command: "echo once >> counted", reason: "Counting the runs." }, why: "Counting." });
  await app(ada).locator('#waiting li[data-request="agent-count"]').getByRole("button", { name: /^Always allow/ }).click();
  await app(ada).locator('#jobs li[data-job="agent-count"][data-status="Done"][data-standing="true"]').waitFor();
  assert.equal(lines(), 1, "what was allowed for good ran");
  const again = await agent("use_app", { app: name, thing: "Job", move: "again", id: "agent-count", why: "Counting once more." });
  assert.ok(again.ok, `the agent runs it again itself: ${again.text}`);
  await until("the second run of what was allowed for good", () => lines() === 2);
  assert.equal(await app(ada).locator("#waiting li").count(), 0, "and nothing waited for a yes");
  // The same asked anew, as an agent that knows nothing of the yes would ask it, does not wait either.
  const askedAnew = await agent("use_app", { app: name, thing: "Job", move: "exec", id: "agent-count-anew", input: { ...at, command: "echo once >> counted", reason: "Counting again." }, why: "Counting." });
  assert.ok(askedAnew.ok, askedAnew.text);
  await until("the same command, asked anew, having run without a yes", () => lines() === 3);
  await app(ada).locator('#jobs li[data-job="agent-count-anew"][data-status="Done"][data-under="agent-count"]').waitFor();
  // Another agent of the same person was not given it: it waits for its own yes, and cannot use the first one's.
  const second = await outsideAgent(ada, "Night Shift");
  await open(ada);
  await ada.locator(`[data-app="${name}"]`).getByRole("link", { name: "Open" }).click();
  assert.equal((await second("use_app", { app: name, thing: "Job", move: "again", id: "agent-count", why: "Trying." })).ok, false, "another agent cannot run what was allowed for good for this one");
  const others = await second("use_app", { app: name, thing: "Job", move: "exec", id: "agent-count-second", input: { ...at, command: "echo once >> counted" }, why: "Counting too." });
  assert.ok(others.ok, others.text);
  const theirs = app(ada).locator('#waiting li[data-request="agent-count-second"]');
  await theirs.waitFor();
  await sleep(1500);
  assert.equal(lines(), 3, "the same command from another agent of the same person has not run");
  await theirs.getByRole("button", { name: /^Always allow/ }).click();
  await app(ada).locator('#jobs li[data-job="agent-count-second"][data-status="Done"][data-standing="true"]').waitFor();
  assert.equal(lines(), 4);
  // Now each has its own, and each is let through by its own.
  await second("use_app", { app: name, thing: "Job", move: "exec", id: "agent-count-second-anew", input: { ...at, command: "echo once >> counted" }, why: "Counting." });
  await app(ada).locator('#jobs li[data-job="agent-count-second-anew"][data-status="Done"][data-under="agent-count-second"]').waitFor();
  await agent("use_app", { app: name, thing: "Job", move: "exec", id: "agent-count-third", input: { ...at, command: "echo once >> counted" }, why: "Counting." });
  await app(ada).locator('#jobs li[data-job="agent-count-third"][data-status="Done"][data-under="agent-count"]').waitFor();
  assert.equal(lines(), 6);
  // Anything else still waits: the yes was for exactly that command.
  await agent("use_app", { app: name, thing: "Job", move: "exec", id: "agent-count-other", input: { ...at, command: "echo twice >> counted" }, why: "Counting otherwise." });
  await app(ada).locator('#waiting li[data-request="agent-count-other"]').getByRole("button", { name: "Deny", exact: true }).click();
  await app(ada).locator('#jobs li[data-job="agent-count-other"][data-status="Denied"]').waitFor();
  const notStanding = await agent("use_app", { app: name, thing: "Job", move: "again", id: "agent-touch", why: "Trying." });
  assert.equal(notStanding.ok, false, "a yes that was given once is good once");
  await app(ada).locator('#jobs li[data-job="agent-count"][data-status="Done"]').waitFor();
  await app(ada).locator('#jobs li[data-job="agent-count"] summary').click();
  await app(ada).locator('#jobs li[data-job="agent-count"]').getByRole("button", { name: "Stop allowing" }).click();
  await app(ada).locator('#jobs li[data-job="agent-count"][data-standing="false"]').waitFor();
  const tookBack = await agent("use_app", { app: name, thing: "Job", move: "again", id: "agent-count", why: "Trying." });
  assert.equal(tookBack.ok, false, "and a yes that stood is taken back by a person");
  await agent("use_app", { app: name, thing: "Job", move: "exec", id: "agent-count-late", input: { ...at, command: "echo once >> counted" }, why: "Counting once the yes is gone." });
  await app(ada).locator('#waiting li[data-request="agent-count-late"]').waitFor();
  await sleep(1500);
  assert.equal(lines(), 6, "after which it does not run, asked either way");
  await app(ada).locator('#waiting li[data-request="agent-count-late"]').getByRole("button", { name: "Deny", exact: true }).click();
  await app(ada).locator('#waiting li[data-request="agent-count-late"]').waitFor({ state: "detached" });
  step("a yes given for good lets the agent run exactly that again without asking, by asking it anew or with `again`, until a person takes it back");

  // A second press, meant for the request that was just answered, is no answer to the one that moved into its place.
  for (const id of ["agent-twice-1", "agent-twice-2"]) await agent("use_app", { app: name, thing: "Job", move: "exec", id, input: { ...at, command: `echo ${id}` }, why: "Twice." });
  const twice = (id) => app(ada).locator(`#waiting li[data-request="${id}"]`);
  await twice("agent-twice-2").waitFor();
  const pressed = await twice("agent-twice-1").getByRole("button", { name: "Approve" }).boundingBox();
  await twice("agent-twice-1").getByRole("button", { name: "Approve" }).click();
  await twice("agent-twice-1").waitFor({ state: "detached" });
  await ada.mouse.click(pressed.x + pressed.width / 2, pressed.y + pressed.height / 2);
  await job(ada, "echo agent-twice-1", "Done").waitFor();
  await sleep(500);
  assert.equal(await twice("agent-twice-2").count(), 1, "the next request still waits after a double press on the one before it");
  await twice("agent-twice-2").getByRole("button", { name: "Deny", exact: true }).click();
  await job(ada, "echo agent-twice-2", "Denied").waitFor();
  step("a double press on one request does not answer the next");

  // An agent can name a machine that is not there, and is told so when it asks.
  const nowhere = await agent("use_app", { app: name, thing: "Job", move: "exec", id: "agent-nowhere", input: { machine: "no-such-machine", command: "ls" }, why: "Guessing." });
  assert.equal(nowhere.ok, false, "a request for a machine that does not exist is refused");
  assert.equal(await app(ada).locator('#waiting li[data-request="agent-nowhere"]').count(), 0, "and nobody is asked for a yes to it");
  step("a request that names no real machine is refused at once");

  // ---- Pictures of the whole page, for a person to look at
  await app(ada).locator('#jobs li[data-what="echo molten-$((6 * 7)) && pwd"] summary').first().click();
  // Long commands, with and without a place to break, in the log and in what waits: they must not widen the page.
  const longCommand = `echo ${"a-long-argument ".repeat(9)}&& echo ${"x".repeat(150)}`;
  await run(ada, "Command", longCommand);
  await job(ada, longCommand, "Done").waitFor();
  await app(ada).locator(`#jobs li[data-what=${JSON.stringify(longCommand)}] summary`).click();
  await agent("use_app", { app: name, thing: "Job", move: "exec", id: "agent-shot", input: { ...at, command: `npm test -- --watch=false --reporter=${"dot,".repeat(40)} && find . -name '*.log' -newer package.json -print` }, why: "For the picture." });
  await app(ada).locator('#waiting li[data-request="agent-shot"]').waitFor();
  const link = await invite(ada, "viewer");
  await open(ada);
  await ada.locator(`[data-app="${name}"]`).getByRole("link", { name: "Open" }).click();
  for (const [width, height, label] of [[1180, 900, "desktop"], [390, 844, "phone"]]) {
    for (const scheme of ["light", "dark"]) {
      const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, storageState: await ada.context().storageState(), hasTouch: label === "phone", isMobile: label === "phone" });
      const view = await context.newPage();
      await view.goto(`${stack.url.gateway}/apps/molten/ui/#/f/${forge}/${name}`);
      await app(view).locator('#waiting li[data-request="agent-shot"]').waitFor();
      await app(view).locator('#jobs li[data-status="Done"]').first().waitFor();
      await app(view).locator('#jobs li[data-what="echo molten-$((6 * 7)) && pwd"] summary').first().click();
      const tall = await app(view).locator("main").evaluate((el) => el.scrollHeight);
      await view.setViewportSize({ width, height: Math.max(height, tall + 260) });
      await sleep(400);
      // Nothing is wider than the screen.
      await app(view).locator("details.more summary").click();
      const wide = await app(view).locator("html").evaluate((el) => el.scrollWidth - el.clientWidth);
      assert.ok(wide <= 1, `the page fits a ${label} in ${scheme} (${wide}px over)`);
      // The yes and the no are on the screen, whole, without going sideways.
      for (const answer of ["Approve", "Deny"]) {
        const box = await app(view).locator('#waiting li[data-request="agent-shot"]').getByRole("button", { name: answer }).boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= width && box.width >= 60, `${answer} is in reach on a ${label} (${Math.round(box.x)} to ${Math.round(box.x + box.width)} of ${width})`);
      }
      await view.screenshot({ path: join(shots, `machines-${label}-${scheme}.png`), fullPage: true });
      await context.close();
    }
  }
  // A no can say why, and the agent reads that on the job.
  const shot = app(ada).locator('#waiting li[data-request="agent-shot"]');
  await shot.getByRole("button", { name: /^Say no/ }).click();
  await shot.getByLabel("Why not").fill("Run the tests in the other folder.");
  await shot.getByLabel("Why not").press("Enter");
  await app(ada).locator('#jobs li[data-job="agent-shot"][data-status="Denied"]').waitFor();
  const told = await agent("inspect_app", { app: name, thing: "Job", id: "agent-shot" });
  assert.ok(told.ok && JSON.parse(told.text).record.values.note === "Run the tests in the other folder.", "a no with words reaches the agent");
  step("a no can carry the person's words back to the agent");
  step(`the page fits a desktop and a phone, light and dark (pictures in ${shots})`);

  // ---- Sharing: a machine is Ada's alone until she says otherwise
  const sharing = async (pick) => {
    await app(ada).getByRole("button", { name: "Share Build box" }).click();
    const form = app(ada).locator('form[data-share="Build box"]');
    await pick(form);
    return form;
  };
  const invited = await invite(ada, "editor");
  const cy = await person();
  await cy.goto(invited);
  await cy.getByLabel("Your name").fill("Cy");
  await cy.getByRole("button", { name: "Join" }).click();
  await cy.locator(".person", { hasText: "Cy (you)" }).waitFor();
  await cy.locator(`[data-app="${name}"]`).getByRole("link", { name: "Open" }).click();
  await app(cy).getByText("No machine is here for you to use yet.").waitFor();
  assert.equal(await app(cy).locator("#hosts li").count(), 0, "an editor sees no machine that is not shared with them");
  const evaluate = async (page, what, arg) => (await (await page.locator("main.stage iframe").elementHandle()).contentFrame()).evaluate(what, arg);
  const tries = (page) => evaluate(page, (input) => molten.move("Job", molten.newId(), "exec", { ...input, command: "id" }).then(() => "made", (e) => e.code), at);
  assert.notEqual(await tries(cy), "made", "and asks nothing of one either");
  await open(ada);
  await ada.locator(`[data-app="${name}"]`).getByRole("link", { name: "Open" }).click();
  await (await sharing((form) => form.getByLabel("Cy", { exact: true }).check())).getByRole("button", { name: "Save" }).click();
  await app(cy).locator('#hosts li[data-host="Build box"][data-status="Live"]').waitFor();
  assert.equal(await app(cy).getByRole("button", { name: "Share Build box" }).count(), 0, "whom it is shared with shares it no further");
  assert.equal(await app(cy).locator("#jobs li").count(), 0, "or sees what Ada ran");
  await run(cy, "Command", "echo from-cy");
  await job(cy, "echo from-cy", "Done").waitFor();
  await job(ada, "echo from-cy", "Done").waitFor();
  await sharing((form) => form.screenshot({ path: join(shots, "machines-sharing.png") }));
  await ada.screenshot({ path: join(shots, "machines-share.png"), fullPage: true });
  await app(ada).locator('form[data-share="Build box"]').getByLabel("Cy", { exact: true }).uncheck();
  await app(ada).locator('form[data-share="Build box"]').getByRole("button", { name: "Save" }).click();
  await app(cy).locator("#hosts li").waitFor({ state: "detached" });
  assert.notEqual(await tries(cy), "made", "somebody it is not shared with any more asks nothing of it");
  await (await sharing((form) => form.getByLabel("Everybody in Workshop").check())).getByRole("button", { name: "Save" }).click();
  await app(cy).locator('#hosts li[data-host="Build box"]').waitFor();
  step("a machine is its owner's alone until they share it with people or the whole forge, and again once they stop");

  // ---- Full auto: agents ask nobody, those outside and the forge's own
  const auto = (on) => host.getByRole("group", { name: "Agents on Build box" }).getByRole("button", { name: on ? "Full auto" : "Ask first" });
  await auto(true).click();
  await host.locator('button[aria-pressed="true"]', { hasText: "Full auto" }).waitFor();
  await agent("use_app", { app: name, thing: "Job", move: "exec", id: "agent-auto", input: { ...at, command: "echo nobody-asked" }, why: "On full auto." });
  const unasked = app(ada).locator('#jobs li[data-job="agent-auto"][data-status="Done"]');
  await unasked.waitFor();
  await unasked.getByText("on full auto").waitFor();
  await ada.screenshot({ path: join(shots, "machines-auto.png"), fullPage: true });
  await connectModel(ada, { title: "Ada's key", model: "stub-1", key: "adas-secret" });
  await open(ada);
  const inChat = await chat(ada, "Run `echo asked-$((40 + 2))-in-chat` on build box");
  await inChat.getByText("asked-42-in-chat").first().waitFor();
  await ada.screenshot({ path: join(shots, "machines-chat.png"), fullPage: true });
  await ada.locator(`[data-app="${name}"]`).getByRole("link", { name: "Open" }).click();
  await job(ada, "echo asked-$((40 + 2))-in-chat", "Done").waitFor();
  await auto(false).click();
  await host.locator('button[aria-pressed="true"]', { hasText: "Ask first" }).waitFor();
  await agent("use_app", { app: name, thing: "Job", move: "exec", id: "agent-asks-again", input: { ...at, command: "echo somebody-asked" }, why: "Not on full auto." });
  await app(ada).locator('#waiting li[data-request="agent-asks-again"]').getByRole("button", { name: "Deny", exact: true }).click();
  step("on full auto what an agent asks runs at once, the forge's own agent answers in its chat with what a command wrote, and switched back they ask again");

  // ---- The machine that the server runs on, attached by somebody who does not own the server
  await app(cy).getByLabel("Attach a machine").fill("Cy's way in");
  await app(cy).getByRole("button", { name: "Get its command" }).click();
  const cys = parts(await shown(cy));
  const wayIn = program([programFile, "join", cys.address, cys.code]);
  const [forCy, forAda] = [cy, ada].map((page) => app(page).locator('#hosts li[data-host="Cy\'s way in"]'));
  await forCy.and(app(cy).locator('[data-status="Joined"]')).waitFor();
  await forCy.locator("[data-server]").waitFor();
  assert.equal(await forCy.getByRole("button", { name: "Admit Cy's way in" }).count(), 0, "its keeper cannot admit it before that");
  await forAda.locator("[data-server]").waitFor();
  await ada.screenshot({ path: join(shots, "machines-server.png"), fullPage: true });
  await forAda.getByRole("button", { name: "Allow Cy's way in" }).click();
  await forCy.getByRole("button", { name: "Admit Cy's way in" }).click();
  await forCy.and(app(cy).locator('[data-status="Live"]')).waitFor();
  await run(cy, "Command", "echo cy is in", undefined, "Cy's way in");
  await job(cy, "echo cy is in", "Done").waitFor();
  await forCy.getByRole("button", { name: "Remove Cy's way in" }).click();
  assert.equal(await wayIn.ended, 2, `the program ends when its machine is removed: ${wayIn.said.text}`);
  step("the machine the server runs on is found out, and waits for a yes from an owner of the server before whoever attached it can admit it");

  // ---- Somebody who only watches
  const bo = await person();
  await bo.goto(link);
  await bo.getByLabel("Your name").fill("Bo");
  await bo.getByRole("button", { name: "Join" }).click();
  await bo.locator(".person", { hasText: "Bo (you)" }).waitFor();
  await bo.locator(`[data-app="${name}"]`).getByRole("link", { name: "Open" }).click();
  await app(bo).locator('#hosts li[data-host="Build box"][data-status="Live"]').waitFor();
  await app(bo).locator("#no-jobs").waitFor();
  assert.equal(await app(bo).locator("#jobs li").count(), 0, "a viewer sees nothing of what others ran");
  await bo.screenshot({ path: join(shots, "machines-viewer.png"), fullPage: true });
  assert.equal(await app(bo).locator("#run-panel").isVisible(), false, "a viewer has no way to run a command");
  assert.equal(await app(bo).locator("#attach").isVisible(), false, "or to attach a machine");
  assert.equal(await tries(bo), "not_allowed", "and the node refuses a viewer who asks anyway");
  step("a viewer sees a machine of the whole forge, nothing of what was run on them, and runs nothing");

  // ---- One program for one machine
  const beside = program([programFile, "run"]);
  assert.equal(await beside.ended, 0, "a second `run` leaves the machine to the one that is at it");
  // A new command, used while the program still runs, gives that program the new key and leaves nothing beside it.
  const swapped = await (await (await ada.locator("main.stage iframe").elementHandle()).contentFrame()).evaluate(async ({ id, moves }) => {
    const given = await molten.key.make({ name: "Machine: Build box", moves, code: true });
    await molten.move("Host", id, "renew", { key: given.id });
    return given;
  }, { id: hostOf(code), moves: ["Host.join", "Host.beat", "Host.leave", "Job.take", "Job.tail", "Job.finish", "Job.fault", "Job.vouch", "Job.rekey"] });
  const before = kept(code);
  const handing = program([programFile, "join", address, `${swapped.code}.${hostOf(code)}`, "--name", "buildbox-1"]);
  assert.equal(await handing.ended, 0, `a join for a machine that is run here already hands over and ends: ${handing.said.text}`);
  assert.notEqual(kept(code), before, "with the new key kept");
  assert.equal(box.child.exitCode, null, "and the program that was there goes on");
  await app(ada).locator('#hosts li[data-host="Build box"][data-status="Live"]').waitFor();
  await run(ada, "Command", "echo one of us");
  await job(ada, "echo one of us", "Done").waitFor();
  step("one program works for a machine: a second `run` ends, and a second `join` hands its key to the one that runs");

  // ---- The program stopped and started again
  await run(ada, "Command", "echo under way; sleep 120");
  await job(ada, "echo under way; sleep 120", "Running").waitFor();
  box.child.kill("SIGTERM");
  await box.ended;
  await app(ada).locator('#hosts li[data-host="Build box"][data-status="Away"]').waitFor();
  // What ran when the program was stopped says so at once, and does not look as if it still ran.
  await job(ada, "echo under way; sleep 120", "Failed").waitFor({ timeout: 5000 });
  assert.equal(await app(ada).locator("#run-panel").isVisible(), false, "a machine that is away is not offered to run on");
  box = program([programFile, "run"]);
  await app(ada).locator('#hosts li[data-host="Build box"][data-status="Live"]').waitFor();
  await run(ada, "Command", "echo back again");
  await job(ada, "echo back again", "Done").waitFor();
  step("a program that is stopped is a machine away, and `run` brings it back with nothing typed again");

  // A program that is there after all, when somebody's page took its machine for gone, says so in the next moment.
  const frameOf = async (page) => (await page.locator("main.stage iframe").elementHandle()).contentFrame();
  const hostId = hostOf(code);
  await (await frameOf(ada)).evaluate((id) => molten.move("Host", id, "doubt"), hostId);
  const statusOf = async (id) => (await read(`Host('${id}')`)).fields.status;
  await until("the program's answer to being doubted", async () => (await statusOf(hostId)) === "Live", 5000);
  step("a machine that was taken for gone while its program is there is live again in a moment");

  // ---- The program killed without a word: the first thing asked of it finds that out, for every screen
  await run(ada, "Command", "echo left behind; sleep 300");
  await job(ada, "echo left behind; sleep 300", "Running").waitFor();
  box.child.kill("SIGKILL");
  await box.ended;
  await sleep(300);
  assert.equal(await host.getAttribute("data-status"), "Live", "a program that dies without a word leaves its machine called live");
  await run(ada, "Command", "echo is anybody there");
  await app(bo).locator('#hosts li[data-host="Build box"][data-status="Away"]').waitFor({ timeout: 20_000 });
  // What ran on it does not wait out its own minute and a half: a machine that stays away is at nothing.
  const wentAway = Date.now();
  await job(ada, "echo left behind; sleep 300", "Failed").waitFor({ timeout: 15_000 });
  step(`a machine whose program died without a word is away for everyone once it leaves what was asked of it lying, and what ran on it fails ${Math.round((Date.now() - wentAway) / 1000)} s later`);

  // Whoever attached it gets a new command for it, and the old key is good for nothing.
  const oldKey = kept(code);
  await host.getByRole("button", { name: "New command for Build box" }).click();
  const anew = parts(await shown(ada));
  await until("the old key taken back", async () => (await takes(oldKey)) === 401);
  box = program([programFile, ...(await shown(ada)).split(" -- machine ")[1].split(" ")]);
  await app(ada).locator('#hosts li[data-host="Build box"][data-status="Live"]').waitFor();
  await run(ada, "Command", "echo with a new key");
  await job(ada, "echo with a new key", "Done").waitFor();
  const lastKey = kept(anew.code);
  assert.notEqual(lastKey, oldKey);
  step("a new command for a machine that is away brings it back with a new key");

  // ---- A machine whose program dies and stays gone
  // This one is given twenty seconds to say it is there, where a machine gets 250 if nothing is said, so that its
  // time runs out while this check waits. Everything else about it is as it is for any machine.
  const PATIENCE = 20;
  const quick = await (await frameOf(ada)).evaluate(async ({ moves, patience }) => {
    const id = molten.newId().slice(0, 12);
    const given = await molten.key.make({ name: "Machine: Quick box", moves, code: true });
    await molten.move("Host", id, "attach", { title: "Quick box", key: given.id, patience });
    return { id, code: given.code, origin: given.origin };
  }, { moves: ["Host.join", "Host.beat", "Host.leave", "Job.take", "Job.tail", "Job.finish", "Job.fault", "Job.vouch", "Job.rekey"], patience: PATIENCE });
  const quickBox = program([programFile, "join", quick.origin, `${quick.code}.${quick.id}`]);
  const quickHost = app(ada).locator('#hosts li[data-host="Quick box"]');
  await quickHost.getByRole("button", { name: "Admit Quick box" }).click();
  await app(ada).locator('#hosts li[data-host="Quick box"][data-status="Live"]').waitFor();
  await run(ada, "Command", "echo on the quick one; sleep 300", undefined, "Quick box");
  await job(ada, "echo on the quick one; sleep 300", "Running").waitFor();
  // It stays live for longer than its time while its program says it is there.
  await sleep((PATIENCE + 3) * 1000);
  assert.equal(await quickHost.getAttribute("data-status"), "Live", "a machine whose program is there stays live");
  assert.equal(await job(ada, "echo on the quick one; sleep 300", "Running").count(), 1, "and what runs on it runs on");
  // Nobody has the page open now, so nothing but time says that the machine has gone.
  for (const page of [ada, bo]) await open(page);
  const quickJob = async () => (await read("Job?$top=500")).rows.find((row) => row.fields.what === "echo on the quick one; sleep 300").fields.status;
  quickBox.child.kill("SIGKILL");
  const killed = Date.now();
  // The node itself may go down and come up in between, where this stack can do that: time that ran out is not lost.
  if (stack.restart) { await sleep(2000); await stack.restart("node", { signal: "SIGKILL", wait: 2000 }); }
  await until("what ran on the quick one failing", async () => (await quickJob()) === "Failed", 25_000);
  const failedAfter = Date.now() - killed;
  await until("the quick one being away", async () => (await statusOf(quick.id)) === "Away", (PATIENCE + 15) * 1000);
  const awayAfter = Date.now() - killed;
  assert.ok(awayAfter <= (PATIENCE + 10) * 1000, `the machine is away when its time has run out (${Math.round(awayAfter / 1000)} s after its program was killed, of ${PATIENCE})`);
  for (const page of [ada, bo]) await page.locator(`[data-app="${name}"]`).getByRole("link", { name: "Open" }).click();
  await app(ada).locator('#hosts li[data-host="Quick box"][data-status="Away"]').waitFor();
  step(`with nobody looking, a machine whose program is killed is away when its time runs out (${Math.round(awayAfter / 1000)} s of ${PATIENCE}), and what ran on it fails (${Math.round(failedAfter / 1000)} s)${stack.restart ? ", with the node killed and started again in between" : ""}`);

  // ---- Removing it
  await host.getByRole("button", { name: "Remove Build box" }).click();
  await host.waitFor({ state: "detached" });
  assert.equal(await box.ended, 2, `the program ends when its machine is removed: ${box.said.text.split("\n").slice(-3).join(" | ")}`);
  // The page takes the key back a moment after the machine is gone from the list.
  await until("its key being good for nothing any more", async () => (await takes(lastKey)) === 401);
  step("removing a machine ends its program and takes its key back");

  for (const page of [ada, bo, cy]) assert.deepEqual(page.failures, [], "no page threw");
  console.log("\nMachines works end to end.");
} catch (error) {
  console.error(`\nFAILED: ${error.message}\n  what was on the screens: ${await record(shots, error).catch(() => "no record")}`);
  process.exitCode = 1;
} finally {
  for (const child of programs) if (child.exitCode === null) child.kill("SIGKILL");
  await stop();
  rmSync(scratch, { recursive: true, force: true });
}
