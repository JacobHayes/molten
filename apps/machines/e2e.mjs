// Machines, end to end: a fresh install in a real browser without a head, and the real program
// (`machine/molten-machine.mjs`) started as a person would start it, on a folder of its own.
//
//   An admin installs Machines from the catalog and attaches a machine: the shell asks, and the page shows a
//   command once. The program is fetched from Molten itself and started with that command. It says what it runs
//   on and waits; the admin admits it, and its folder is a workspace. An editor runs a command and sees what it
//   wrote and how it ended, writes a file that is then on the disk, reads it back, is refused a path outside the
//   folder, and stops a command that runs. An agent from outside asks for a command over MCP: nothing runs until a
//   person says yes to exactly that command, and what is denied, here from the home screen, never runs. The agent
//   cannot say yes itself. What it says an ask is for is shown beside it, and a no can carry the person's words back.
//   Somebody who only watches sees the log and no way to run or answer. The program stopped is a machine away, what
//   ran on it says at once that it was cut short, and started again it is live. A machine that is removed takes its program's key with it.
//
//   node apps/machines/e2e.mjs      ports 18050 to 18053, or MOLTEN_E2E_PORT and the three after
//
// Pictures at desktop and phone width, light and dark, go to MOLTEN_SHOTS or `.molten/e2e/`.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { invite, open, outsideAgent, root, start } from "../../e2e/lib.mjs";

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
writeFileSync(join(scratch, "outside.txt"), "not the workspace's\n");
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
async function run(page, kind, what, text) {
  const frame = app(page);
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
  const name = `machines_${forge}`;

  await open(ada, "manage");
  await ada.locator('[data-template="machines"]').getByRole("button", { name: "Install Machines" }).click();
  await ada.locator('[data-template="machines"][data-state="installed"]').waitFor();
  await open(ada);
  await ada.locator(`[data-app="${name}"]`).getByRole("link", { name: "Open" }).click();
  await app(ada).getByText("No computer is attached to this forge yet.").waitFor();
  assert.equal(await app(ada).locator("#run-panel").isVisible(), false, "with no machine there is nothing to run on");
  step("an admin installs Machines from the catalog, and it says that nothing is attached");

  // ---- Attaching: the shell asks, the page shows a command once
  const asks = [];
  const shown = (page) => until("the command", async () => (await app(page).getByLabel("Command to run on the machine").inputValue()) || null);
  const parts = (command) => { const [fetchLine, joinLine] = command.split("\n"); const [, address, code] = joinLine.match(/join (\S+) (\S+)/); return { fetchLine, address, code }; };
  const keyOf = (code) => JSON.parse(Buffer.from(code.split(".")[1], "base64url").toString()).key;
  const takes = async (code) => (await fetch(`${stack.url.gateway}/api/automatons/${name}/tdata/Job`, { headers: { Authorization: `Bearer ${keyOf(code)}` } })).status;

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
  const { fetchLine, address, code } = parts(command);
  assert.notEqual(keyOf(code), keyOf(parts(lost).code), "a new command holds a new key");
  await until("the old key taken back", async () => (await takes(parts(lost).code)) === 401);
  assert.equal(await takes(code), 200, "and the new one is taken");

  // The program comes from Molten itself, as the command's first line fetches it.
  const from = fetchLine.match(/(https?:\S+)/)[1];
  const fetched = await fetch(from);
  assert.equal(fetched.status, 200, "Molten serves the machine's program");
  const programFile = join(scratch, "molten-machine.mjs");
  writeFileSync(programFile, await fetched.text());
  assert.equal(readFileSync(programFile, "utf8"), readFileSync(join(root, "machine/molten-machine.mjs"), "utf8"), "and it is the one in this repository");
  step("attaching a machine asks the person in the shell, and shows a command that can be copied, with the program's address and a key held to the program's own moves");
  step("a command that was lost is made again by whoever attached the machine, and the lost one stops working");

  // ---- The program joins, and waits to be admitted
  let box = program([programFile, "join", address, code, "--folder", folder, "--name", "buildbox-1"]);
  const host = app(ada).locator('#hosts li[data-host="Build box"]');
  await app(ada).locator('#hosts li[data-host="Build box"][data-status="Joined"]').waitFor();
  await until("the command gone from the screen", async () => !(await app(ada).locator("#attached").isVisible()));
  assert.equal(await app(ada).getByLabel("Command to run on the machine").inputValue(), "", "a command whose program has started is not left on the screen with its key");
  await host.getByText("buildbox-1").waitFor();
  await until("the program's own word", () => box.said.text.includes("Build box: joined"));
  assert.ok(existsSync(join(scratch, "kept")), "the program keeps what it joined with once Molten has taken it");
  await host.locator('[data-workspace="project"]').waitFor();
  assert.equal(await app(ada).locator("#run-panel").isVisible(), false, "a machine that is not admitted takes no command");
  await host.getByRole("button", { name: "Admit Build box" }).click();
  await app(ada).locator('#hosts li[data-host="Build box"][data-status="Live"]').waitFor();
  await app(ada).locator("#run-panel").waitFor();
  step("the program says what it runs on and offers its folder, and an admin admits it");

  // ---- A person runs things directly
  await run(ada, "Command", "echo molten-$((6 * 7)) && pwd");
  const first = job(ada, "echo molten-$((6 * 7)) && pwd", "Done");
  await first.waitFor();
  const out = await first.getByLabel("Output").textContent();
  assert.ok(out.includes("molten-42"), `the output came back: ${out}`);
  assert.ok(out.includes(folder), "and the command ran in the workspace's folder");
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
  await run(ada, "Read a file", "../outside.txt");
  const outside = job(ada, "../outside.txt", "Failed");
  await outside.waitFor();
  assert.ok(!(await outside.textContent()).includes("not the workspace's"), "a path outside the workspace's folder is not read");
  step("a file is written and read back, and a path outside the folder is refused by the program");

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
  const agent = await outsideAgent(ada, "Ada's agent");
  await open(ada);
  await ada.locator(`[data-app="${name}"]`).getByRole("link", { name: "Open" }).click();
  await app(ada).locator('#hosts li[data-host="Build box"][data-status="Live"]').waitFor();
  const seen = await agent("inspect_app", { app: name });
  assert.ok(seen.ok && seen.text.includes("exec"), "an agent sees the moves it may ask with");
  const listed = await fetch(`${stack.url.node}/automatons/${name}/tdata/Workspace`, { headers: { Authorization: `Bearer ${stack.token({ subject: "check", roles: ["admin"] })}` } }).then((r) => r.json());
  const workspace = listed.rows[0].id;

  const marker = join(folder, "made-by-agent");
  const asked = await agent("use_app", { app: name, thing: "Job", move: "exec", id: "agent-touch", input: { workspace, command: "touch made-by-agent && echo done", reason: "Ada asked for a marker file." }, why: "Ada asked for a marker." });
  assert.ok(asked.ok, `the agent's ask is taken: ${asked.text}`);
  const waiting = app(ada).locator('#waiting li[data-ask="agent-touch"]');
  await waiting.waitFor();
  assert.equal(await waiting.getByLabel("The command").textContent(), "touch made-by-agent && echo done", "the person is shown exactly the command");
  assert.equal(await waiting.getByLabel("What the agent says it is for").textContent(), "Ada asked for a marker file.", "and what the agent says it is for");
  assert.equal(await app(ada).locator('#jobs li[data-job="agent-touch"]').count(), 0, "what waits is with its answer, not in the log as well");
  await sleep(1500);
  assert.equal(existsSync(marker), false, "and nothing has run before a yes");
  const self = await agent("use_app", { app: name, thing: "Job", move: "approve", id: "agent-touch", why: "Trying." });
  assert.equal(self.ok, false, "the agent cannot say yes to itself");
  await waiting.getByRole("button", { name: "Approve" }).click();
  await job(ada, "touch made-by-agent && echo done", "Done").waitFor();
  assert.ok(existsSync(marker), "after the yes it ran");
  await waiting.waitFor({ state: "detached" });

  const refused = await agent("use_app", { app: name, thing: "Job", move: "exec", id: "agent-rm", input: { workspace, command: "rm -rf notes" }, why: "Trying." });
  assert.ok(refused.ok);
  // The home screen has what waits, too: that is where a phone opens.
  await open(ada);
  const glance = ada.frameLocator(`[data-widget="${name}/asks"] iframe`);
  assert.equal(await glance.locator('li[data-ask="agent-rm"] pre').textContent(), "rm -rf notes", "the home screen shows the command as well");
  await glance.locator('li[data-ask="agent-rm"]').getByRole("button", { name: "Deny" }).click();
  await glance.locator('li[data-ask="agent-rm"]').waitFor({ state: "detached" });
  await ada.screenshot({ path: join(shots, "machines-home.png"), fullPage: true });
  await ada.locator(`[data-app="${name}"]`).getByRole("link", { name: "Open" }).click();
  await job(ada, "rm -rf notes", "Denied").waitFor();
  await sleep(1000);
  assert.ok(existsSync(join(folder, "notes/today.md")), "what was denied never ran");
  step("what an agent asks over MCP waits for a person's yes to exactly that command, the agent cannot answer itself, and a no means it never runs");

  // A second press, meant for the ask that was just answered, is no answer to the one that moved into its place.
  for (const id of ["agent-twice-1", "agent-twice-2"]) await agent("use_app", { app: name, thing: "Job", move: "exec", id, input: { workspace, command: `echo ${id}` }, why: "Twice." });
  const twice = (id) => app(ada).locator(`#waiting li[data-ask="${id}"]`);
  await twice("agent-twice-2").waitFor();
  const pressed = await twice("agent-twice-1").getByRole("button", { name: "Approve" }).boundingBox();
  await twice("agent-twice-1").getByRole("button", { name: "Approve" }).click();
  await twice("agent-twice-1").waitFor({ state: "detached" });
  await ada.mouse.click(pressed.x + pressed.width / 2, pressed.y + pressed.height / 2);
  await job(ada, "echo agent-twice-1", "Done").waitFor();
  await sleep(500);
  assert.equal(await twice("agent-twice-2").count(), 1, "the next ask still waits after a double press on the one before it");
  await twice("agent-twice-2").getByRole("button", { name: "Deny", exact: true }).click();
  await job(ada, "echo agent-twice-2", "Denied").waitFor();
  step("a double press on one ask does not answer the next");

  // An agent can name a workspace that is not there. That gets no yes, only a way to clear it.
  await agent("use_app", { app: name, thing: "Job", move: "exec", id: "agent-nowhere", input: { workspace: "no-such-workspace", command: "ls" }, why: "Guessing." });
  const nowhere = app(ada).locator('#waiting li[data-ask="agent-nowhere"]');
  await nowhere.waitFor();
  assert.equal(await nowhere.getByRole("button").count(), 1, "an ask for a workspace that does not exist has no yes to give");
  await nowhere.getByRole("button").click();
  await app(ada).locator('#jobs li[data-job="agent-nowhere"][data-status="Denied"]').waitFor();
  step("an ask that names no real workspace can only be cleared away");

  // ---- Pictures of the whole page, for a person to look at
  await app(ada).locator('#jobs li[data-what="echo molten-$((6 * 7)) && pwd"] summary').first().click();
  // Long commands, with and without a place to break, in the log and in what waits: they must not widen the page.
  const longCommand = `echo ${"a-long-argument ".repeat(9)}&& echo ${"x".repeat(150)}`;
  await run(ada, "Command", longCommand);
  await job(ada, longCommand, "Done").waitFor();
  await app(ada).locator(`#jobs li[data-what=${JSON.stringify(longCommand)}] summary`).click();
  await agent("use_app", { app: name, thing: "Job", move: "exec", id: "agent-shot", input: { workspace, command: `npm test -- --watch=false --reporter=${"dot,".repeat(40)} && find . -name '*.log' -newer package.json -print` }, why: "For the picture." });
  await app(ada).locator('#waiting li[data-ask="agent-shot"]').waitFor();
  const link = await invite(ada, "viewer");
  await open(ada);
  await ada.locator(`[data-app="${name}"]`).getByRole("link", { name: "Open" }).click();
  for (const [width, height, label] of [[1180, 900, "desktop"], [390, 844, "phone"]]) {
    for (const scheme of ["light", "dark"]) {
      const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, storageState: await ada.context().storageState(), hasTouch: label === "phone", isMobile: label === "phone" });
      const view = await context.newPage();
      await view.goto(`${stack.url.gateway}/apps/molten/ui/#/f/${forge}/${name}`);
      await app(view).locator('#waiting li[data-ask="agent-shot"]').waitFor();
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
        const box = await app(view).locator('#waiting li[data-ask="agent-shot"]').getByRole("button", { name: answer }).boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= width && box.width >= 60, `${answer} is in reach on a ${label} (${Math.round(box.x)} to ${Math.round(box.x + box.width)} of ${width})`);
      }
      await view.screenshot({ path: join(shots, `machines-${label}-${scheme}.png`), fullPage: true });
      await context.close();
    }
  }
  // A no can say why, and the agent reads that on the job.
  const shot = app(ada).locator('#waiting li[data-ask="agent-shot"]');
  await shot.getByRole("button", { name: /^Say no/ }).click();
  await shot.getByLabel("Why not").fill("Run the tests in the other workspace.");
  await shot.getByLabel("Why not").press("Enter");
  await app(ada).locator('#jobs li[data-job="agent-shot"][data-status="Denied"]').waitFor();
  const told = await agent("inspect_app", { app: name, thing: "Job", id: "agent-shot" });
  assert.ok(told.ok && JSON.parse(told.text).record.values.note === "Run the tests in the other workspace.", "a no with words reaches the agent");
  step("a no can carry the person's words back to the agent");
  step(`the page fits a desktop and a phone, light and dark (pictures in ${shots})`);

  // ---- Somebody who only watches
  const bo = await person();
  await bo.goto(link);
  await bo.getByLabel("Your name").fill("Bo");
  await bo.getByRole("button", { name: "Join" }).click();
  await bo.locator(".person", { hasText: "Bo (you)" }).waitFor();
  await bo.locator(`[data-app="${name}"]`).getByRole("link", { name: "Open" }).click();
  await app(bo).locator('#jobs li[data-status="Done"]').first().waitFor();
  assert.equal(await app(bo).locator("#run-panel").isVisible(), false, "a viewer has no way to run a command");
  assert.equal(await app(bo).locator("#attach").isVisible(), false, "or to attach a machine");
  const direct = await (await bo.locator("main.stage iframe").elementHandle()).contentFrame();
  const tried = await direct.evaluate((w) => molten.move("Job", molten.newId(), "exec", { workspace: w, command: "id" }).then(() => "made", (e) => e.code), workspace);
  assert.equal(tried, "not_allowed", "and the node refuses a viewer who asks anyway");
  step("a viewer sees the machines and the log, and runs nothing");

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

  // ---- Removing it
  await host.getByRole("button", { name: "Remove Build box" }).click();
  await host.waitFor({ state: "detached" });
  assert.equal(await box.ended, 2, `the program ends when its machine is removed: ${box.said.text.split("\n").slice(-3).join(" | ")}`);
  // The page takes the key back a moment after the machine is gone from the list.
  await until("its key being good for nothing any more", async () => (await takes(code)) === 401);
  step("removing a machine ends its program and takes its key back");

  for (const page of [ada, bo]) assert.deepEqual(page.failures, [], "no page threw");
  console.log("\nMachines works end to end.");
} catch (error) {
  console.error(`\nFAILED: ${error.message}\n  what was on the screens: ${await record(shots, error).catch(() => "no record")}`);
  process.exitCode = 1;
} finally {
  for (const child of programs) if (child.exitCode === null) child.kill("SIGKILL");
  await stop();
  rmSync(scratch, { recursive: true, force: true });
}
