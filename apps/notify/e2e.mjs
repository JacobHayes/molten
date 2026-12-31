// The Secrets screen end to end, in a real browser without a head: an admin installs an app that names a key, sends
// a note before the key is set, which is lost without a call being made, and is led from the app's page to Secrets.
// There the key is shown as needed; the admin sets it with where it may go, sends a note that reaches the service with it, replaces it and
// takes it away. Then an app that a service outside calls: the admin makes the secret that both share, copies the
// address, and sees what came to it. The service is a server of this check's own, which the node is told to send the app's calls to.
//
//   node apps/notify/e2e.mjs
//
// Pictures go to QUICKSILVER_SHOTS if it is set.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { cases } from "../../e2e/cases.mjs";
import { forgeIn, open, start } from "../../e2e/lib.mjs";

const port = Number(process.env.QUICKSILVER_E2E_PORT ?? 18050);
const SERVICE_PORT = Number(process.env.QUICKSILVER_E2E_SERVICE_PORT ?? port + 4);
const shots = process.env.QUICKSILVER_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const KEY = "tk_a-key-that-is-typed-once";

/** An app that a service outside tells of parcels. */
const PARCELS = `@temper.automaton(name: "parcels", visibility: "private", roles: ["viewer", "participant", "editor", "admin"])
@temper.secret("post_key")
@temper.ingress(name: "post", path: "/post", verifier: "system/webhooks.github", secrets: ["post_key"], event_id: header("X-Event"))
@temper.ingress_route(ingress: "post", record: Parcel, move: came, when: [], id: body("/number"), inputs: { what: body("/what") })
@temper.statement("permit role(admin) on automaton propose")
@temper.statement("permit role(admin) on automaton deploy")
@temper.statement("permit role(admin) on automaton write_vault_key")
@temper.statement("permit role(admin) on Parcel read *")
@temper.statement("permit hook on Parcel moves [came]")

pub enum ParcelStatus { Here }

@derive(temper.Entity)
pub struct Parcel { pub status: ParcelStatus, pub what: String }

@derive(temper.Transitions)
impl Parcel {
    @temper.action
    pub fn came(what: String) -> Parcel { Parcel { status: ParcelStatus.Here, what: what } }
}
`;

const heard = [];
const service = createServer((request, response) => { heard.push(request.headers.authorization ?? ""); response.end("{}"); });
await new Promise((done, failed) => service.once("error", failed).listen(SERVICE_PORT, "127.0.0.1", done));
process.env.QUICKSILVER_NODE_FLAGS = `--egress-override ntfy=http://127.0.0.1:${SERVICE_PORT}`;
const up = await start(port).catch(async (error) => { service.close(); throw error; });

const { base, part, then, run } = cases();

