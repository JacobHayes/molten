// What the `quicksilver` binary starts with: Node with this file and an archive inside it (`release/build.mjs` puts
// them there). The archive holds Quicksilver's own files, its built pages and, for a system that can run a server, the
// kernel.
//
// The first run of a version unpacks it into a folder named after what is in it, and every later run finds it there:
// $QUICKSILVER_CACHE, or `quicksilver` in the user's cache folder. It may be deleted while Quicksilver is stopped, and
// comes back.
//
// `quicksilver <command>` is `cli/main.mjs` in there. `quicksilver /path/to/file.mjs …` runs that file as `node` would,
// which is how the parts of Quicksilver start each other by `process.execPath` whether that is Node or this.
"use strict";
const { mkdirSync, existsSync, writeFileSync, renameSync, rmSync, readdirSync, statSync, utimesSync } = require("node:fs");
const { homedir } = require("node:os");
const { dirname, extname, isAbsolute, join, resolve } = require("node:path");
const { createRequire } = require("node:module");
const sea = require("node:sea");
const { zstdDecompressSync } = require("node:zlib");

const DONE = ".whole";
const MONTH = 30 * 86_400_000;

function cacheFolder() {
  if (process.env.QUICKSILVER_CACHE) return resolve(process.env.QUICKSILVER_CACHE);
  if (process.env.XDG_CACHE_HOME) return join(process.env.XDG_CACHE_HOME, "quicksilver");
  return process.platform === "darwin" ? join(homedir(), "Library/Caches/quicksilver") : join(homedir(), ".cache/quicksilver");
}

/** Where this version's files are, unpacked now if they are not there. */
function unpacked() {
  const name = sea.getAsset("name", "utf8");
  const cache = cacheFolder();
  const root = join(cache, name);
  const now = new Date();
  if (existsSync(join(root, DONE))) {
    try { utimesSync(join(root, DONE), now, now); } catch { /* somebody else's, and good as it is */ }
    return root;
  }
  // Written beside its place and moved there whole, so that two that start at once do not see half of it.
  const beside = `${root}.${process.pid}`;
  const archive = zstdDecompressSync(Buffer.from(sea.getRawAsset("archive")));
  const start = 4 + archive.readUInt32LE(0);
  let at = start;
  for (const [path, size, mode] of JSON.parse(archive.subarray(4, start).toString("utf8"))) {
    mkdirSync(dirname(join(beside, path)), { recursive: true });
    writeFileSync(join(beside, path), archive.subarray(at, at + size), { mode });
    at += size;
  }
  writeFileSync(join(beside, DONE), "");
  for (let tried = 0; ; tried++) {
    try { renameSync(beside, root); break; } catch (error) {
      // Another start was first, or something took files out of the folder that is there.
      if (existsSync(join(root, DONE))) { rmSync(beside, { recursive: true, force: true }); break; }
      if (tried > 0) { rmSync(beside, { recursive: true, force: true }); throw error; }
      rmSync(root, { recursive: true, force: true });
    }
  }
  // Versions that nobody has started for a month are let go, and what a start that was ended left half unpacked.
  for (const other of readdirSync(cache)) {
    if (other === name || !/^v?\d/.test(other)) continue;
    const age = now - (statSync(join(cache, other, DONE), { throwIfNoEntry: false }) ?? statSync(join(cache, other), { throwIfNoEntry: false }) ?? { mtimeMs: Infinity }).mtimeMs;
    if (age > MONTH) rmSync(join(cache, other), { recursive: true, force: true });
  }
  return root;
}

const args = process.argv.slice(2);
const script = args[0] && isAbsolute(args[0]) && [".mjs", ".cjs", ".js"].includes(extname(args[0])) && existsSync(args[0]);
let root;
try { root = unpacked(); } catch (error) {
  console.error(`quicksilver: its files could not be unpacked into ${cacheFolder()} (${error.message}). QUICKSILVER_CACHE names another folder.`);
  process.exit(1);
}
process.argv = script ? [process.execPath, ...args] : [process.execPath, join(root, "bin/quicksilver"), ...args];
createRequire(join(root, "release/start.cjs"))("./start.cjs")(process.argv[1]);
