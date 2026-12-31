// Runs an adapter that Quicksilver's releases do not carry, and fetches it from npm the first time: `adapters.json`
// beside `release.json` names the packages, each with the hash it must have. In a checkout the adapters are in
// `node_modules` and this is not used.
//
//   fetched-adapter.mjs <package> <command of it>
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** The files in a tar archive, as `[path, bytes]`. Links and the like are left out: npm's packages have none. */
export function* tarred(bytes) {
  let long = null;
  for (let at = 0; at + 512 <= bytes.length && bytes[at] !== 0;) {
    const head = bytes.subarray(at, at + 512);
    const text = (from, length) => head.subarray(from, from + length).toString("utf8").split("\0")[0];
    const size = parseInt(text(124, 12), 8) || 0;
    const kind = text(156, 1);
    const body = bytes.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    // A path that is too long for the head comes before its file, as an entry of its own.
    if (kind === "x") long = /(?:^|\n)\d+ path=([^\n]*)/.exec(body.toString("utf8"))?.[1] ?? null;
    else if (kind === "L") long = body.toString("utf8").replace(/\0.*$/s, "");
    else if (kind === "0" || kind === "") {
      yield [long ?? [text(345, 155), text(0, 100)].filter(Boolean).join("/"), body];
      long = null;
    }
  }
}

/** The folder with a package and what it needs, fetched now if it is not there. */
export async function fetched(pkg, { at = root, ask = fetch } = {}) {
  const needs = JSON.parse(readFileSync(join(at, "adapters.json"), "utf8"))[pkg];
  if (!needs) throw new Error(`nothing says where ${pkg} is fetched from`);
  const modules = join(at, "fetched", createHash("sha256").update(JSON.stringify(needs)).digest("hex").slice(0, 16), "node_modules");
  const there = dirname(modules);
  if (existsSync(there)) return join(modules, pkg);
  const beside = `${there}.${process.pid}`;
  try {
    await Promise.all(needs.map(async ({ name, url, integrity }) => {
      const answer = await ask(url).catch((error) => { throw new Error(`${url} was not fetched: ${error.cause?.message ?? error.message}`); });
      if (!answer.ok) throw new Error(`${url} answered ${answer.status}`);
      const packed = Buffer.from(await answer.arrayBuffer());
      const [kind, hash] = integrity.split(/-(.*)/s);
      if (createHash(kind).update(packed).digest("base64") !== hash) throw new Error(`${url} is not the file that Quicksilver was made with`);
      const folder = join(beside, "node_modules", name);
      for (const [path, body] of tarred(gunzipSync(packed))) {
        const file = resolve(folder, path.split("/").slice(1).join("/"));
        if (!file.startsWith(folder + sep)) throw new Error(`${name} has a file outside its folder`);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, body);
      }
    }));
    try { renameSync(beside, there); } catch (error) { if (!existsSync(there)) throw error; } // another run was first
  } finally { rmSync(beside, { recursive: true, force: true }); }
  return join(modules, pkg);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [pkg, bin] = process.argv.slice(2);
  try {
    const folder = await fetched(pkg);
    const script = join(folder, JSON.parse(readFileSync(join(folder, "package.json"), "utf8")).bin[bin]);
    process.argv.splice(1, 3, script);
    await import(pathToFileURL(script).href);
  } catch (error) {
    console.error(`${pkg} is not here, and could not be fetched: ${error.message}`);
    process.exit(1);
  }
}
