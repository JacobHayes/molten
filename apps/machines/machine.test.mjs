// What the machine's program decides by itself, without a node: which paths are a workspace's, how much of an
// output is kept, and what it takes for a code. The rest of it is checked end to end in `e2e.mjs`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { endOf, pace, plain, readCode, serviceFile, within, writeCode } from "../../machine/molten-machine.mjs";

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
  assert.deepEqual(readCode("0123456789abcdef.a1b2c3d4e5f6"), { code: "0123456789abcdef", host: "a1b2c3d4e5f6" }, "a code to fetch the key with, and the machine it is for");
  assert.throws(() => readCode("hello"));
  assert.throws(() => readCode("0123456789abcdef"), "a code without its machine is none");
  assert.throws(() => readCode(`mm1.${Buffer.from("{}").toString("base64url")}`));
});

test("what a terminal would act on is left out of an output, and the words stay", () => {
  assert.equal(plain("\u001b[1;31mFAIL\u001b[0m 2 tests\r\n"), "FAIL 2 tests\n");
  assert.equal(plain("10%\r50%\r100%\ndone"), "100%\ndone", "a line drawn over itself keeps its last drawing");
  assert.equal(plain("\u001b]0;a window title\u0007a\tb"), "a\tb");
  assert.equal(plain("plain text, with [brackets] and 100%"), "plain text, with [brackets] and 100%");
});

test("how often the program speaks follows from how long the forge waits for it", () => {
  assert.deepEqual(pace(), { beat: 120_000, quiet: 90 }, "as it always was, where nothing else is said");
  const quick = pace(20);
  assert.ok(quick.beat * 2 < 20_000, "it says it is there twice before its time runs out");
  assert.equal(quick.quiet, 7, "and what it runs may be quiet for as long as the app takes for such a machine");
});

test("the service starts this program's `run` with the node it was set up with, on the systems it knows", () => {
  for (const platform of ["linux", "darwin"]) {
    const file = serviceFile({ platform, node: "/opt/node/bin/node", program: "/home/a b/molten-machine.mjs", name: "mm-test", kept: "/kept/here", path: "/usr/bin" });
    for (const part of ["/opt/node/bin/node", "/home/a b/molten-machine.mjs", "run", "/kept/here", "mm-test"]) assert.ok(`${file.path}\n${file.text}`.includes(part), `${platform}: ${part}`);
  }
  assert.equal(serviceFile({ platform: "win32" }), null, "and says where it knows no way");
});
