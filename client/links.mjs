/**
 * The servers whose https links open in an app that is built here. Apple's systems and Android both have an app say so
 * when it is built, and ask each server whether it agrees (`QUICKSILVER_APPLE_APPS` in scripts/dev.mjs).
 */
export const domains = (process.env.QUICKSILVER_APP_DOMAINS ?? "").split(",").map((host) => host.trim()).filter(Boolean);
for (const host of domains) if (!/^[a-z0-9.-]+$/.test(host)) throw new Error(`QUICKSILVER_APP_DOMAINS takes names of servers, as in quicksilver.example.com, and "${host}" is none`);
