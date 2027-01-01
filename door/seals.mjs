// What the door hands out is sealed: only the door reads it, and it is good for the one thing it was made for. So the door
// keeps nothing itself, and whoever finds a token in a log learns nothing from it.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/** `keyHex` is 64 hex digits. Answers with `{ put, open }`. */
export function seals(keyHex) {
  const key = Buffer.from(keyHex, "hex");
  return {
    /** Seal `said`, good for `what` alone and, with `secs`, for that long. */
    put(what, said, secs, now = Date.now()) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(what));
      const body = Buffer.concat([cipher.update(JSON.stringify(secs ? { ...said, until: now + secs * 1000 } : said)), cipher.final()]);
      return `qs-${what}.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url")}`;
    },
    /** What was sealed for `what`, or null: it is something else's, somebody else's, or over. */
    open(what, sealed, now = Date.now()) {
      if (typeof sealed !== "string" || !sealed.startsWith(`qs-${what}.`)) return null;
      const bytes = Buffer.from(sealed.slice(what.length + 4), "base64url");
      if (bytes.length < 29) return null;
      try {
        const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(what)).setAuthTag(bytes.subarray(12, 28));
        const said = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString());
        return said.until !== undefined && said.until <= now ? null : said;
      } catch { return null; }
    },
  };
}
