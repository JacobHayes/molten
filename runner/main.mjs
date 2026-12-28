// Runs the runner as a process of its own. Whoever starts it says where things are, and keeps its two tokens
// fresh in the files that it names:
//
//   MOLTEN_GATEWAY        the gateway's address
//   MOLTEN_MCP            the MCP connector's address
//   MOLTEN_RUNNER_PORT    the local port of the gate that models reach their tools through
//   MOLTEN_RUNNER_TOKENS  a folder with `own.token` and `agents.token`
//   MOLTEN_BACKEND        the module that answers for the agent
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { startRunner } from "./runner.mjs";

const need = (name) => process.env[name] ?? (() => { throw new Error(`${name} is not set`); })();
const held = (name) => () => readFileSync(join(need("MOLTEN_RUNNER_TOKENS"), name), "utf8").trim();

const runner = await startRunner({
  gateway: need("MOLTEN_GATEWAY"),
  mcp: need("MOLTEN_MCP"),
  port: Number(need("MOLTEN_RUNNER_PORT")),
  tokens: { own: held("own.token"), agents: held("agents.token") },
  backend: await import(pathToFileURL(resolve(need("MOLTEN_BACKEND"))).href),
  log: (line) => console.error(`runner: ${line}`),
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => runner.stop().then(() => process.exit(0)));
