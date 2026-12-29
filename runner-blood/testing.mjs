// Builds the Blood runner for the tests and scripts here, and runs turns with it.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

let built = null;
/** The program's path. It is built once for a process, in a folder that goes when the process does. */
export function program() {
  if (process.env.RUNNER_BLOOD) return process.env.RUNNER_BLOOD;
  if (!built) {
    const dir = mkdtempSync(join(tmpdir(), "runner-blood-"));
    process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
    const blood = (...words) => execFileSync("blood", words, { cwd: import.meta.dirname, stdio: ["ignore", "ignore", "inherit"] });
    // A machine that has built nothing with these packages yet has none of them.
    blood("pkg", "fetch");
    blood("build", "-o", join(dir, "runner"));
    built = join(dir, "runner");
  }
  return built;
}

/** Run one turn. Gives its events, and the last of them as `stop`. */
export async function ask(connection, turn, onEvent = () => {}) {
  const child = spawn(program(), ["ask", JSON.stringify(connection), JSON.stringify(turn)], { stdio: ["ignore", "pipe", "inherit"] });
  const events = [];
  for await (const line of createInterface({ input: child.stdout })) { events.push(JSON.parse(line)); onEvent(events.at(-1)); }
  return { events, stop: events.at(-1) };
}
