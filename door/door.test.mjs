// What the door does with a program that asks wrongly, and with what it handed out once that is over. The node, the gateway and the
// connector are stand-ins here; the whole of it, with a person who says yes, is `e2e/allow.mjs`, and what a key's record lets
// the door do is in `system/quicksilver.test.mjs`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createTlsServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setDefaultCACertificates } from "node:tls";
import { clientAt } from "./clients.mjs";
import { startDoor } from "./door.mjs";
import { seals } from "./seals.mjs";

const SHELL = "https://app.quicksilver.test";
const ADDRESS = "https://mcp.quicksilver.test/mcp";
const ISSUER = "https://mcp.quicksilver.test";
const BACK = "https://agent.example/callback";

const seal = seals(randomBytes(32).toString("hex"));
const keyOf = (id, n) => `h.${Buffer.from(JSON.stringify({ delegation: id, n })).toString("base64url")}.s`;
const records = new Map(); // id -> { turn, live }, as the node has them
const codes = new Map(); // what the gateway gives a key for, once
const reached = []; // what the connector was sent
let made = 0;
let isDown = false;

const servers = [];
const listen = async (server) => { servers.push(server); await new Promise((done) => server.listen(0, "127.0.0.1", done)); return server.address().port; };
const standIn = async (does) => `http://127.0.0.1:${await listen(createServer(async (req, res) => {
  let body = "";
  for await (const part of req) body += part;
  const [status, said] = does(req, body);
  res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(said));
}))}`;

let dir, door, at, web;
const documents = {}; // path -> what the program at that address says of itself

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "quicksilver-door-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")], { stdio: "ignore" });
  const cert = readFileSync(join(dir, "cert.pem"), "utf8");
  setDefaultCACertificates([cert]);
  const port = await listen(createTlsServer({ key: readFileSync(join(dir, "key.pem")), cert }, (req, res) => {
    const said = documents[req.url];
    if (said?.to) return res.writeHead(302, { Location: said.to }).end();
    res.writeHead(said ? 200 : 404, { "Content-Type": "application/json" }).end(JSON.stringify(said ?? {}));
  }));
  web = `https://localhost:${port}`;
  writeFileSync(join(dir, "allow"), `localhost:${port}\n`);
  writeFileSync(join(dir, "allow-nothing"), "");

  const node = await standIn((req, body) => {
    if (isDown) return [503, {}];
    const record = records.get(/AgentKey\('([^']+)'\)\/App\.trade$/.exec(req.url)?.[1]);
    const { turn } = JSON.parse(body);
    if (!record?.live || turn > record.turn) return [422, {}];
    if (turn === record.turn) record.turn++; else record.live = false;
    return [200, { fields: { status: record.live ? "Live" : "Revoked", turn: record.turn } }];
  });
  const answer = (id) => [200, { key: keyOf(id, ++made), expiresAt: Date.now() + 30 * 86_400_000 }];
  const gateway = await standIn((req, body) => {
    if (req.url === "/auth/redeem") { const { code } = JSON.parse(body); const id = codes.get(code); codes.delete(code); return id ? answer(id) : [401, {}]; }
    const { delegation } = JSON.parse(Buffer.from(req.headers.authorization.split(".")[1], "base64url"));
    return records.get(delegation)?.live ? answer(delegation) : [401, {}];
  });
  const connector = await standIn((req, body) => {
    reached.push({ authorization: req.headers.authorization, body });
    return req.headers.authorization ? [200, { ok: true }] : [401, { error: "no key" }];
  });
  door = await startDoor({ host: "127.0.0.1", port: 0, connector, address: ADDRESS, shell: SHELL, gateway, node, token: () => "its-own", seal, clientAt: clientAt({ allow: join(dir, "allow") }) });
  at = `http://127.0.0.1:${door.port}`;
});

after(async () => {
  await door?.stop();
  for (const server of servers) server.close();
  rmSync(dir, { recursive: true, force: true });
});

