// The runner's own key. What is secret about a provider connection is sealed to it in the person's browser
// (`system/sealing.mjs`), so the records hold nothing that anybody but the runner can read, which takes the runner's file.
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { open, publicOf, seal } from "../system/sealing.mjs";

/** The key in the file at `path`, made the first time: `{ publicKey, seal(text, about), open(sealed, about) }`. */
export function sealingKey(path) {
  if (!existsSync(path)) writeFileSync(path, randomBytes(32).toString("hex"), { mode: 0o600 });
  chmodSync(path, 0o600);
  const seed = Buffer.from(readFileSync(path, "utf8").trim(), "hex");
  const publicKey = publicOf(seed);
  return {
    publicKey,
    seal: (text, about) => seal(publicKey, text, about),
    /** The text that was sealed for `about`, or "" for none. */
    open(sealed, about) {
      if (!sealed) return "";
      try { return open(seed, sealed, about); } catch { throw new Error("its key was sealed for another server or in another way, and has to be entered again"); }
    },
  };
}
