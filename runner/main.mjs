// Runs the runner as a process of its own. Whoever starts it says where things are, and keeps its two tokens
// fresh in the files that it names:
//
//   QUICKSILVER_GATEWAY        the gateway's address
//   QUICKSILVER_NODE           the node's, which keeps the keys of connections and sends what goes to their providers
//   QUICKSILVER_MCP            the MCP connector's address
//   QUICKSILVER_MCP_URL        the address that agents from outside reach the connector at, if it is another
//   QUICKSILVER_RUNNER_PORT    the local port of the gate that models reach their tools through
//   QUICKSILVER_RUNNER_TOKENS  a folder with `own.token` and `agents.token`
//   QUICKSILVER_HARNESS        the module that runs models, `harness/index.mjs` here if not given
//   QUICKSILVER_DECIDE_PROVIDERS  modules that each add a provider of decide calls, with commas between: docs/decide.md
//   QUICKSILVER_OUTBOUND_ALLOW the file of what may be reached besides the public internet (`quicksilver outbound list`)
//   QUICKSILVER_SIGN_IN_PORT   the port of this machine that a sign-in at OpenAI comes back to, 1455 if not given
//   QUICKSILVER_OPENAI_AT      a stand-in for OpenAI's sign-in and API, for the checks
//   QUICKSILVER_RUNS, QUICKSILVER_RUNS_PER_FORGE, QUICKSILVER_RUNS_PER_PERSON, QUICKSILVER_DECIDES  how much goes on at once: `limits.mjs`
//   QUICKSILVER_RUNNER_REFUSED  a folder that every source the node refuses an agent is written to, with why: for
//                              working on what agents are told (`e2e/guide-check.mjs`). Nothing is kept if not given
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadProviders } from "./decide/index.mjs";
import { limitsOf } from "./limits.mjs";
import { startRunner } from "./runner.mjs";

const need = (name) => process.env[name] ?? (() => { throw new Error(`${name} is not set`); })();
const held = (name) => () => readFileSync(join(need("QUICKSILVER_RUNNER_TOKENS"), name), "utf8").trim();

await loadProviders((process.env.QUICKSILVER_DECIDE_PROVIDERS ?? "").split(",").map((p) => p.trim()).filter(Boolean));

const standIn = process.env.QUICKSILVER_OPENAI_AT;

const runner = await startRunner({
  gateway: need("QUICKSILVER_GATEWAY"),
  node: need("QUICKSILVER_NODE"),
  mcp: need("QUICKSILVER_MCP"),
  tools: process.env.QUICKSILVER_MCP_URL || need("QUICKSILVER_MCP"),
  port: Number(need("QUICKSILVER_RUNNER_PORT")),
  tokens: { own: held("own.token"), agents: held("agents.token") },
  harness: await import(pathToFileURL(resolve(process.env.QUICKSILVER_HARNESS ?? join(dirname(fileURLToPath(import.meta.url)), "harness/index.mjs"))).href),
  reachable: () => readFileSync(need("QUICKSILVER_OUTBOUND_ALLOW"), "utf8"),
  signInPort: Number(process.env.QUICKSILVER_SIGN_IN_PORT) || undefined,
  openai: standIn && { baseUrl: `${standIn}/v1`, endpoints: { issuer: standIn, authorize: `${standIn}/authorize`, token: `${standIn}/token`, jwks: `${standIn}/jwks` } },
  limits: limitsOf(),
  refused: process.env.QUICKSILVER_RUNNER_REFUSED ?? "",
  log: (line) => console.error(`runner: ${line}`),
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => runner.stop().then(() => process.exit(0)));
