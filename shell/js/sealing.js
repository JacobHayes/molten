// Sealing what is typed here, before it leaves the page: `system/sealing.mjs` has the scheme and who opens what. It is a
// file of its own, fetched the first time that something is sealed, since most visits seal nothing.

/** Seal `text` to a public key, for `about` alone. */
export async function seal(publicKey, text, about) {
  const its = await import("../../system/sealing.mjs").catch(() => { throw { code: "offline", why: "What seals your key could not be loaded. Open this page again and retry." }; });
  return its.seal(publicKey, text, about);
}
