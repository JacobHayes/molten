// Runs the steward as a process of its own:
//
//   MOLTEN_NODE           the node's address
//   MOLTEN_SYSTEM         the name of Molten's own automaton
//   MOLTEN_STEWARD_TOKEN  the file its token is kept fresh in
//   MOLTEN_COURIER_TOKEN  the file the courier's token is kept fresh in. Without it no outcome is carried
//   MOLTEN_TEMPLATES      the folder of the apps that forges can have copies of
//   MOLTEN_KERNEL         which kernel the node is, by its commit: the one this checkout built last if not given.
//                         The last one that every app was brought to is kept beside the steward's token
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startCourier } from "./courier.mjs";
import { startSteward } from "./steward.mjs";

const need = (name) => process.env[name] ?? (() => { throw new Error(`${name} is not set`); })();
const built = join(dirname(fileURLToPath(import.meta.url)), "../.molten/kernel/current");
const steward = await startSteward({
  node: need("MOLTEN_NODE"),
  system: need("MOLTEN_SYSTEM"),
  token: () => readFileSync(need("MOLTEN_STEWARD_TOKEN"), "utf8").trim(),
  templates: need("MOLTEN_TEMPLATES"),
  kernel: process.env.MOLTEN_KERNEL ?? (existsSync(built) ? readFileSync(built, "utf8").trim() : ""),
  noted: join(dirname(need("MOLTEN_STEWARD_TOKEN")), "kernel"),
  log: (line) => console.error(`steward: ${line}`),
});
if (process.env.MOLTEN_COURIER_TOKEN) startCourier(steward, { token: () => readFileSync(process.env.MOLTEN_COURIER_TOKEN, "utf8").trim() });
else console.error("steward: no MOLTEN_COURIER_TOKEN, so apps do not hear how what they asked for ended");
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => steward.stop().then(() => process.exit(0)));
