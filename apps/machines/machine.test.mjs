// What the machine's program decides by itself, without a node: which paths are a workspace's, how much of an
// output is kept, and what it takes for a code. The rest of it is checked end to end in `e2e.mjs`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { endOf, readCode, within, writeCode } from "../../machine/molten-machine.mjs";

const dir = mkdtempSync(join(tmpdir(), "molten-machine-test-"));
const folder = join(dir, "work");
mkdirSync(join(folder, "sub"), { recursive: true });
writeFileSync(join(dir, "secret"), "x");
symlinkSync(dir, join(folder, "up"));
symlinkSync(join(dir, "secret"), join(folder, "link"));
after(() => rmSync(dir, { recursive: true, force: true }));

test("a path of a workspace is inside its folder, whether the file is there yet or not", () => {
  assert.equal(within(folder, "sub/new/file.txt"), join(folder, "sub/new/file.txt"));
  assert.equal(within(folder, "."), folder);
  assert.equal(within(folder, join(folder, "sub")), join(folder, "sub"));
});

test("a path that leaves the folder is refused: by dots, by its root, by a link", () => {
  for (const path of ["../secret", "/etc/passwd", "sub/../../secret", "up/secret", "link", `${folder}-other/x`]) {
    assert.throws(() => within(folder, path), `${path} is outside`);
  }
});

test("the end of an output is kept whole characters, and says when something was left off", () => {
  assert.deepEqual(endOf("short"), { text: "short", cut: false });
  const kept = endOf(`${"a".repeat(50)}${"é".repeat(50)}`, 31);
  assert.equal(kept.cut, true);
  assert.equal(kept.text, "é".repeat(15));
  assert.ok(Buffer.byteLength(kept.text) <= 31);
});

test("a code is what the page made, and anything else is said to be none", () => {
  const made = { app: "machines_f1", host: "h1", key: "a.b.c" };
  assert.deepEqual(readCode(writeCode(made)), made);
  assert.throws(() => readCode("hello"));
  assert.throws(() => readCode(`mm1.${Buffer.from("{}").toString("base64url")}`));
});
