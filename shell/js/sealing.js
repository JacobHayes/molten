// Sealing: what is secret about a provider connection is sealed here, in the browser, to a key that only the
// runner has the other half of. The sealed text is all that leaves this page: Molten's records hold nothing else,
// and nobody but the runner is let read even that.
//
// The text is `v1.<key>.<iv>.<text>` in base64url, as `runner/sealing.mjs` opens it: a fresh AES-256-GCM key
// wrapped with RSA-OAEP (SHA-256), the nonce, and the secret with its tag. The id of the connection is bound in
// as additional data, so what was sealed for one connection does not pass as another's.

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

/** Seal `secret` for the connection `id`, to the runner's public key as it announces it (a JWK). */
export async function seal(publicJwk, secret, id) {
  const { subtle } = crypto;
  const text = new TextEncoder();
  const wrapping = await subtle.importKey("jwk", { kty: publicJwk.kty, n: publicJwk.n, e: publicJwk.e, alg: "RSA-OAEP-256", ext: true }, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const sealed = await subtle.encrypt({ name: "AES-GCM", iv, additionalData: text.encode(id) }, key, text.encode(secret));
  const wrapped = await subtle.encrypt({ name: "RSA-OAEP" }, wrapping, raw);
  raw.fill(0);
  return `v1.${b64(wrapped)}.${b64(iv)}.${b64(sealed)}`;
}