try {
  // What later cases have from earlier ones.
  let ada, section, row, where;

  const shot = async (name) => { if (shots) await ada.locator('[data-manage="secrets"]').screenshot({ path: join(shots, `${name}.png`) }); };
  base("a note sent with no key set is lost without a call, and the page leads an admin to Secrets", async () => {
    ada = await up.person();
    await ada.goto(up.stack.ownerLink);
    await ada.getByLabel("Your name").fill("Ada");
    await ada.getByRole("button", { name: "Set up" }).click();
    await ada.locator("main.home").waitFor();

    await open(ada, "manage", "apps");
    await ada.getByRole("button", { name: "Install Notify" }).click();
    await ada.locator('[data-template="notify"][data-state="installed"]').waitFor();

    // Before any key is set: a note is lost, the page says what is missing, and its button leads an admin to Secrets.
    await open(ada);
    await ada.locator('[data-app="notify"]').getByRole("link", { name: "Open" }).click();
    const early = ada.frameLocator("main.stage iframe");
    assert.equal(await early.locator("#key").isVisible(), false, "nothing is said about a key before a note was lost");
    await early.getByLabel("Topic").fill("kitchen");
    await early.getByLabel("Note").fill("Is anybody there");
    await early.getByRole("button", { name: "Send" }).click();
    await early.locator('li[data-status="Lost"]').waitFor({ timeout: 30_000 });
    await early.locator("#key").waitFor();
    assert.deepEqual(heard, [], "a note that has no key to go with is not sent to the service at all");
    if (shots) await ada.screenshot({ path: join(shots, "notify-lost.png"), fullPage: true });
    await early.getByRole("button", { name: "Go to Secrets" }).click();
    await ada.locator('main[data-screen="manage"][data-section="secrets"] [data-manage="secrets"]').waitFor();
    assert.ok(new URL(ada.url()).hash.endsWith("/-/manage/secrets"), "the button's address is Manage, Secrets");
  });

  base("an app that names a key shows it as needed, with where its source sends it", async () => {
    section = ada.locator('[data-manage="secrets"]');
    row = section.locator('[data-secret="ntfy_token"]');
    await row.and(ada.locator('[data-secret-state="needed"]')).waitFor({ timeout: 30_000 });
    where = row.getByLabel("Where it may be sent");
    assert.equal(await where.inputValue(), "https://ntfy.sh", "where the app's source sends the key is filled in");
    await shot("secrets-1-needed");
  });

  part("a key is not set without an address it may go to", async () => {
    // There is no way to set a key that may go anywhere.
    await row.getByLabel("Key", { exact: true }).fill(KEY);
    await where.fill("");
    await row.getByRole("button", { name: "Set ntfy_token" }).click();
    await where.fill("somewhere");
    await row.getByRole("button", { name: "Set ntfy_token" }).click();
    await ada.getByRole("alert").waitFor();
    assert.equal(await row.getAttribute("data-secret-state"), "needed");
  });

  part("the key is set, and the screen says where it goes and nothing of what it is", async () => {
    const wrote = ada.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/vault/ntfy_token"));
    await row.getByLabel("Key", { exact: true }).fill(KEY);
    await where.fill("https://ntfy.sh");
    await row.getByRole("button", { name: "Set ntfy_token" }).click();
    assert.ok(!(await wrote).postData().includes(KEY), "what left the browser was sealed");
    await row.and(ada.locator('[data-secret-state="set"]')).waitFor();
    assert.equal(await row.locator("[data-secret-for]").getAttribute("data-secret-for"), "https://ntfy.sh");
    assert.equal(await row.locator('input[type="password"]').count(), 0, "the form is gone once the key is set");
    assert.ok(!(await ada.content()).includes(KEY), "nothing on the screen holds the key");
    await shot("secrets-2-set");
  });

  then("the app's call reaches the service with the key", async () => {
    // The app's own page sends a note, and the service hears the key.
    const app = await row.locator("xpath=ancestor::*[@data-secrets-app]").getAttribute("data-secrets-app");
    await ada.goto(`${up.stack.url.gateway}/apps/quicksilver/ui/#/f/${new URL(ada.url()).hash.split("/")[2]}/${app}`);
    const page = ada.frameLocator("main.stage iframe");
    await page.getByLabel("Topic").fill("kitchen");
    await page.getByLabel("Note").fill("The kettle is on");
    await page.getByRole("button", { name: "Send" }).click();
    await page.locator('li[data-status="Sent"]').waitFor();
    assert.deepEqual(heard, [`Bearer ${KEY}`]);
    assert.equal(await page.locator("#key").isVisible(), false, "once a note got through, nothing is said about a key any more");
  });

  then("the key is replaced, on a phone and in the dark", async () => {
    await ada.goBack();
    await open(ada, "manage", "secrets");
    await row.and(ada.locator('[data-secret-state="set"]')).waitFor();
    await row.getByRole("button", { name: "Replace ntfy_token" }).click();
    assert.equal(await row.getByLabel("Where it may be sent").inputValue(), "https://ntfy.sh");
    await ada.emulateMedia({ colorScheme: "dark" });
    await ada.setViewportSize({ width: 390, height: 844 });
    await section.scrollIntoViewIfNeeded();
    assert.ok(await ada.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing is wider than a phone");
    await shot("secrets-3-replace-phone-dark");
    await row.getByLabel("The new key").fill("tk_the-next-one");
    await row.getByRole("button", { name: "Set ntfy_token" }).click();
    await row.locator('input[type="password"]').waitFor({ state: "detached" });
  });

  then("the key is taken away, is needed again, and is set again", async () => {
    await row.getByRole("button", { name: "Delete ntfy_token" }).click();
    await row.and(ada.locator('[data-secret-state="needed"]')).waitFor();
    await row.getByLabel("Key", { exact: true }).fill(KEY);
    await row.getByRole("button", { name: "Set ntfy_token" }).click();
    await row.and(ada.locator('[data-secret-state="set"]')).waitFor();
  });

  part("an admin makes the secret of a hook, gives its address away, and sees what came and what was turned away", async () => {
    // An app that is called from outside: one secret for both, made here, and the address to give away with it.
    await ada.emulateMedia({ colorScheme: "light" });
    await ada.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await up.deploy({ forge: forgeIn(ada), source: PARCELS });
    const key = section.locator('[data-secret="post_key"]');
    await key.and(ada.locator('[data-secret-state="needed"]')).waitFor({ timeout: 40_000 });
    assert.equal(await key.getByLabel("Where it may be sent").count(), 0, "nobody is asked where a key goes that goes nowhere");
    await key.getByRole("button", { name: "Make a secret for post_key and copy it" }).click();
    await key.getByText("Copied").waitFor();
    const secret = await ada.evaluate(() => navigator.clipboard.readText());
    await shot("hooks-1-needed-phone");
    await key.getByRole("button", { name: "Set post_key" }).click();
    await key.and(ada.locator('[data-secret-state="set"]')).waitFor();
    const hook = section.locator('[data-hook="post"]');
    const address = await hook.locator("[data-hook-address]").getAttribute("data-hook-address");
    const body = JSON.stringify({ number: "p1", what: "A kettle" });
    const calls = async (event, by) => (await fetch(address, { method: "POST", body, headers: { "X-Event": event, "X-Hub-Signature-256": `sha256=${createHmac("sha256", by).update(body).digest("hex")}` } })).status;
    assert.notEqual(await calls("one", "a guess"), 200);
    assert.equal(await calls("two", secret), 200);
    await ada.reload();
    await hook.locator("summary").click();
    assert.deepEqual(await hook.locator("[data-delivery]").evaluateAll((all) => all.map((one) => one.dataset.delivery)), ["done", "refused"]);
    assert.ok(await ada.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing is wider than a phone");
    await shot("hooks-2-came-phone");
    await ada.setViewportSize({ width: 1280, height: 900 });
    await shot("hooks-3-came");
  });

  await run();

  assert.deepEqual(ada.failures, [], "no page threw");
} catch (error) {
  if (shots) console.error(`see ${await up.record(shots, error)}`);
  throw error;
} finally {
  await up.stop();
  await new Promise((done) => service.close(done));
}
