// One run that whatever is a machine has to pass, whichever language it is written in: the program with Node
// (`machine/molten-machine.mjs`), the `molten` binary, or what takes their place later. What it checks is the
// protocol of `PROTOCOL` in that file, seen from the Machines app: it trades the code it is given for its key and says
// what it is, waits to be admitted, runs commands in its folder with what they write and how they end, shows what a long one writes while it
// runs and ends it when it is told to, reads and writes files and refuses a path outside, and says when it leaves.
//
// `page` is an admin's browser on Molten. `start({ address, code, folder })` starts the program in question and
// answers with `{ stop }`, which ends it as its owner would. `address` is where that computer reaches Molten, if not
// where the browser does. `folder` is on that computer, and what is in it is only looked at through the machine.
import assert from "node:assert/strict";
import { open } from "./lib.mjs";

export async function machineRun({ page, forge, start, folder, title, address, ms = 30_000 }) {
  const name = `machines_${forge}`;
  const app = page.frameLocator("main.stage iframe");
  const host = (status) => app.locator(`#hosts li[data-host=${JSON.stringify(title)}][data-status="${status}"]`);
  const job = (what, status) => app.locator(`#jobs li[data-status="${status}"]`, { has: app.locator("code.what", { hasText: what }) }).first();
  const output = async (row) => (await row.getByLabel("Output").textContent()).trim();
  /** Ask for something on this machine, and answer with its row in the log once it is where it is meant to come to. */
  async function ask(kind, what, status, { text, shown = what } = {}) {
    const where = app.locator('#run [name="workspace"]');
    const mine = await where.locator("option").evaluateAll((all, of) => all.map((o) => [o.value, o.textContent]).filter(([, label]) => label.includes(of)).map(([value]) => value), title);
    if (mine.length) await where.selectOption(mine[0]);
    await app.getByRole("button", { name: kind, exact: true }).click();
    await app.locator('#run [name="what"]').fill(what);
    if (text !== undefined) await app.getByLabel("What the file holds").fill(text);
    await app.locator("#run button.primary").click();
    const row = job(shown, status);
    await row.waitFor({ timeout: ms });
    return row;
  }

  await open(page, "manage", "apps");
  const template = page.locator('[data-template="machines"]');
  await page.locator('[data-template="machines"]').waitFor();
  if (await template.getAttribute("data-state") !== "installed") {
    await template.getByRole("button", { name: "Install Machines" }).click();
    await page.locator('[data-template="machines"][data-state="installed"]').waitFor();
  }
  await open(page);
  await page.locator(`[data-app="${name}"]`).getByRole("link", { name: "Open" }).click();
  await app.getByLabel("Attach a machine").fill(title);
  await app.getByRole("button", { name: "Get its command" }).click();
  let command = "";
  for (let i = 0; !command && i < 100; i++) { command = await app.getByLabel("Command to run on the machine").inputValue().catch(() => ""); if (!command) await page.waitForTimeout(100); }
  const [, given, code] = command.match(/join (\S+) (\S+)/);

  const program = await start({ address: address ?? given, code, folder });
  await host("Joined").waitFor({ timeout: ms });
  assert.equal(await app.locator(`#run [name="workspace"] option`, { hasText: title }).count(), 0, "a machine that nobody admitted takes nothing");
  await host("Joined").getByRole("button", { name: `Admit ${title}` }).click();
  await host("Live").waitFor({ timeout: ms });

  const ran = await output(await ask("Command", "echo molten-$((6 * 7)) && pwd", "Done"));
  assert.match(ran, /molten-42/, "what a command wrote comes back");
  assert.ok(ran.includes(folder.split("/").at(-1)), `and it ran in the folder: ${ran}`);
  const failed = await ask("Command", "echo to-stderr >&2; exit 3", "Done");
  assert.match(await failed.locator(".badge").textContent(), /3/, "how it ended is said");
  assert.match(await output(failed), /to-stderr/);

  const long = await ask("Command", "echo started; sleep 60", "Running");
  for (let i = 0; !(await output(long)).includes("started"); i++) { assert.ok(i < 100, "what a long command writes shows while it runs"); await page.waitForTimeout(100); }
  await long.getByRole("button", { name: "Stop" }).click();
  await job("echo started; sleep 60", "Stopped").waitFor({ timeout: ms });

  await ask("Write a file", "kept/here.md", "Done", { text: "# Kept\n" });
  assert.match(await output(await ask("Read a file", "kept/here.md", "Done", { shown: "read kept/here.md" })), /# Kept/);
  await ask("Read a file", "../outside.txt", "Failed");

  await program.stop();
  await host("Away").waitFor({ timeout: ms });
}