const json = (path, body, headers = {}) => fetch(`${at}${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const registers = (said) => json("/register", { redirect_uris: [BACK], client_name: "Agent", ...said });
const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const client = async () => (await (await registers()).json()).client_id;

/** A program sends a browser. Answers with where that is sent on, or with the page it gets. */
async function asks(client_id, said = {}) {
  const query = new URLSearchParams(Object.entries({ response_type: "code", client_id, redirect_uri: BACK, state: "s", code_challenge: challenge, code_challenge_method: "S256", resource: ADDRESS, ...said }).filter(([, value]) => value !== undefined));
  const answer = await fetch(`${at}/authorize?${query}`, { redirect: "manual" });
  const to = answer.headers.get("location");
  return { status: answer.status, to: to && new URL(to) };
}
const sealedIn = ({ to }) => to.hash.replace(/^#allow=/, "");

/** Let a program in, to the key of the record `id`. Answers with the code that the browser takes back. */
async function letIn(client_id, id) {
  const asked = sealedIn(await asks(client_id));
  records.set(id, { turn: 0, live: true });
  codes.set(`c${id}`, id);
  const { go } = await (await json("/authorize", { asked, allow: { code: `c${id}` } }, { Origin: SHELL })).json();
  return new URL(go).searchParams.get("code");
}
async function token(said) {
  const answer = await fetch(`${at}/token`, { method: "POST", body: new URLSearchParams({ resource: ADDRESS, ...said }) });
  return { status: answer.status, ...(await answer.json()) };
}
const trades = (client_id, code, said = {}) => token({ grant_type: "authorization_code", client_id, code, redirect_uri: BACK, code_verifier: verifier, ...said });
const renews = (client_id, refresh_token, said = {}) => token({ grant_type: "refresh_token", client_id, refresh_token, ...said });
const calls = (bearer) => fetch(`${at}/mcp`, { method: "POST", headers: bearer ? { Authorization: `Bearer ${bearer}` } : {}, body: "{}" });
const refusedAs = async (error, answer) => { const said = await answer; assert.equal(said.status, 400); assert.equal(said.error, error); };

test("who comes with nothing is led from the 401 to where it signs in", async () => {
  const answer = await calls();
  assert.equal(answer.status, 401);
  const about = new URL(/resource_metadata="([^"]+)"/.exec(answer.headers.get("www-authenticate"))[1]);
  assert.equal(about.origin, ISSUER);
  const resource = await (await fetch(`${at}${about.pathname}`)).json();
  assert.equal(resource.resource, ADDRESS, "which is the address as its person typed it");
  const server = await (await fetch(`${at}/.well-known/oauth-authorization-server`)).json();
  assert.equal(server.issuer, resource.authorization_servers[0]);
  for (const place of ["authorization", "token", "registration"]) assert.equal(new URL(server[`${place}_endpoint`]).origin, ISSUER);
});

test("an agent with a key of its person's goes on as it came", async () => {
  assert.equal((await calls("a-key")).status, 200);
  assert.equal(reached.at(-1).authorization, "Bearer a-key");
});

test("a program is let in, and its token is the key at the connector and nothing anywhere else", async () => {
  const id = await client();
  const asked = await asks(id);
  assert.equal(asked.to.origin, SHELL);
  const who = await (await json("/authorize", { asked: sealedIn(asked) }, { Origin: SHELL })).json();
  assert.deepEqual(who, { name: "Agent", to: "agent.example", local: false });
  const said = await trades(id, await letIn(id, "one"));
  assert.equal(said.status, 200);
  assert.equal((await calls(said.access_token)).status, 200);
  assert.match(reached.at(-1).authorization, /^Bearer h\./);
  for (const sealed of [said.access_token, said.refresh_token]) assert.ok(!sealed.includes(keyOf("one", made).split(".")[1]));
  assert.equal((await calls(said.refresh_token)).status, 401, "a refresh token opens nothing");
});

test("only the shell's own page may ask the door from a browser", async () => {
  assert.equal((await json("/authorize", {}, { Origin: SHELL })).headers.get("access-control-allow-origin"), SHELL);
  assert.equal((await json("/authorize", {}, { Origin: "https://elsewhere.example" })).headers.get("access-control-allow-origin"), null);
});

test("an answer goes only where the program said before", async () => {
  const id = await client();
  for (const redirect_uri of ["https://elsewhere.example/callback", `${BACK}/more`, `${BACK}?x=1`, "https://agent.example:444/callback"]) {
    assert.deepEqual(await asks(id, { redirect_uri }), { status: 400, to: null });
  }
  for (const uri of ["http://agent.example/callback", "javascript:alert(1)", "data:text/html,x", "https://a@agent.example/", `${BACK}#x`, "callback"]) assert.equal((await registers({ redirect_uris: [uri] })).status, 400, uri);
  // A program on the device takes the port that is free, and its path is its own.
  const local = (await (await registers({ redirect_uris: ["http://127.0.0.1:1/callback"] })).json()).client_id;
  assert.equal((await asks(local, { redirect_uri: "http://127.0.0.1:4567/callback" })).status, 302);
  assert.equal((await asks(local, { redirect_uri: "http://127.0.0.1:4567/other" })).to, null);
  assert.equal((await asks("nobody")).to, null);
});

