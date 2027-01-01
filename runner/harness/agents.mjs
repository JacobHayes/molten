// The agents this harness wraps over ACP, and how each is held to Quicksilver's tools alone.
//
// A wrapped agent runs on a machine (`remote.mjs`), as the user of the machine's program, and uses that user's own login of the agent, or the login in
// `home` when a connection names one. Its own shell, file and web tools are switched off here.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MCP_NAME } from "./acp.mjs";

const require = createRequire(import.meta.url);

const installed = (name) => { try { return require.resolve(name); } catch { return null; } };

/** What Node is given to start an adapter: its script where it is installed, or else the one that fetches it. */
function adapter(pkg, bin) {
  const manifest = installed(`${pkg}/package.json`);
  return manifest ? [join(dirname(manifest), require(manifest).bin[bin])] : [join(dirname(fileURLToPath(import.meta.url)), "fetched-adapter.mjs"), pkg, bin];
}

/** What each wrapped agent is a part of in a checkout, whose packages bring it along. */
const COMES_WITH = { "claude-code": "@anthropic-ai/claude-agent-sdk", codex: "@openai/codex/package.json" };
/** Whether the agent of a kind came with Quicksilver's own packages, so that it need not be on the machine besides. */
export const comesWithIts = (kind) => !!COMES_WITH[kind] && !!installed(COMES_WITH[kind]);

/** The agent itself: in a checkout the one that came with its adapter, and in a release, which has none, the one on the PATH. */
function agentOf(command, comesWith) {
  if (installed(comesWith)) return undefined;
  const found = (process.env.PATH ?? "").split(delimiter).map((dir) => join(dir || ".", command)).find((file) => existsSync(file));
  if (!found) throw new Error(`\`${command}\` is not on the PATH of the machine's program. Install it there and sign in`);
  return found;
}

function claudeCode({ home, executable }) {
  executable ??= agentOf("claude", COMES_WITH["claude-code"]);
  return {
    command: process.execPath,
    args: adapter("@agentclientprotocol/claude-agent-acp", "claude-agent-acp"),
    env: { ...(home ? { CLAUDE_CONFIG_DIR: home } : {}), ...(executable ? { CLAUDE_CODE_EXECUTABLE: executable } : {}) },
    signIn: home ? `run \`CLAUDE_CONFIG_DIR=${home} claude\` as that machine's user and sign in (\`/login\`)` : "run `claude` as that machine's user and sign in (`/login`)",
    signedIn: (status) => status.state !== "unauthenticated",
    sessionParams: ({ caps }) => ({
      // Ask before any tool that is not allowed below, whatever the user's own settings say.
      ...(caps.sessionCapabilities?.options ? { configOptions: [{ configId: "mode", value: "default" }] } : {}),
      _meta: {
        claudeCode: {
          options: {
            tools: [], // None of Claude Code's own tools.
            settingSources: [], // No user, project or local settings, so no CLAUDE.md, hooks, skills or plugins.
            strictMcpConfig: true, // No MCP servers but the one handed over.
            persistSession: false,
            allowedTools: [`mcp__${MCP_NAME}`],
            env: { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" },
          },
        },
      },
    }),
    // Quicksilver's tools are allowed above and are not asked about. Anything that is asked about is not one of them.
    allowTool: (call) => String(call._meta?.claudeCode?.toolName ?? "").startsWith(`mcp__${MCP_NAME}__`),
  };
}

/** The MCP servers that the Codex config in `home` sets up, by the headings of its tables. */
function codexServers(home) {
  let text = "";
  try { text = readFileSync(join(home, "config.toml"), "utf8"); } catch { return []; }
  return [...new Set([...text.matchAll(/^\s*\[mcp_servers\.(?:"([^"]+)"|([A-Za-z0-9_-]+))/gm)].map((m) => m[1] ?? m[2]))];
}

function codex({ home, executable }) {
  executable ??= agentOf("codex", COMES_WITH.codex);
  const codexHome = home ?? process.env.CODEX_HOME ?? join(homedir(), ".codex");
  return {
    command: process.execPath,
    args: adapter("@agentclientprotocol/codex-acp", "codex-acp"),
    signIn: home ? `run \`CODEX_HOME=${home} codex login\` as that machine's user` : "run `codex login` as that machine's user",
    prepare: ({ system }) => {
      // Codex takes its base instructions from a file, which replaces its own.
      const dir = mkdtempSync(join(tmpdir(), "quicksilver-codex-"));
      const config = {
        sandbox_mode: "read-only",
        approval_policy: "on-request",
        web_search: "disabled",
        project_doc_max_bytes: 0,
        history: { persistence: "none" },
        include_environment_context: false,
        include_apps_instructions: false,
        skills: { bundled: { enabled: false }, include_instructions: false },
        tools: { update_plan: { enabled: false }, experimental_request_user_input: { enabled: false } },
        features: {
          shell_tool: false, unified_exec: false, view_image: false, image_generation: false, apps: false, plugins: false,
          multi_agent: false, multi_agent_v2: { enabled: false, disable_native_tools: true }, goals: false, sleep_tool: false, tool_suggest: false, hooks: false, memories: false,
        },
        // The user's own MCP servers are not for this agent.
        mcp_servers: Object.fromEntries(codexServers(codexHome).filter((name) => name !== MCP_NAME).map((name) => [name, { enabled: false }])),
      };
      if (system) {
        writeFileSync(join(dir, "instructions.md"), system);
        config.model_instructions_file = join(dir, "instructions.md");
      }
      return {
        systemDone: true,
        env: {
          ...(home ? { CODEX_HOME: home } : {}),
          ...(executable ? { CODEX_PATH: executable } : {}),
          CODEX_CONFIG: JSON.stringify(config),
          INITIAL_AGENT_MODE: "read-only",
          NO_BROWSER: "1",
        },
        cleanup: () => rmSync(dir, { recursive: true, force: true }),
      };
    },
    // No transcript of the session is kept.
    sessionParams: () => ({ _meta: { codex: { ephemeral: true } } }),
    allowTool: (call) => call.rawInput?.server === MCP_NAME && typeof call.rawInput?.tool === "string",
  };
}

/** Any command that speaks ACP. What tools of its own it has is up to that command, and so is how it signs in. */
function anyAcp({ command, args = [], mcp }) {
  if (!command) throw new Error("an acp connection needs a command");
  // Agents name an MCP tool as `mcp__<server>__<tool>`, `<server>: <tool>` or `<server>/<tool>`.
  const named = new RegExp(`^(mcp__${MCP_NAME}__|${MCP_NAME}(: |[./]))`);
  return { command, args, mcp, opensFiles: true, signIn: "sign in to the agent on that machine", allowTool: (call) => named.test(String(call.title ?? "")) };
}

const made = (kind, profile) => (connection) => ({ kind, takes: connection.takes, ...profile(connection) });
export const profiles = { "claude-code": made("claude-code", claudeCode), codex: made("codex", codex), acp: made("acp", anyAcp) };
