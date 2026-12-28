// What is secret about a provider connection is sealed in the person's browser to a key that only the runner has
// the other half of. The records hold the sealed text, which nobody but the runner is let read, and which is of
// no use to whoever reads the database without the runner's key file.
//
// Sealed text is `v1.<key>.<iv>.<text>` in base64url: an AES-256-GCM key wrapped with RSA-OAEP (SHA-256), the
// nonce, and the secret with its tag. The connection's id is bound in, so one sealed text does not pass as another.
import { constants, createDecipheriv, createPrivateKey, createPublicKey, generateKeyPairSync, privateDecrypt, webcrypto } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";

/** The runner's key, made the first time: `{ publicJwk, unseal(sealed, id) }`. */
export function sealingKey(path) {
  if (!existsSync(path)) {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
    writeFileSync(path, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  }
  chmodSync(path, 0o600);
  const key = createPrivateKey(readFileSync(path));
  const publicJwk = createPublicKey(key).export({ format: "jwk" });
  return {
    publicJwk,
    unseal(sealed, id) {
      if (!sealed) return "";
      const [version, wrapped, iv, text] = String(sealed).split(".");
      if (version !== "v1" || !wrapped || !iv || !text) throw new Error("this connection's secret is not sealed as the runner reads it");
      const raw = privateDecrypt({ key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(wrapped, "base64url"));
      const body = Buffer.from(text, "base64url");
      const open = createDecipheriv("aes-256-gcm", raw, Buffer.from(iv, "base64url"));
      open.setAAD(Buffer.from(id));
      open.setAuthTag(body.subarray(body.length - 16));
      return Buffer.concat([open.update(body.subarray(0, body.length - 16)), open.final()]).toString("utf8");
    },
  };
}

/** Seal as a browser does, for tests and for whoever sets a connection up from a script. */
export async function seal(publicJwk, secret, id) {
  const { subtle } = webcrypto;
  const b64 = (bytes) => Buffer.from(bytes).toString("base64url");
  const wrapping = await subtle.importKey("jwk", { kty: publicJwk.kty, n: publicJwk.n, e: publicJwk.e, alg: "RSA-OAEP-256", ext: true }, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
  const raw = webcrypto.getRandomValues(new Uint8Array(32));
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const key = await subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const text = await subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(id) }, key, new TextEncoder().encode(secret));
  return `v1.${b64(await subtle.encrypt({ name: "RSA-OAEP" }, wrapping, raw))}.${b64(iv)}.${b64(text)}`;
}
