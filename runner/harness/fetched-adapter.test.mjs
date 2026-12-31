// An adapter that a release fetches: what is taken, and what is not.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fetched } from "./fetched-adapter.mjs";

const long = `${"deep/".repeat(30)}file.js`;
let dir, packed;
before(() => {
  dir = mkdtempSync(join(tmpdir(), "quicksilver-adapter-"));
  mkdirSync(join(dir, "package", long, ".."), { recursive: true });
  writeFileSync(join(dir, "package/package.json"), "{}");
  writeFileSync(join(dir, "package", long), "deep");
  packed = execFileSync("tar", ["-czf", "-", "-C", dir, "package"]);
});
after(() => rmSync(dir, { recursive: true, force: true }));

const place = (name, integrity) => {
  const at = join(dir, name);
  mkdirSync(at);
  writeFileSync(join(at, "adapters.json"), JSON.stringify({ "@a/b": [{ name: "@a/b", url: "http://npm/b.tgz", integrity }] }));
  return at;
};
const answers = (count) => async () => { count.n++; return new Response(packed); };

test("a package is fetched once, with its files where they were, however long their paths", async () => {
  const at = place("good", `sha512-${createHash("sha512").update(packed).digest("base64")}`);
  const count = { n: 0 };
  const both = await Promise.all([fetched("@a/b", { at, ask: answers(count) }), fetched("@a/b", { at, ask: answers(count) })]);
  assert.equal(readFileSync(join(both[0], long), "utf8"), "deep");
  const before = count.n;
  await fetched("@a/b", { at, ask: answers(count) });
  assert.equal(count.n, before);
});

test("a package that is not the one that was meant is not kept", async () => {
  const at = place("bad", `sha512-${createHash("sha512").update("another").digest("base64")}`);
  await assert.rejects(fetched("@a/b", { at, ask: answers({ n: 0 }) }));
  assert.ok(!existsSync(join(at, "fetched")) || readdirSync(join(at, "fetched")).length === 0);
});
