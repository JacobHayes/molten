// What is done at App Store Connect about a build for TestFlight. `ios.mjs` runs this on the Mac, where the key is, and says what in one
// piece of JSON: { bundle, build, wait, notes, review, signIn, texts }. The key is told by the environment (`ios.mjs`).
import { sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";

const asked = JSON.parse(process.argv[2]);
const { QUICKSILVER_ASC_KEY: key, QUICKSILVER_ASC_KEY_ID: kid, QUICKSILVER_ASC_ISSUER_ID: iss } = process.env;

function token() {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const said = `${part({ alg: "ES256", kid, typ: "JWT" })}.${part({ iss, iat: now, exp: now + 600, aud: "appstoreconnect-v1" })}`;
  return `${said}.${sign("sha256", Buffer.from(said), { key: readFileSync(key), dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}

/** One request, whose error is in Apple's own words. */
async function call(method, path, data) {
  const answer = await fetch(`https://api.appstoreconnect.apple.com${path}`, { method, headers: { authorization: `Bearer ${token()}`, "content-type": "application/json" }, body: data && JSON.stringify({ data }) });
  const said = await answer.text();
  if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${said}`);
  return said ? JSON.parse(said).data : null;
}
const query = (path, params) => call("GET", `${path}?${new URLSearchParams(params)}`);
const at = (type, id) => ({ data: { type, id } });

/** The words in English at `path`, made there if there are none yet, and then as they are given. */
async function say(path, type, attributes, belongs) {
  const there = (await query(path, { limit: 50 })).find((one) => one.attributes.locale === "en-US");
  if (there) return call("PATCH", `/v1/${type}/${there.id}`, { type, id: there.id, attributes });
  return call("POST", `/v1/${type}`, { type, attributes: { locale: "en-US", ...attributes }, relationships: belongs });
}

const [app] = await query("/v1/apps", { "filter[bundleId]": asked.bundle });
if (!app) throw new Error(`App Store Connect has no app ${asked.bundle}, and only a person can make one there: Apps, +, New App.`);

const find = () => query("/v1/builds", { "filter[app]": app.id, sort: "-uploadedDate", limit: 1, ...(asked.build ? { "filter[version]": asked.build } : { "filter[processingState]": "VALID", "filter[expired]": false }) });
let [build] = await find();
// Apple takes some minutes to look at a build, and does not list it at once.
for (const end = Date.now() + 60 * 60_000; asked.wait && Date.now() < end && (!build || build.attributes.processingState === "PROCESSING"); [build] = await find()) await pause(30_000);
if (build?.attributes.processingState !== "VALID") throw new Error(`Build ${asked.build ?? "(any)"} of ${asked.bundle} is ${build?.attributes.processingState ?? "not there"}. Apple mails the reasons to the account.`);

const contact = (await call("GET", `/v1/apps/${app.id}/betaAppReviewDetail`)).attributes;
await say(`/v1/apps/${app.id}/betaAppLocalizations`, "betaAppLocalizations", { description: asked.texts.description, ...(contact.contactEmail && { feedbackEmail: contact.contactEmail }) }, { app: at("apps", app.id) });
if (asked.notes) await say(`/v1/builds/${build.id}/betaBuildLocalizations`, "betaBuildLocalizations", { whatsNew: asked.notes }, { build: at("builds", build.id) });

// People of the account get every build at once. Others get those that Apple has looked at.
const groups = await query("/v1/betaGroups", { "filter[app]": app.id, limit: 50 });
const group = async (name, attributes) => groups.find((one) => one.attributes.name === name) ?? call("POST", "/v1/betaGroups", { type: "betaGroups", attributes: { name, ...attributes }, relationships: { app: at("apps", app.id) } });
await group("Team", { isInternalGroup: true, hasAccessToAllBuilds: true });
const { name, places } = asked.texts.group;
const others = await group(name, { publicLinkEnabled: true, publicLinkLimitEnabled: true, publicLinkLimit: places, feedbackEnabled: true });

const states = async () => (await call("GET", `/v1/builds/${build.id}/buildBetaDetail`)).attributes;
if (asked.review) {
  for (const field of ["contactFirstName", "contactLastName", "contactPhone", "contactEmail"]) if (!contact[field]) throw new Error(`Apple's review asks whom to call: ${field} is missing under TestFlight, Test Information.`);
  // How to get in was said once and stays true, so it is written again only when it is said again.
  const notes = [asked.texts.review, asked.signIn].filter(Boolean).join("\n\n");
  if (asked.signIn || !contact.notes) await call("PATCH", `/v1/betaAppReviewDetails/${app.id}`, { type: "betaAppReviewDetails", id: app.id, attributes: { notes, demoAccountRequired: false } });
  await call("POST", `/v1/betaGroups/${others.id}/relationships/builds`, [{ type: "builds", id: build.id }]);
  // One that was handed in before, or needs no look since its version had one, is further than this.
  if ((await states()).externalBuildState === "READY_FOR_BETA_SUBMISSION") await call("POST", "/v1/betaAppReviewSubmissions", { type: "betaAppReviewSubmissions", relationships: { build: at("builds", build.id) } });
}
const state = await states();
console.log(`Build ${build.attributes.version}: ${state.internalBuildState} for the account's people, ${state.externalBuildState} for others`);
console.log(`${name}, ${places} at most: ${others.attributes.publicLink ?? "no link yet"}`);
