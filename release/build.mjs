// Builds the `quicksilver` binary: Node, `release/launch.cjs`, and an archive of everything Quicksilver is at run time.
//
//   node release/build.mjs [--out .quicksilver/bin/quicksilver]      one for this machine, with the kernel that is built here
//
// `mise run release` (release/release.mjs) calls `buildBinary` for each system that there are releases for.
//
// It is one of Node's single executables. Bun and Deno make them as well, and both run all of Quicksilver's parts;
// Node's is what the tests run on, and packed it is small enough for the gateway to hand out, which Bun's is not.
// Everything is unpacked to files on the first run, because the kernel's programs can only be started from there, and
// because every part finds its neighbours by where its own file is.
//
// What is put in is the Node that `NODE` names, from nodejs.org, and not the one that runs this: the builds of Node 26
// for Linux need a libatomic that a plain Debian, Ubuntu or Red Hat does not have.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { constants, zstdCompressSync } from "node:zlib";
import { kernelOf, quicksilverCommit, root } from "../cli/install.mjs";
import { buildShell } from "../scripts/shell.mjs";

/** What a run needs of the repository. What only tests, checks and builds need stays out. */
const PARTS = ["bin", "cli", "templates", "runner", "steward", "tender", "door", "machine", "system/quicksilver.blood", "system/webhooks/webhooks.blood", "system/address.mjs", "system/channel.mjs", "system/declared.mjs", "system/keys.mjs", "system/sealing.mjs", "system/server.mjs", "shell/js", "scripts/dev.mjs", "scripts/shell.mjs", "scripts/kernel.commit", "release/start.cjs", "release/install.sh", "deploy", "package.json", "LICENSE"];
const LEFT_OUT = /\.test\.mjs$|(^|\/)(e2e|dev|dev-harness|fake-agent|scripted-harness|testing)\.mjs$|\.png$/;
const KEPT = "scripts/dev.mjs";

/**
 * Packages that are fetched from npm when somebody first uses them, and are in no release: Claude Code's own SDK may
 * not be passed on by others. `runner/harness/fetched-adapter.mjs` gets exactly these files.
 */
const FETCHED = { "@agentclientprotocol/claude-agent-acp": ["@agentclientprotocol/claude-agent-acp", "@agentclientprotocol/sdk", "@anthropic-ai/claude-agent-sdk", "diff", "zod"] };

const files = (dir) => readdirSync(dir, { recursive: true }).map((name) => join(dir, name)).filter((path) => statSync(path).isFile());

const HERE = `${process.platform}-${process.arch}`;
export const NODE = "v24.24.0";
const FUSE = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2"; // Node's own, the same for every version

/** The folder where what a build fetches and what it makes on the way is kept for the next one. */
export const kept = join(root, ".quicksilver/release");

/** Make something in a folder beside its place, and put it there once it is whole. What is there already is kept. */
export async function once(to, make) {
  if (existsSync(to)) return to;
  const beside = `${to}.${process.pid}`;
  mkdirSync(beside, { recursive: true });
  try {
    await make(beside);
    try { renameSync(beside, to); } catch (error) { if (!existsSync(to)) throw error; }
  } finally { rmSync(beside, { recursive: true, force: true }); }
  return to;
}

/** A file from the web that has to be exactly the one we mean, kept for the next time. */
export async function got(url, hash, to) {
  const right = (bytes) => createHash("sha256").update(bytes).digest("hex") === hash;
  if (existsSync(to) && right(readFileSync(to))) return to;
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`${url} answered ${answer.status}`);
  const bytes = Buffer.from(await answer.arrayBuffer());
  if (!right(bytes)) throw new Error(`${url} is not the file it should be`);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, bytes);
  return to;
}

/** The Node that goes into the binary for a system, with its licence beside its folder. */
export const nodeFor = async (platform) => join(await once(join(kept, "node", `${NODE}-${platform}`), async (dir) => {
  const [base, name] = [`https://nodejs.org/dist/${NODE}`, `node-${NODE}-${platform}`];
  const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text();
  const hash = sums.split("\n").find((line) => line.endsWith(` ${name}.tar.gz`))?.split(" ")[0];
  if (!hash) throw new Error(`there is no Node ${NODE} for ${platform}`);
  const packed = await got(`${base}/${name}.tar.gz`, hash, join(kept, "fetched", `${name}.tar.gz`));
  execFileSync("tar", ["-xzf", packed, "-C", dir, "--strip-components=1", `${name}/bin/node`, `${name}/LICENSE`]);
}), "bin/node");

