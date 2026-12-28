// Runs the steward as a process of its own:
//
//   MOLTEN_NODE           the node's address
//   MOLTEN_SYSTEM         the name of Molten's own automaton
//   MOLTEN_STEWARD_TOKEN  the file its token is kept fresh in
//   MOLTEN_COURIER_TOKEN  the file the courier's token is kept fresh in. Without it no outcome is carried
//   MOLTEN_TEMPLATES      the folder of the apps that forges can have copies of
import { readFileSync } from "node:fs";
import { startCourier } from "./courier.mjs";
import { startSteward } from "./steward.mjs";

const need = (name) => process.env[name] ?? (() => { throw new Error(`${name} is not set`); })();
const steward = await startSteward({
  node: need("MOLTEN_NODE"),
  system: need("MOLTEN_SYSTEM"),
  token: () => readFileSync(need("MOLTEN_STEWARD_TOKEN"), "utf8").trim(),
  templates: need("MOLTEN_TEMPLATES"),
  log: (line) => console.error(`steward: ${line}`),
});
if (process.env.MOLTEN_COURIER_TOKEN) startCourier(steward, { token: () => readFileSync(process.env.MOLTEN_COURIER_TOKEN, "utf8").trim() });
else console.error("steward: no MOLTEN_COURIER_TOKEN, so apps do not hear how what they asked for ended");
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => steward.stop().then(() => process.exit(0)));
