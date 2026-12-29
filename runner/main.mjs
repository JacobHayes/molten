// Runs the runner as a process of its own. Whoever starts it says where things are, and keeps its two tokens
// fresh in the files that it names:
//
//   MOLTEN_GATEWAY        the gateway's address
//   MOLTEN_MCP            the MCP connector's address
//   MOLTEN_MCP_URL        the address that agents from outside reach the connector at, if it is another
//   MOLTEN_RUNNER_PORT    the local port of the gate that models reach their tools through
//   MOLTEN_RUNNER_TOKENS  a folder with `own.token` and `agents.token`
//   MOLTEN_RUNNER_KEY     the file of the key that connections' secrets are sealed to, made if it is not there
//   MOLTEN_HARNESS        the module that runs models, `harness/index.mjs` here if not given
//   MOLTEN_DECIDE_PROVIDERS  modules that each add a provider of decide calls, with commas between: docs/decide.md
//   MOLTEN_ALLOW_KINDS    kinds of connection to switch on besides the harness's defaults, as in `codex,acp`
//   MOLTEN_OUTBOUND       the kernel's program that says where a request to an address of a person's choosing may go
//   MOLTEN_OUTBOUND_ALLOW the file of what may be reached besides the public internet (`molten outbound`)
//   MOLTEN_SIGN_IN_PORT   the port of this machine that a sign-in at OpenAI comes back to, 1455 if not given
//   MOLTEN_OPENAI_AT      a stand-in for OpenAI's sign-in and API, for the checks
//   MOLTEN_RUNNER_REFUSED  a folder that every source the node refuses an agent is written to, with why: for
//                         working on what agents are told (`e2e/guide-check.mjs`). Nothing is kept if not given
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadProviders } from "./decide/index.mjs";
import { outbound } from "./outbound.mjs";
import { startRunner } from "./runner.mjs";
import { sealingKey } from "./sealing.mjs";

const need = (name) => process.env[name] ?? (() => { throw new Error(`${name} is not set`); })();
const held = (name) => () => readFileSync(join(need("MOLTEN_RUNNER_TOKENS"), name), "utf8").trim();

await loadProviders((process.env.MOLTEN_DECIDE_PROVIDERS ?? "").split(",").map((p) => p.trim()).filter(Boolean));

const standIn = process.env.MOLTEN_OPENAI_AT;

const runner = await startRunner({
  gateway: need("MOLTEN_GATEWAY"),
  mcp: need("MOLTEN_MCP"),
  tools: process.env.MOLTEN_MCP_URL || need("MOLTEN_MCP"),
  port: Number(need("MOLTEN_RUNNER_PORT")),
  tokens: { own: held("own.token"), agents: held("agents.token") },
  harness: await import(pathToFileURL(resolve(process.env.MOLTEN_HARNESS ?? join(dirname(fileURLToPath(import.meta.url)), "harness/index.mjs"))).href),
  sealing: sealingKey(need("MOLTEN_RUNNER_KEY")),
  allow: (process.env.MOLTEN_ALLOW_KINDS ?? "").split(",").map((k) => k.trim()).filter(Boolean),
  outbound: outbound({ program: need("MOLTEN_OUTBOUND"), list: need("MOLTEN_OUTBOUND_ALLOW") }),
  reaches: () => readFileSync(need("MOLTEN_OUTBOUND_ALLOW"), "utf8"),
  signInPort: Number(process.env.MOLTEN_SIGN_IN_PORT) || undefined,
  openai: standIn && { baseUrl: `${standIn}/v1`, endpoints: { issuer: standIn, authorize: `${standIn}/authorize`, token: `${standIn}/token`, jwks: `${standIn}/jwks` } },
  refused: process.env.MOLTEN_RUNNER_REFUSED ?? "",
  log: (line) => console.error(`runner: ${line}`),
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => runner.stop().then(() => process.exit(0)));
