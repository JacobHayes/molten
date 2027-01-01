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

/**
 * What Apple hands out of each server's file that does not name the app `app` ("<team>.<identifier>") yet, and until when. An iPhone reads the
 * file from there, and only as an app is installed or updated. Apple keeps a copy for hours, and one of its own for each way of packing it.
 */
export async function outdated(app, read = fetch) {
  const asked = domains.flatMap((host) => ["gzip, deflate, br", "br", "identity"].map(async (packing) => {
    const answer = await read(`https://app-site-association.cdn-apple.com/a/v1/${host}`, { headers: { "accept-encoding": packing } });
    const said = await answer.json().catch(() => null);
    if (said?.webcredentials?.apps?.includes(app) && said.applinks?.details?.some((one) => one.appIDs?.includes(app))) return null;
    const left = Number(/max-age=(\d+)/.exec(answer.headers.get("cache-control") ?? "")?.[1] ?? 0) - Number(answer.headers.get("age") ?? 0);
    return { host, until: new Date(Date.now() + Math.max(0, left) * 1000) };
  }));
  const late = new Map();
  for (const one of (await Promise.all(asked)).filter(Boolean)) if (!(late.get(one.host) > one.until)) late.set(one.host, one.until);
  return [...late].map(([host, until]) => ({ host, until }));
}
