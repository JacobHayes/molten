// The model behind the agent: Claude Code's own command, without a screen. It gets no tools but those at `mcpUrl`,
// reads no settings, memory or project files of whoever runs Molten, and keeps no session.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function run({ system, prompt, mcpUrl, signal }) {
  // It works in a folder of its own with nothing in it.
  const cwd = mkdtempSync(join(tmpdir(), "molten-turn-"));
  const args = [
    "-p", prompt,
    "--system-prompt", system,
    "--output-format", "json",
    "--tools", "",
    "--mcp-config", JSON.stringify({ mcpServers: { molten: { type: "http", url: mcpUrl } } }),
    "--strict-mcp-config",
    "--allowedTools", "mcp__molten",
    "--setting-sources", "",
    "--no-session-persistence",
  ];
  if (process.env.MOLTEN_MODEL) args.push("--model", process.env.MOLTEN_MODEL);
  try {
    const out = await new Promise((done, failed) => {
      const child = spawn(process.env.MOLTEN_CLAUDE ?? "claude", args, { cwd, signal, stdio: ["ignore", "pipe", "pipe"] });
      let said = "";
      let complaint = "";
      child.stdout.on("data", (chunk) => { said += chunk; });
      child.stderr.on("data", (chunk) => { complaint += chunk; });
      child.on("error", failed);
      child.on("close", (code) => (said.trim() ? done(said) : failed(new Error(`the model's command ended with ${code}: ${complaint.trim().slice(0, 300)}`))));
    });
    const result = JSON.parse(out.slice(out.indexOf("{")));
    if (result.is_error) throw new Error(String(result.result ?? "the model gave no answer").slice(0, 300));
    return result.result;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