/** The version of what is built when nobody says one: the tag this commit has, or one that sorts before every release. */
export function versionHere() {
  const git = (...args) => { try { return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };
  const tag = git("tag", "--points-at", "HEAD").split("\n").find((one) => /^v\d+\.\d+\.\d+/.test(one));
  return tag ? tag.slice(1) : `0.0.0-${git("rev-parse", "--short=10", "HEAD") || "unknown"}`;
}

/** Put everything a run needs into a folder, laid out as the repository is, with the built shell and the kernel. */
async function lay(to, { release, kernel, webhooks, nodeLicense }) {
  const put = (path, from = join(root, path)) => cpSync(from, join(to, path), { dereference: true });
  for (const part of PARTS) {
    const from = join(root, part);
    for (const path of statSync(from).isDirectory() ? files(from) : [from]) {
      const name = relative(root, path);
      if (name === KEPT || !LEFT_OUT.test(name)) put(name);
    }
  }
  await buildShell(join(to, "built-shell"));
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")).packages;
  const fetched = Object.fromEntries(Object.entries(FETCHED).map(([name, needs]) => [name, needs.map((one) => {
    const { resolved, integrity } = lock[`node_modules/${one}`];
    return { name: one, url: resolved, integrity };
  })]));
  writeFileSync(join(to, "adapters.json"), JSON.stringify(fetched, null, 2));
  // Codex's adapter is one file and free to pass on. It starts the `codex` that is on the machine.
  const codex = "node_modules/@agentclientprotocol/codex-acp";
  for (const name of ["package.json", "LICENSE", "dist/index.js"]) put(`${codex}/${name}`);
  // What gets the words out of a PDF. Its files ask for no other package.
  for (const path of files(join(root, "node_modules/unpdf"))) if (!/\.d\.mts$|README\.md$/.test(path)) put(relative(root, path));
  // What seals and opens keys (`system/sealing.mjs`). Each has its licence with it.
  for (const name of ["ciphers", "curves", "hashes", "post-quantum"]) for (const path of files(join(root, "node_modules/@noble", name))) if (/\.js$|package\.json$|LICENSE$/.test(path)) put(relative(root, path));
  mkdirSync(join(to, "licenses"));
  cpSync(join(root, "node_modules/mermaid/LICENSE"), join(to, "licenses/mermaid.txt"));
  cpSync(nodeLicense, join(to, "licenses/node.txt"));
  // The kernel has it linked in.
  cpSync(join(root, "release/licenses/mlkem-native.txt"), join(to, "licenses/mlkem-native.txt"));
  if (kernel) {
    mkdirSync(join(to, ".quicksilver/kernel", release.kernel, "bin"), { recursive: true });
    for (const path of files(kernel)) cpSync(path, join(to, ".quicksilver/kernel", release.kernel, "bin", basename(path)));
    writeFileSync(join(to, ".quicksilver/kernel/current"), `${release.kernel}\n`);
    cpSync(realpathSync(webhooks), join(to, ".quicksilver/webhooks"), { recursive: true });
  }
  writeFileSync(join(to, "release.json"), `${JSON.stringify(release, null, 2)}\n`);
}

/** One buffer with every file of a folder: how long the list is, the list as `[path, size, mode]`, and the files. */
function archive(from) {
  const all = files(from).sort();
  const list = [];
  const bytes = all.map((path) => { const body = readFileSync(path); list.push([relative(from, path), body.length, statSync(path).mode & 0o100 ? 0o755 : 0o644]); return body; });
  const said = Buffer.from(JSON.stringify(list));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(said.length);
  return Buffer.concat([length, said, ...bytes]);
}

/**
 * Build one binary into `out`. `kernel` is the folder with that system's
 * kernel programs, `webhooks` the one with what was built of `system/webhooks`, and `platform` is `<os>-<arch>` as Node says them. Answers with what `quicksilver version` will say.
 */
export async function buildBinary({ out, version = versionHere(), platform = HERE, kernel = kernelOf().bin, webhooks = join(root, ".quicksilver/webhooks"), strip = "strip", level = 19 }) {
  if (kernel && !existsSync(kernel)) throw new Error("no kernel is built: run `node bin/quicksilver setup`");
  const work = mkdtempSync(join(tmpdir(), "quicksilver-build-"));
  try {
    const release = { version, quicksilver: quicksilverCommit(), kernel: kernelOf().pinned, node: NODE.slice(1), platform, server: Boolean(kernel) };
    const node = await nodeFor(platform);
    await lay(join(work, "files"), { release, kernel, webhooks, nodeLicense: join(dirname(node), "../LICENSE") });
    const bytes = archive(join(work, "files"));
    writeFileSync(join(work, "archive"), zstdCompressSync(bytes, { params: { [constants.ZSTD_c_compressionLevel]: level } }));
    writeFileSync(join(work, "name"), `${version}-${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}`);
    // Without its symbols Node is a fifth smaller, which is what keeps the packed binary within what the gateway sends.
    cpSync(node, join(work, "node"));
    if (strip) execFileSync(strip, [join(work, "node")], { stdio: ["ignore", "ignore", "pipe"] });
    // Named from the folder they are in: the path of the first file is kept in the binary.
    cpSync(join(root, "release/launch.cjs"), join(work, "launch.cjs"));
    writeFileSync(join(work, "sea.json"), JSON.stringify({
      main: "launch.cjs", output: "blob", disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false, assets: { archive: "archive", name: "name" },
    }));
    // The same version has to write the blob that will read it. Which system it runs on makes no difference.
    execFileSync(await nodeFor(HERE), ["--experimental-sea-config", "sea.json"], { cwd: work, stdio: ["ignore", "ignore", "pipe"] });
    // As a program of its own, for what it warns of on the way means nothing and it says it all the same.
    const put = join(dirname(createRequire(import.meta.url).resolve("postject/package.json")), "dist/cli.js");
    execFileSync(process.execPath, [put, "node", "NODE_SEA_BLOB", "blob", "--sentinel-fuse", FUSE, ...(platform.startsWith("darwin") ? ["--macho-segment-name", "NODE_SEA"] : [])], { cwd: work, stdio: ["ignore", "ignore", "pipe"] });
    // macOS runs no program that is not signed.
    if (process.platform === "darwin") execFileSync("codesign", ["--force", "--sign", "-", join(work, "node")], { stdio: ["ignore", "ignore", "pipe"] });
    mkdirSync(dirname(resolve(out)), { recursive: true });
    cpSync(join(work, "node"), `${out}.new`);
    chmodSync(`${out}.new`, 0o755);
    renameSync(`${out}.new`, out);
    return release;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf("--out");
  const out = at > 0 ? process.argv[at + 1] : join(root, ".quicksilver/bin/quicksilver");
  const made = await buildBinary({ out, level: 6 });
  console.log(`${out}: quicksilver ${made.version} for ${made.platform}, ${Math.round(statSync(out).size / 1e6)} MB`);
}
