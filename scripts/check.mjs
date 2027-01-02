// Runs the checks: the tests of each part (`*.test.mjs`) and the end-to-end scripts, three files at a time at most, each on
// ports of its own and each held to its time. `scripts/checks.json` has the times, and what each script covers.
//
//   node scripts/check.mjs gate                 all of them, once for the same code: a pass is noted for every checkout,
//                                               and the next run of the same files says so and ends
//   node scripts/check.mjs test | e2e           one kind
//   node scripts/check.mjs e2e/search.mjs …     these files. One alone says what it does as it goes
//   node scripts/check.mjs templates/files/e2e.mjs --only "zip"
//                                               the cases with these words in their name, and what those stand on
//   node scripts/check.mjs --affected [main@origin]
//                                               those that cover what changed since then, in this working copy too.
//                                               With --list it only says which
//   node scripts/check.mjs budgets <commit>     whether a time went up since then without a reason
//
// A file that takes longer than its `seconds` is stopped and has failed, and so has a run longer than `run`, with half
// as much again on GitHub. Times go down: whoever raises one says why under `raised`, in the same change.
import { execFileSync, spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join, matchesGlob, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { globSync } from "node:fs";
import { SHARED, json } from "../cli/install.mjs";

const root = resolve(fileURLToPath(import.meta.url), "../..");
const AT_ONCE = 3; // the machines this runs on have other work
const SLACK = process.env.GITHUB_ACTIONS ? 1.5 : 1; // its machines are slower, and one is a third slower than the next

/** The names of what went up from one set of times to the next with no new reason beside it. */
export function raisedWithoutReason(was, is) {
  const times = (all) => ({ run: all.run, ...Object.fromEntries(Object.entries(all.files).map(([file, { seconds }]) => [file, seconds])) });
  const [before, now] = [times(was), times(is)];
  return Object.keys(now).filter((name) => name in before && now[name] > before[name] && (!is.raised?.[name] || is.raised[name] === was.raised?.[name]));
}

/** The files that cover any of these paths. What nothing covers and may matter is the first end-to-end script's. */
export function covering(paths, files) {
  const found = new Set();
  for (const path of paths) {
    if (/^(docs|client|\.github|deploy)\/|\.md$|^LICENSE$|^mise/.test(path) && !Object.values(files).some(({ covers }) => covers.some((glob) => glob !== "**" && matchesGlob(path, glob)))) continue;
    const mine = Object.entries(files).filter(([file, { covers }]) => file === path || covers.some((glob) => matchesGlob(path, glob))).map(([file]) => file);
    for (const file of mine.length ? mine : ["e2e/e2e.mjs"]) found.add(file);
  }
  return Object.keys(files).filter((file) => found.has(file));
}

const isTest = (file) => file.endsWith(".test.mjs");
const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });

