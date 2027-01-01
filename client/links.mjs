/**
 * The servers whose https links open in an app that is built here, and whose passkeys it can use on an iPhone. Apple's systems and Android both have an app say so
 * when it is built, and ask each server whether it agrees (`QUICKSILVER_APPLE_APPS` in scripts/dev.mjs).
 */
export const domains = (process.env.QUICKSILVER_APP_DOMAINS ?? "").split(",").map((host) => host.trim()).filter(Boolean);
/** What a build is told besides (`--config`): the servers whose passkeys its frame can use, which is asked in `src/frame.rs`. */
export const plugins = { quicksilver: { passkeys: domains } };
/** What an app for Apple's systems says it is entitled to: the links of those servers, and their passkeys in its own frame. */
export const entitlements = (modes = "") => ({ "com.apple.developer.associated-domains": domains.flatMap((host) => ["applinks", "webcredentials"].map((of) => `${of}:${host}${modes}`)) });
for (const host of domains) if (!/^[a-z0-9.-]+$/.test(host)) throw new Error(`QUICKSILVER_APP_DOMAINS takes names of servers, as in quicksilver.example.com, and "${host}" is none`);
