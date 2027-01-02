// Runs the steward as a process of its own:
//
//   QUICKSILVER_NODE           the node's address
//   QUICKSILVER_STEWARD_TOKEN  the file its token is kept fresh in
//   QUICKSILVER_COURIER_TOKEN  the file the courier's token is kept fresh in. Without it no outcome is carried
//   QUICKSILVER_TEMPLATES      the folder of the apps that forges can have copies of
//   QUICKSILVER_OUTBOUND_ALLOW the file of what may be reached besides the internet, which a deleted forge has lines in
//   QUICKSILVER_KERNEL         which kernel the node is, by its commit: the one this checkout built last if not given.
//                              The last one that every app was brought to is kept beside the steward's token
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startCourier } from "./courier.mjs";
import { startRemovals } from "./removals.mjs";
import { startSteward } from "./steward.mjs";

const need = (name) => process.env[name] ?? (() => { throw new Error(`${name} is not set`); })();
const built = join(dirname(fileURLToPath(import.meta.url)), "../.quicksilver/kernel/current");
const steward = await startSteward({
  node: need("QUICKSILVER_NODE"),
  token: () => readFileSync(need("QUICKSILVER_STEWARD_TOKEN"), "utf8").trim(),
  templates: need("QUICKSILVER_TEMPLATES"),
  kernel: process.env.QUICKSILVER_KERNEL ?? (existsSync(built) ? readFileSync(built, "utf8").trim() : ""),
  noted: join(dirname(need("QUICKSILVER_STEWARD_TOKEN")), "kernel"),
  log: (line) => console.error(`steward: ${line}`),
});
startRemovals(steward, { outbound: process.env.QUICKSILVER_OUTBOUND_ALLOW });
if (process.env.QUICKSILVER_COURIER_TOKEN) startCourier(steward, { token: () => readFileSync(process.env.QUICKSILVER_COURIER_TOKEN, "utf8").trim() });
else console.error("steward: no QUICKSILVER_COURIER_TOKEN, so apps do not hear how what they asked for ended");
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => steward.stop().then(() => process.exit(0)));