/** What changed since a commit, committed or not. jj knows new files that git was not told of. */
function changed(since) {
  try { return execFileSync("jj", ["-R", root, "diff", "--from", `fork_point(@ | ${since})`, "--name-only"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean); } catch { /* a plain clone */ }
  const at = since.replace(/^(.*)@(.*)$/, "$2/$1");
  return [...new Set([...git("diff", "--name-only", git("merge-base", "HEAD", at).trim()).split("\n"), ...git("ls-files", "--others", "--exclude-standard").split("\n")])].filter(Boolean);
}

/** The files as they are now: the git tree they make, and the commit that has them. Null in a plain clone with changes. */
function codeNow() {
  const jj = (...args) => execFileSync("jj", ["-R", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    const commit = jj("log", "--no-graph", "-r", "@", "-T", "commit_id"); // jj commits the working copy first
    return { commit, tree: execFileSync("git", ["--git-dir", jj("git", "root"), "rev-parse", `${commit}^{tree}`], { encoding: "utf8" }).trim() };
  } catch { /* a plain clone */ }
  return git("status", "--porcelain") ? null : { commit: git("rev-parse", "HEAD").trim(), tree: git("rev-parse", "HEAD^{tree}").trim() };
}

/** Run everything, unless it passed on these very files before, in whichever checkout. */
async function gate() {
  const code = codeNow();
  const stamp = code && join(SHARED, "gate", `${code.tree}.json`);
  const before = stamp && json(stamp);
  if (before?.result === "passed") { console.log(`already passed, on ${before.commit} at ${before.at}`); return 0; }
  const failed = await main([]);
  // Files that changed while it ran were not all checked.
  if (!stamp || codeNow()?.tree !== code.tree) { console.log("not noted: the files changed, or are not committed"); return failed; }
  mkdirSync(join(SHARED, "gate"), { recursive: true });
  writeFileSync(stamp, JSON.stringify({ ...code, result: failed ? "failed" : "passed", at: new Date().toISOString() }));
  return failed;
}

// Ports. Several checkouts run checks on one machine, so a file takes five ports in a row that nobody has, and says so
// in a file that is there for as long as it runs.
const FIRST = 18050, LAST = 18095;
const claims = join(tmpdir(), `quicksilver-ports-${userInfo().uid}`);
const free = (port) => new Promise((done) => { const probe = createServer().once("error", () => done(false)); probe.listen(port, "127.0.0.1", () => probe.close(() => done(true))); });
const gone = (pid) => { try { process.kill(pid, 0); return false; } catch (error) { return error.code !== "EPERM"; } };
async function takePorts() {
  mkdirSync(claims, { recursive: true });
  for (const end = Date.now() + 60_000; Date.now() < end; await new Promise((r) => setTimeout(r, 500))) {
    for (let port = FIRST; port <= LAST; port += 5) {
      const claim = join(claims, String(port));
      try { if (gone(Number(readFileSync(claim, "utf8")) || process.pid)) rmSync(claim, { force: true }); } catch { /* nobody has it */ }
      let handle;
      try { handle = openSync(claim, "wx"); } catch { continue; }
      writeSync(handle, String(process.pid));
      closeSync(handle);
      const release = () => rmSync(claim, { force: true });
      if ((await Promise.all([0, 1, 2, 3, 4].map((n) => free(port + n)))).every(Boolean)) return { port, release };
      release();
    }
  }
  throw new Error(`no five ports in a row are free between ${FIRST} and ${LAST + 4}`);
}

const running = new Set();
const end = (child) => { try { process.kill(-child.pid, "SIGKILL"); } catch { /* it ended */ } };

/** Run one file, and answer with how it went. */
async function runOne(file, seconds, { only, loud }) {
  const { port, release } = await takePorts();
  const env = { ...process.env, QUICKSILVER_TEST_PORT: port, QUICKSILVER_E2E_PORT: port, QUICKSILVER_TEST_SERVICE_PORT: port + 4, QUICKSILVER_E2E_SERVICE_PORT: port + 4, ...(only ? { QUICKSILVER_ONLY: only } : {}) };
  const args = isTest(file) ? ["--test", ...(only ? [`--test-name-pattern=${only.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`] : []), file] : [file];
  const began = Date.now();
  // A group of its own, so that what it started ends with it.
  const child = spawn(process.execPath, args, { cwd: root, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  running.add(child);
  let said = "";
  for (const from of [child.stdout, child.stderr]) from.on("data", (chunk) => { said += chunk; if (loud) process.stdout.write(chunk); });
  let late = false;
  const timer = setTimeout(() => { late = true; child.kill("SIGTERM"); setTimeout(() => end(child), 5000).unref(); }, seconds * 1000);
  const code = await new Promise((done) => child.once("close", done));
  clearTimeout(timer);
  running.delete(child);
  end(child);
  release();
  return { file, ok: code === 0 && !late, late, said, took: (Date.now() - began) / 1000 };
}

async function main(args) {
  const all = JSON.parse(readFileSync(join(root, "scripts/checks.json"), "utf8"));
  const { files } = all;
  if (args[0] === "gate") return gate();
  const time = (seconds) => Math.round(seconds * SLACK);
  if (args[0] === "budgets") {
    let was;
    try { was = JSON.parse(git("show", `${args[1]}:scripts/checks.json`)); } catch { console.log(`${args[1]} has no times to compare with`); return 0; }
    const raised = raisedWithoutReason(was, all);
    for (const name of raised) console.error(`the time of ${name} went up. Make it quicker, or say why under "raised" in scripts/checks.json`);
    return raised.length ? 1 : 0;
  }
  const take = (flag, needs) => { const at = args.indexOf(flag); if (at < 0) return null; const [, value] = args.splice(at, needs ? 2 : 1); return needs ? value : true; };
  const only = take("--only", true);
  const list = take("--list");
  const untimed = globSync("{*,*/*,*/*/*}/*.test.mjs", { cwd: root, exclude: (name) => name === "node_modules" }).filter((file) => !(file in files) && !file.startsWith("runner-blood/"));
  if (untimed.length) { console.error(`${untimed.join(", ")}: give each a time in scripts/checks.json`); return 1; }

  let chosen = Object.keys(files);
  if (args[0] === "--affected") chosen = covering(changed(args[1] ?? "main@origin"), files);
  else if (args[0] === "test") chosen = chosen.filter(isTest);
  else if (args[0] === "e2e") chosen = chosen.filter((file) => !isTest(file));
  else if (args.length) {
    chosen = args;
    for (const file of chosen) if (!(file in files)) { console.error(`${file} is not in scripts/checks.json`); return 1; }
  }
  if (list || !chosen.length) { console.log(chosen.join("\n") || "nothing to run"); return 0; }

  const began = Date.now();
  // The longest first, so that none of them is left to run alone at the end.
  const queue = chosen.toSorted((a, b) => files[b].seconds - files[a].seconds);
  const failed = [];
  let over = false;
  const deadline = setTimeout(() => { over = true; queue.length = 0; for (const child of running) end(child); }, time(all.run) * 1000);
  const loud = chosen.length === 1;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let file; (file = queue.shift());) {
      const one = await runOne(file, time(files[file].seconds), { only, loud });
      if (!one.ok) failed.push(one);
      console.log(`${one.ok ? "ok    " : "FAILED"} ${one.took.toFixed(1).padStart(6)} s of ${String(time(files[file].seconds)).padStart(3)}  ${file}${one.late ? "  took too long" : ""}`);
    }
  }));
  clearTimeout(deadline);
  if (!loud) for (const one of failed) console.log(`\n---- ${one.file}\n${one.said}`);
  if (over) console.log(`the run took longer than its ${time(all.run)} s`);
  console.log(`${chosen.length - failed.length} of ${chosen.length} in ${((Date.now() - began) / 1000).toFixed(0)} s${failed.length ? `. Failed: ${failed.map((one) => one.file).join(", ")}` : ""}`);
  return failed.length || over ? 1 : 0;
}

for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { for (const child of running) end(child); process.exit(1); });
if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
