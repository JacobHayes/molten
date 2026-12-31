// What a Quicksilver hands to a machine that joins it: `install.sh`, which fetches the binary and runs what it is told
// to with it, and under `bin/` the packed binaries themselves. All of it is in the folder that the gateway serves at
// `/apps/quicksilver/ui/`, so a machine gets the version its server is.
//
// A released binary offers itself. What is for another system comes from $QUICKSILVER_BINARIES if that is set, and else
// `install.sh` gets it from the release on GitHub that has the server's version. A checkout has no binary to offer:
// there `install.sh` runs the machine's program with the Node that is on the machine.
import { chmodSync, copyFileSync, createReadStream, createWriteStream, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { marksOf, PROTOCOL } from "../machine/quicksilver-machine.mjs";
import { release, root } from "./install.mjs";

export const packedName = (platform) => `quicksilver-${platform}.gz`;
export const REPOSITORY = "https://github.com/JacobHayes/quicksilver";

/** `install.sh` for one version, which asks `server` first where one is given. */
export const installer = ({ version = "", server = "" } = {}) =>
  readFileSync(join(root, "release/install.sh"), "utf8").replace("@VERSION@", version).replace("@SERVER@", server).replaceAll("@REPOSITORY@", REPOSITORY);

/** Pack this very binary, once for each version, and answer with where. Takes a few seconds, on another thread. */
async function packed() {
  const file = join(root, "packed", packedName(release.platform));
  if (existsSync(file)) return file;
  mkdirSync(join(root, "packed"), { recursive: true });
  // What runs, also when a newer one has been put in its place since.
  const itself = process.platform === "linux" ? "/proc/self/exe" : process.execPath;
  await pipeline(createReadStream(itself), createGzip({ level: 6 }), createWriteStream(`${file}.${process.pid}`));
  renameSync(`${file}.${process.pid}`, file);
  return file;
}

/** Put it all into the folder of the shell. The promise is of this system's own binary, which takes a moment to pack. */
export function offerBinaries(shell) {
  mkdirSync(join(shell, "bin"), { recursive: true });
  writeFileSync(join(shell, "install.sh"), installer({ version: release?.version, server: process.env.QUICKSILVER_URL }));
  // What a machine is told before it joins: which way of talking this server's Machines app has, and how it finds out that
  // the server runs on it.
  const salt = randomBytes(16).toString("hex");
  writeFileSync(join(shell, "machine.json"), `${JSON.stringify({ protocol: PROTOCOL, quicksilver: release?.version ?? null, runs_on: { salt, marks: marksOf(salt) } })}\n`);
  const offer = (from, name) => {
    const to = join(shell, "bin", name);
    if (existsSync(to)) return;
    try { linkSync(from, to); } catch { copyFileSync(from, `${to}.new`); chmodSync(`${to}.new`, 0o644); renameSync(`${to}.new`, to); }
  };
  const others = process.env.QUICKSILVER_BINARIES;
  if (others) for (const name of readdirSync(others).filter((one) => /^quicksilver-[a-z0-9]+-[a-z0-9]+\.gz$/.test(one))) offer(join(others, name), name);
  if (!release) return Promise.resolve();
  return packed().then((file) => offer(file, packedName(release.platform))).catch((error) => console.error(`quicksilver: this binary was not packed for machines (${error.message}). They get it from ${REPOSITORY}/releases`));
}
