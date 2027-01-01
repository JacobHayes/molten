// A program of somebody's own that has no key signs in at the address for agents (door/door.mjs): MCP's own client finds out where,
// writes itself down, sends its person's browser to the shell, and then uses the forge with what it got.
//
//   Ada owns the server and lets one in for the apps that are there, sees it in Settings and takes it back. Bo is no admin:
//   his asks for the whole forge, which Ada has to approve. Somebody new makes a forge on the way, and one says no.
//
// The programs run in this script. What a door does with a program that asks wrongly is in `door/door.test.mjs`.
//
// QUICKSILVER_E2E_SHOTS=<folder> keeps pictures of the screens it passes.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { join } from "node:path";
import { auth, UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { cases } from "./cases.mjs";
import { invite, open, start, until, withKeys } from "./lib.mjs";

// The address for people and that for agents have names of their own, as behind a proxy, and a passkey needs one that is a name.
const port = Number(process.env.QUICKSILVER_E2E_PORT ?? 18054);
process.env.QUICKSILVER_URL = `http://localhost:${port}`;
process.env.QUICKSILVER_MCP_URL = `http://127.0.0.1:${port + 2}/mcp`;
const quicksilver = await start(port);
const { stack, person, stop } = quicksilver;
const address = new URL(stack.url.mcp);
const shot = (page, name) => process.env.QUICKSILVER_E2E_SHOTS && page.screenshot({ path: join(process.env.QUICKSILVER_E2E_SHOTS, `${name}.png`), fullPage: true });

/** A program on this device, which waits at a port of its own for the browser to come back. */
async function program(name) {
  let back = null;
  const server = createServer((req, res) => {
    const { pathname, searchParams } = new URL(req.url, "http://127.0.0.1");
    res.writeHead(200, { "Content-Type": "text/html" }).end("<title>Back</title><h1>Back in the program</h1>");
    if (pathname === "/callback") back = Object.fromEntries(searchParams);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const kept = {};
  const provider = {
    redirectUrl: `http://127.0.0.1:${server.address().port}/callback`,
    get clientMetadata() { return { client_name: name, redirect_uris: [this.redirectUrl], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }; },
    state: () => `state of ${name}`,
    clientInformation: () => kept.client, saveClientInformation: (said) => { kept.client = said; },
    tokens: () => kept.tokens, saveTokens: (said) => { kept.tokens = said; },
    redirectToAuthorization: (url) => { kept.go = url.href; },
    saveCodeVerifier: (said) => { kept.verifier = said; }, codeVerifier: () => kept.verifier,
    invalidateCredentials: (what) => { if (what === "tokens" || what === "all") delete kept.tokens; },
  };
  const came = () => until("the browser coming back", () => back);
  const connected = async () => {
    const client = new Client({ name, version: "1" });
    await client.connect(new StreamableHTTPClientTransport(address, { authProvider: provider }));
    return client;
  };
  return {
    kept, came, connected, stop: () => server.close(),
    /** It knows the address alone. Answers with where its person's browser is to go. */
    async asks() {
      await assert.rejects(connected(), UnauthorizedError);
      return kept.go;
    },
    /** What the browser brought back is traded for tokens. */
    async goesOn() {
      const said = await came();
      assert.equal(said.state, `state of ${name}`);
      assert.equal(said.iss, address.origin, "an answer says whose it is");
      assert.ok(said.code, "there is a code");
      assert.equal(await auth(provider, { serverUrl: address, authorizationCode: said.code }), "AUTHORIZED");
      return connected();
    },
    renews: async () => { const was = kept.tokens; const now = await auth(provider, { serverUrl: address }); assert.notEqual(kept.tokens.access_token, was.access_token); return now; },
  };
}

const ask = (page) => page.locator("main.card-screen", { has: page.locator("[data-allow]") });
const say = (page, yes) => page.locator(`[data-allow="${yes ? "yes" : "no"}"]`).click();
const listed = (page, name) => page.locator("[data-connect] [data-key]", { hasText: name });
/** A call that goes all the way to the node, as whoever the program works for. */
async function uses(client) {
  const answer = await client.callTool({ name: "whoami", arguments: {} });
  const said = answer.content.map((one) => one.text).join("\n");
  assert.notEqual(answer.isError, true, said);
  return said;
}

const { base, part, then, run } = cases();
const programs = [];
const made = async (name) => { const one = await program(name); programs.push(one); return one; };

try {
  let ada, bo, desk, client;

  base("Ada owns the server, and Bo is in her forge", async () => {
    ada = await person();
    await ada.goto(stack.ownerLink);
    await ada.getByLabel("Your name").fill("Ada");
    await ada.getByLabel("Your first forge").fill("Hayes house");
    await ada.getByRole("button", { name: "Set up" }).click();
    await ada.locator("main.home").waitFor();
    bo = await person({ viewport: { width: 390, height: 844 }, colorScheme: "dark" });
    await bo.goto(await invite(ada, "participant"));
    await bo.getByLabel("Your name").fill("Bo");
    await bo.getByRole("button", { name: "Join" }).click();
    await bo.locator("main.home").waitFor();
  });

  part("a program that knows the address alone is let in, and uses the forge as Ada", async () => {
    desk = await made("Desk helper");
    const page = await ada.context().newPage();
    await page.goto(await desk.asks());
    await ask(page).waitFor();
    await shot(page, "allow");
    await say(page, true);
    client = await desk.goesOn();
    await page.getByRole("heading", { name: "Back in the program" }).waitFor();
    assert.ok((await client.listTools()).tools.length > 0);
    assert.match(await uses(client), /agent/, "it uses what is in the forge");
    assert.ok(!JSON.stringify(desk.kept).includes("eyJ"), "the program never has the key itself");
    await page.close();
  });

  then("it goes on with a new token when the old one is over", async () => {
    await desk.renews();
    client = await desk.connected();
    await uses(client);
  });

  then("it is listed in Settings, and is out once Ada takes it back", async () => {
    await open(ada, "settings");
    await listed(ada, "Desk helper").waitFor();
    await listed(ada, "Desk helper").scrollIntoViewIfNeeded();
    await shot(ada, "allow-settings");
    await listed(ada, "Desk helper").getByRole("button", { name: "Take back" }).click();
    await listed(ada, "Desk helper").waitFor({ state: "detached" });
    desk.kept.go = null;
    await until("the program being out", async () => client.callTool({ name: "whoami", arguments: {} }).then(() => false, (error) => error instanceof UnauthorizedError));
    assert.ok(desk.kept.go, "its client asks its person again, by itself");
  });

  part("one for the whole forge waits for an admin", async () => {
    const wide = await made("Bo's builder");
    await bo.goto(await wide.asks());
    await ask(bo).getByRole("checkbox").check();
    await shot(bo, "allow-phone");
    await say(bo, true);
    await bo.getByRole("heading", { name: "Waiting for an admin" }).waitFor();
    await open(ada, "manage", "people");
    await ada.getByRole("button", { name: "Approve Bo's builder" }).click();
    const its = await wide.goesOn();
    await uses(its);
  });

  part("an admin who says no to it leaves the program outside, and no key behind", async () => {
    const wide = await made("Bo's other builder");
    await bo.goto(await wide.asks());
    await ask(bo).getByRole("checkbox").check();
    await say(bo, true);
    await bo.getByRole("heading", { name: "Waiting for an admin" }).waitFor();
    await open(ada, "manage", "people");
    await ada.getByRole("button", { name: "Decline Bo's other builder" }).click();
    await bo.getByRole("alert").waitFor();
    await bo.goto(`${new URL(ada.url()).origin}/apps/quicksilver/ui/`);
    await bo.locator("main.home").waitFor();
    await open(bo, "settings");
    await bo.locator("[data-connect]").waitFor();
    assert.equal(await listed(bo, "Bo's other builder").count(), 0);
  });

  let keys;
  part("somebody new signs up on the way, and is asked then", async () => {
    await open(ada, "settings");
    await ada.getByLabel("How many more people may sign up").fill("1");
    await ada.getByLabel("How many more people may sign up").press("Tab");
    const theirs = await made("Cy's helper");
    const cy = await person();
    const device = await withKeys(cy);
    await cy.goto(await theirs.asks());
    await cy.locator('[data-sign-up="passkey"]').waitFor();
    await shot(cy, "allow-signed-out");
    assert.equal(await cy.locator("[data-allow]").count(), 0);
    await cy.getByLabel("Your name").fill("Cy");
    await cy.getByLabel("What to call your forge").fill("Cy's");
    await cy.locator('[data-sign-up="passkey"]').click();
    await say(cy, true);
    await uses(await theirs.goesOn());
    keys = await device.all();
  });

  then("and signs in on the way in another browser", async () => {
    const theirs = await made("Cy's second helper");
    const cy = await person();
    await withKeys(cy, keys);
    await cy.goto(await theirs.asks());
    await cy.locator('[data-sign-in="passkey"]').click();
    await say(cy, true);
    await uses(await theirs.goesOn());
  });

  part("a program that is told no hears so", async () => {
    const no = await made("Stranger");
    const page = await ada.context().newPage();
    await page.goto(await no.asks());
    await say(page, false);
    const said = await no.came();
    assert.equal(said.error, "access_denied");
    assert.equal(said.code, undefined);
    await open(ada, "settings");
    assert.equal(await listed(ada, "Stranger").count(), 0);
  });

  await run();

  for (const page of [ada, bo].filter(Boolean)) assert.deepEqual(page.failures, []);
  console.log("allow: all of it works");
} finally {
  for (const one of programs) one.stop();
  await stop();
}
