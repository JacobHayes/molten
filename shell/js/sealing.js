// Sealing: what is secret about a provider connection is sealed here, in the browser, to a key that only the
// runner has the other half of. The sealed text is all that leaves this page: Molten's records hold nothing else,
// and nobody but the runner is let read even that.
//
// The text is `v1.<key>.<iv>.<text>` in base64url, as `runner/sealing.mjs` opens it: a fresh AES-256-GCM key
// wrapped with RSA-OAEP (SHA-256), the nonce, and the secret with its tag. The id of the connection is bound in
// as additional data, so what was sealed for one connection does not pass as another's.

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

/** Whether this page can seal at all. A browser hands out its cipher only on https, or on the machine itself. */
export const canSeal = () => !!globalThis.crypto?.subtle;
/** What to tell somebody whose page cannot seal: what is wrong, and what to do about it. */
export const CANNOT_SEAL = "A key can only be sealed on a page opened over https, or on the machine Molten runs on. Open Molten at its https address and connect there.";

/**
 * Seal a text to a P-256 key that something made for this alone, given as its point in base64url. Answers with
 * `<our point, 65 bytes><text and tag>` in base64url. Each text has a key of its own, so the nonce is always zero.
 * `client/src/handover.rs` opens it.
 */
export async function sealTo(point, secret) {
  if (!canSeal()) throw { code: "cannot_seal", why: "This can only be done on a page opened over https. In the app, use a link from “Sign in another device” instead." };
  const { subtle } = crypto;
  const curve = { name: "ECDH", namedCurve: "P-256" };
  const theirs = await subtle.importKey("raw", Uint8Array.from(atob(point.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0)), curve, false, []);
  const ours = await subtle.generateKey(curve, false, ["deriveBits"]);
  const shared = await subtle.importKey("raw", await subtle.deriveBits({ name: "ECDH", public: theirs }, ours.privateKey, 256), "HKDF", false, ["deriveKey"]);
  const key = await subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: new TextEncoder().encode("molten app sign-in") }, shared, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  const sealed = await subtle.encrypt({ name: "AES-GCM", iv: new Uint8Array(12) }, key, new TextEncoder().encode(secret));
  return b64(new Uint8Array([...new Uint8Array(await subtle.exportKey("raw", ours.publicKey)), ...new Uint8Array(sealed)]));
}

/** Seal `secret` for the connection `id`, to the runner's public key as it announces it (a JWK). */
export async function seal(publicJwk, secret, id) {
  if (!canSeal()) throw { code: "cannot_seal", why: CANNOT_SEAL };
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
