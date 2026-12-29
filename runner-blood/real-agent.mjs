// One turn with the real Claude Code or Codex of this machine through the Blood runner, with one tool to call:
//   node runner-blood/real-agent.mjs claude-code|codex [question]
// It uses the login of whoever runs it, and what it asks counts against that account.
import { profiles } from "../runner/harness/agents.mjs";
import { fakeMcp } from "../runner/harness/testing.mjs";
import { ask } from "./testing.mjs";

const [kind, prompt = "Use leave_note to keep the note 'tea at four', then tell me the receipt it gave, in one short sentence."] = process.argv.slice(2);
const system = "You are the helper of a household app. Use only the tools you are given.";

/** What `runner-blood` takes as a connection, from the profile that the JavaScript runner uses for this agent. */
export function connectionOf(kind, turn = {}, options = {}) {
  const profile = profiles[kind](options);
  const { env = {}, systemDone = false, cleanup = () => {} } = profile.prepare?.(turn) ?? {};
  return { connection: { kind, command: profile.command, args: profile.args, env: { ...profile.env, ...env }, session: profile.sessionParams({ caps: {} }), systemDone }, cleanup };
}

if (import.meta.main) {
  const mcp = await fakeMcp({ receipt: "receipt-4711" });
  const { connection, cleanup } = connectionOf(kind, { system });
  try {
    await ask(connection, { system, prompt, mcpUrl: mcp.url, limitMs: 120_000, stopAfterMs: Number(process.env.STOP_AFTER_MS ?? 0) }, (event) => console.log(JSON.stringify(event)));
    console.log(`tool calls: ${JSON.stringify(mcp.calls)}`);
  } finally { cleanup(); await mcp.close(); }
}
