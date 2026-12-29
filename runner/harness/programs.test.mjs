// Which agent programs are found on a machine, with a machine made up of a few files.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, test } from "node:test";
import { hostPrograms } from "./programs.mjs";

const dir = mkdtempSync(join(tmpdir(), "molten-programs-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const [bin, other, home] = ["bin", "other", "home"].map((name) => { const at = join(dir, name); mkdirSync(at); return at; });
const PATH = [other, bin].join(delimiter);
const look = (more = {}) => Object.fromEntries(hostPrograms({ env: { PATH, ...more.env }, home, platform: more.platform ?? "linux", bundled: () => false }).map((one) => [one.id, one]));

test("a program is here when its command is on the PATH and can be run", () => {
  assert.ok(Object.values(look()).every((one) => !one.installed));
  writeFileSync(join(bin, "codex"), "#!/bin/sh\n", { mode: 0o755 });
  writeFileSync(join(bin, "opencode"), "#!/bin/sh\n", { mode: 0o644 });
  mkdirSync(join(bin, "goose"));
  assert.deepEqual(Object.values(look()).filter((one) => one.installed).map((one) => one.id), ["codex"]);
});

test("one that keeps its sign-in in a file is signed in when that is there, and one that may keep it elsewhere is left open", () => {
  for (const name of ["codex", "claude", "opencode"]) writeFileSync(join(bin, name), "#!/bin/sh\n", { mode: 0o755 });
  rmSync(join(home, ".codex"), { recursive: true, force: true });
  assert.equal(look().codex.signedIn, false);
  assert.equal(look()["claude-code"].signedIn, false);
  assert.equal(look({ platform: "darwin" })["claude-code"].signedIn, null, "on a Mac it is in the keychain");
  assert.equal(look().opencode.signedIn, null);
  mkdirSync(join(home, ".codex"));
  writeFileSync(join(home, ".codex", "config.toml"), 'cli_auth_credentials_store = "keyring"\n');
  assert.equal(look().codex.signedIn, null);
  writeFileSync(join(home, ".codex", "auth.json"), "{}");
  assert.equal(look().codex.signedIn, true);
  const elsewhere = join(dir, "claude-home");
  mkdirSync(elsewhere);
  writeFileSync(join(elsewhere, ".credentials.json"), "{}");
  assert.equal(look({ env: { CLAUDE_CONFIG_DIR: elsewhere } })["claude-code"].signedIn, true);
});
