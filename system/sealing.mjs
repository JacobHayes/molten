// Sealing: how a secret goes from whoever types it to the one program that may have it, past everything that carries or
// keeps it. A browser seals, the holder of the key opens, and every part of Quicksilver uses this one scheme: the keys of model
// connections (the runner opens them), the keys of apps (the node does, `pkg/sealing` in the kernel), and what signs the
// app on a phone in (`client/src/handover.rs`).
//
// Two ways of agreeing on a secret are used together, ML-KEM-768 and X25519, so that a sealed text which somebody keeps
// today stays shut as long as either holds, against a quantum computer too. Together they are X-Wing, which WebCrypto calls
// `MLKEM768-X25519`. The text is then under AES-256-GCM with that secret as its key. Each text has a secret of its own, so
// the nonce is always zero. `about` says what the text is for and is bound in: it opens for nothing else.
//
// A public key is 1216 bytes, a sealed text is `<X-Wing's 1120 bytes><text and its tag>`, both in base64url without
// padding, and the half that is kept is the 32 bytes that everything else is made from.
import { gcm } from "@noble/ciphers/aes.js";
import { ml_kem768_x25519 as xwing } from "@noble/post-quantum/hybrid.js";

const CIPHER = 1120;
const NONCE = new Uint8Array(12);
const bytes = (text) => new TextEncoder().encode(text);
const b64 = (raw) => btoa(Array.from(raw, (byte) => String.fromCharCode(byte)).join("")).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const raw = (text) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

/** The public half of the key that `seed` (32 bytes) is, as whoever seals to it is given it. */
export const publicOf = (seed) => b64(xwing.keygen(seed).publicKey);

/** Seal `text` to a public key, for `about` alone. */
export function seal(publicKey, text, about) {
  const { cipherText, sharedSecret } = xwing.encapsulate(raw(publicKey));
  const shut = gcm(sharedSecret, NONCE, bytes(about)).encrypt(bytes(text));
  const all = new Uint8Array(CIPHER + shut.length);
  all.set(cipherText);
  all.set(shut, CIPHER);
  return b64(all);
}

/** What was sealed to the key that `seed` is, for `about`. Throws if it was not, or has changed since. */
export function open(seed, sealed, about) {
  const all = raw(sealed);
  const secret = xwing.decapsulate(all.subarray(0, CIPHER), xwing.keygen(seed).secretKey);
  return new TextDecoder().decode(gcm(secret, NONCE, bytes(about)).decrypt(all.subarray(CIPHER)));
}
