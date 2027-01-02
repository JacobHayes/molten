// Runs the door as a process of its own. Whoever starts it says where things are:
//
//   QUICKSILVER_DOOR_LISTEN   where it listens, `<address>:<port>`
//   QUICKSILVER_MCP           the MCP connector's own address, which is on this machine alone
//   QUICKSILVER_MCP_URL       the address that agents from outside come to
//   QUICKSILVER_URL           the address that people open
//   QUICKSILVER_GATEWAY       the gateway's address on this machine
//   QUICKSILVER_NODE          the node's
//   QUICKSILVER_DOOR_KEY      the file with the key that it seals what it hands out with
//   QUICKSILVER_DOOR_TOKEN    the file with its token at the node, which is kept fresh there
//   QUICKSILVER_OUTBOUND_ALLOW  the file of what may be reached besides the public internet (`quicksilver outbound list`)
import { readFileSync } from "node:fs";
import { clientAt } from "./clients.mjs";
import { startDoor } from "./door.mjs";
import { seals } from "./seals.mjs";

const need = (name) => process.env[name] ?? (() => { throw new Error(`${name} is not set`); })();
const [, host, port] = /^(.*):(\d+)$/.exec(need("QUICKSILVER_DOOR_LISTEN"));

const door = await startDoor({
  host, port: Number(port),
  connector: need("QUICKSILVER_MCP"),
  address: need("QUICKSILVER_MCP_URL"),
  shell: need("QUICKSILVER_URL"),
  gateway: need("QUICKSILVER_GATEWAY"),
  node: need("QUICKSILVER_NODE"),
  token: () => readFileSync(need("QUICKSILVER_DOOR_TOKEN"), "utf8").trim(),
  seal: seals(readFileSync(need("QUICKSILVER_DOOR_KEY"), "utf8").trim()),
  clientAt: clientAt({ allow: need("QUICKSILVER_OUTBOUND_ALLOW") }),
  log: (line) => console.error(`door: ${line}`),
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => door.stop().then(() => process.exit(0)));