test("what is asked wrongly is answered to the program, and says whose the answer is", async () => {
  const id = await client();
  for (const [said, error] of [[{ resource: "https://elsewhere.example/mcp" }, "invalid_target"], [{ code_challenge: undefined }, "invalid_request"], [{ code_challenge_method: "plain" }, "invalid_request"], [{ response_type: "token" }, "unsupported_response_type"]]) {
    const { to } = await asks(id, said);
    assert.equal(to.origin + to.pathname, BACK);
    assert.equal(to.searchParams.get("error"), error);
    assert.equal(to.searchParams.get("iss"), ISSUER);
    assert.equal(to.searchParams.get("state"), "s");
  }
});

test("a code is good once, for the program that asked, with its verifier, and for this address", async () => {
  const [id, other] = [await client(), await client()];
  const code = await letIn(id, "two");
  await refusedAs("invalid_grant", trades(other, code));
  await refusedAs("invalid_grant", trades(id, code, { code_verifier: randomBytes(32).toString("base64url") }));
  await refusedAs("invalid_grant", trades(id, code, { redirect_uri: "https://agent.example/other" }));
  await refusedAs("invalid_target", trades(id, code, { resource: "https://elsewhere.example/mcp" }));
  assert.equal((await trades(id, code)).status, 200);
  await refusedAs("invalid_grant", trades(id, code));
});

test("a refresh token is good once, and one that comes again ends it for both", async () => {
  const id = await client();
  const first = await trades(id, await letIn(id, "three"));
  await refusedAs("invalid_grant", renews(await client(), first.refresh_token));
  const second = await renews(id, first.refresh_token);
  assert.equal(second.status, 200);
  assert.notEqual(second.refresh_token, first.refresh_token);
  await refusedAs("invalid_grant", renews(id, first.refresh_token));
  await refusedAs("invalid_grant", renews(id, second.refresh_token));
});

test("once its person took it back, there is no next token", async () => {
  const id = await client();
  const said = await trades(id, await letIn(id, "four"));
  records.get("four").live = false;
  await refusedAs("invalid_grant", renews(id, said.refresh_token));
});

test("a node that does not answer ends nothing, and the program may ask again", async () => {
  const id = await client();
  const said = await trades(id, await letIn(id, "five"));
  isDown = true;
  const answer = await renews(id, said.refresh_token);
  isDown = false;
  assert.equal(answer.status, 503);
  assert.equal((await renews(id, said.refresh_token)).status, 200);
});

test("a token that has run out, or is for another address, does not reach the connector", async () => {
  const before = reached.length;
  const key = keyOf("one", 0);
  for (const bad of [seal.put("access", { key, at: ADDRESS }, 60, Date.now() - 61_000), seal.put("access", { key, at: "https://elsewhere.example/mcp" }, 60), seals(randomBytes(32).toString("hex")).put("access", { key, at: ADDRESS }, 60), "qs-access.x"]) {
    const answer = await calls(bad);
    assert.equal(answer.status, 401);
    assert.match(answer.headers.get("www-authenticate"), /invalid_token/);
  }
  assert.equal(reached.length, before);
});

test("a question that is older than an hour is answered as over", async () => {
  const old = seal.put("asked", { client: "x", name: "", redirect: BACK, state: null }, 60, Date.now() - 61_000);
  assert.equal((await json("/authorize", { asked: old, allow: false })).status, 410);
});

test("a program that is known by an address says there who it is", async () => {
  const id = `${web}/client.json`;
  const say = (path, said) => { documents[path] = { client_id: `${web}${path}`, client_name: "Its name", redirect_uris: [BACK], ...said }; return `${web}${path}`; };
  say("/client.json");
  const { to } = await asks(id);
  assert.equal(to.origin, SHELL);
  assert.equal((await (await json("/authorize", { asked: sealedIn({ to }) })).json()).name, "Its name");
  assert.equal((await trades(id, await letIn(id, "six"))).status, 200);
  assert.equal((await asks(say("/both.json", { token_endpoint_auth_method: "private_key_jwt", token_endpoint_auth_methods_supported: ["none", "private_key_jwt"] }))).status, 302);

  const refused = [say("/other.json", { client_id: id }), say("/insists.json", { token_endpoint_auth_method: "private_key_jwt" }), say("/nowhere.json", { redirect_uris: [] }), `${web}/missing.json`, `${web}/`, id.replace("https:", "http:")];
  documents["/moved.json"] = { to: id };
  for (const one of [...refused, `${web}/moved.json`]) assert.deepEqual(await asks(one), { status: 400, to: null }, one);
});

test("the address of a program is held to what may be reached", async () => {
  await assert.rejects(clientAt({ allow: join(dir, "allow-nothing") })(`${web}/client.json`), { code: "invalid_client" });
});
