// The agent programs that Molten knows by name, and which of them are on this machine. A program that is not in the
// list and speaks ACP (https://agentclientprotocol.com) is connected with its command, as the kind `acp`.
//
// Looking is cheap and starts nothing: a command on the PATH, and the file a program keeps its sign-in in. Whether a
// program really answers is found when its connection is tried.
import { accessSync, constants, existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { comesWithIts } from "./agents.mjs";

const read = (path) => { try { return readFileSync(path, "utf8"); } catch { return ""; } };

/** Whether each keeps a sign-in here: true, false, or null where that cannot be told without starting it. */
const SIGNED_IN = {
  // On a Mac it is in the keychain.
  "claude-code": ({ home, env, platform }) => existsSync(join(env.CLAUDE_CONFIG_DIR || join(home, ".claude"), ".credentials.json")) || (platform === "darwin" || env.ANTHROPIC_API_KEY ? null : false),
  codex: ({ home, env }) => {
    const at = env.CODEX_HOME || join(home, ".codex");
    return existsSync(join(at, "auth.json")) || (/^\s*cli_auth_credentials_store\s*=\s*"(?!file)/m.test(read(join(at, "config.toml"))) ? null : false);
  },
};

/** `command` is the program itself, and `args` what has it speak ACP where Molten has no profile of its own for it. */
const KNOWN = [
  { id: "claude-code", title: "Claude Code", command: "claude", kind: "claude-code", signIn: "claude" },
  { id: "codex", title: "Codex", command: "codex", kind: "codex", signIn: "codex login" },
  { id: "auggie", title: "Auggie", command: "auggie", args: ["--acp"] },
  { id: "cline", title: "Cline", command: "cline", args: ["--acp"] },
  { id: "cursor", title: "Cursor", command: "cursor-agent", args: ["acp"] },
  { id: "gemini", title: "Gemini CLI", command: "gemini", args: ["--acp"] },
  { id: "copilot", title: "GitHub Copilot", command: "copilot", args: ["--acp"] },
  { id: "goose", title: "Goose", command: "goose", args: ["acp"] },
  { id: "grok", title: "Grok Build", command: "grok", args: ["agent", "stdio"] },
  { id: "kilo", title: "Kilo", command: "kilo", args: ["acp"] },
  { id: "kimi", title: "Kimi", command: "kimi", args: ["acp"] },
  { id: "kiro", title: "Kiro", command: "kiro-cli", args: ["acp"] },
  { id: "opencode", title: "OpenCode", command: "opencode", args: ["acp"] },
  { id: "qwen", title: "Qwen Code", command: "qwen", args: ["--acp"] },
];

/** The file that a command is on a PATH, or null. */
export function onPath(command, path = process.env.PATH ?? "") {
  for (const dir of path.split(delimiter).filter(Boolean)) {
    const file = join(dir, command);
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return file;
    } catch { /* not in this one */ }
  }
  return null;
}

/**
 * The known programs as they are on this machine now: `[{ id, title, kind, command, installed, signedIn, signIn,
 * settings }]`. `settings` are those of a connection to it, and `signIn` is the command that signs it in, where known.
 */
export function hostPrograms({ env = process.env, home = homedir(), platform = process.platform, bundled = comesWithIts } = {}) {
  return KNOWN.map(({ id, title, command, args, kind = "acp", signIn = "" }) => {
    const installed = bundled(kind) || !!onPath(command, env.PATH ?? "");
    return { id, title, kind, command, installed, signedIn: installed ? SIGNED_IN[kind]?.({ home, env, platform }) ?? null : null, signIn, settings: args ? { command, args } : {} };
  });
}
