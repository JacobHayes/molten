// `quicksilver machine`: attaches this machine to a forge. The program is `machine/quicksilver-machine.mjs`, which can
// also run by itself with Node. This says to it how it is called here, and before a `join` asks the server whether the
// two understand each other.
import { basename } from "node:path";
import { main, PROTOCOL } from "../machine/quicksilver-machine.mjs";
import { release, root, short, Trouble, which } from "./install.mjs";

export const about = "attach this machine to a forge: join <address> <code>, run, service, list, forget";

/** Refuse a server that talks to machines in another way. One that does not say which is left for `join` to find out. */
async function understood(address) {
  let said;
  try { said = await (await fetch(new URL("/apps/quicksilver/ui/machine.json", address), { signal: AbortSignal.timeout(10_000) })).json(); } catch { return; }
  if (!Number.isInteger(said?.protocol) || said.protocol === PROTOCOL) return;
  throw new Trouble(said.protocol > PROTOCOL
    ? `${address} is a newer Quicksilver than this one. Get its version, and then use the same command again:\n  curl -fsSL ${new URL("/apps/quicksilver/ui/install.sh", address)} | sh`
    : `${address} is an older Quicksilver (${said.quicksilver ?? "from its source"}), which this one cannot join. Whoever runs it has to upgrade it`);
}

export async function machine(args) {
  if (args[0] === "join" && URL.canParse(args[1] ?? "")) await understood(args[1]);
  const file = release ? process.execPath : `${root}/bin/quicksilver`;
  const words = `${which("quicksilver") === file ? "quicksilver" : release ? short(file) : `node ${short(file)}`} machine`;
  await main(args, { words, program: basename(file), args: release ? [file, "machine"] : [process.execPath, file, "machine"] });
}
