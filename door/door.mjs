// Where agents from outside come in: `/mcp`, in front of the MCP connector, and the sign-in for a program that has no key.
//
// An agent with a key of its person's sends that, and it goes on to the connector as it came. A program that has none is told
// where to sign in, as MCP's authorization spec has it (OAuth 2.1 with PKCE, RFC 9728, 8414, 8707 and 9207). Its person then says yes on a
// screen of the shell (`shell/js/allow.js`), which makes the same key as Settings does: an `AgentKey` record, listed there and
// ended there. The program never has that key. It has tokens that are good here alone, with the key sealed in them, and the door
// puts the key in their place.
//
// Nothing is kept here but what programs say of themselves, for an hour. Which turn a program's refresh token is good for is on the
// key's record (`AgentKey.trade`), so a door that is started again, or a second one, knows as much.
import { createHash, randomBytes } from "node:crypto";
import { Agent, createServer, request } from "node:http";
import { OWN_AT_NODE } from "../system/address.mjs";
import { isListed, isLocal, Refused, registered } from "./clients.mjs";

const ASKED_SECS = 60 * 60;
const CODE_SECS = 10 * 60; // as long as the gateway keeps a key for whoever brings its code
const TOKEN_SECS = 60 * 60;
const BODY_MOST = 64 * 1024;

/** What is about one connection, and not about what is sent over it. */
const HOPS = new Set(["connection", "keep-alive", "proxy-connection", "te", "trailer", "upgrade", "host", "expect"]);

const bodyOf = async (req) => {
  const parts = [];
  let size = 0;
  for await (const part of req) { size += part.length; if (size > BODY_MOST) throw new Refused("invalid_request", "that is too long"); parts.push(part); }
  return Buffer.concat(parts).toString();
};
const jsonOf = async (req) => { try { const said = JSON.parse(await bodyOf(req)); if (said && typeof said === "object") return said; } catch (error) { if (error instanceof Refused) throw error; } throw new Refused("invalid_request", "the body is not a JSON object"); };
const escaped = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Where an answer goes, for a person to go by. */
function whither(redirect) {
  const url = new URL(redirect);
  return isLocal(url) ? { to: "this device", local: true } : url.protocol === "https:" ? { to: url.host, local: false } : { to: `${url.protocol}//`, local: true };
}

/**
 * `address` is what agents from outside are told, which ends in `/mcp`, and `shell` the address that people open. `token()` is the
 * door's own at the node, and `seal` and `clientAt` are those of the files beside this.
 */
export async function startDoor({ host, port, connector, address, shell, gateway, node, token, seal, clientAt, log = () => {} }) {
  const issuer = address.replace(/\/mcp\/?$/, "");
  const people = new URL(shell).origin;
  const about = `${issuer}/.well-known/oauth-protected-resource/mcp`;
  const upstream = new Agent({ keepAlive: true, timeout: 30_000 });
  const plain = (url) => (URL.canParse(url) ? new URL(url).href.replace(/\/$/, "") : null);

  const send = (res, status, said, headers = {}) => res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers }).end(JSON.stringify(said));
  const challenge = (hadOne) => `Bearer resource_metadata="${about}"${hadOne ? ', error="invalid_token"' : ""}`;
  /** A program may name what it wants a token for, and there is one thing here. */
  const isOurs = (resource) => resource === null || plain(resource) === plain(address) || plain(resource) === plain(issuer);

  const clientOf = (id) => {
    const own = seal.open("client", id);
    if (own) return own;
    if (!id) throw new Refused("invalid_client", "no program is named");
    return clientAt(id);
  };

  /** Where the browser goes with an answer. Every answer says whose it is (RFC 9207). */
  function answerAt({ redirect, state }, said) {
    const url = new URL(redirect);
    for (const [name, value] of Object.entries({ ...said, ...(state !== null && { state }), iss: issuer })) url.searchParams.set(name, value);
    return url.href;
  }

  // ---- Asking to be let in

  /** A program sent its person's browser here. What it asks for is sealed, and the browser takes it to the shell. */
  async function asks(query, res) {
    const one = (name) => query.get(name);
    let asked;
    try {
      for (const name of ["client_id", "redirect_uri", "state", "code_challenge", "resource"]) if (query.getAll(name).length > 1) throw new Refused("invalid_request", `it says ${name} twice`);
      const client = await clientOf(one("client_id"));
      const redirect = one("redirect_uri") ?? (client.redirects.length === 1 ? client.redirects[0] : "");
      if (!isListed(client.redirects, redirect)) throw new Refused("invalid_request", "it asked for the answer to go somewhere that it did not say was its own");
      asked = { client: one("client_id"), name: client.name, redirect, state: one("state") };
    } catch (error) {
      // There is no address yet that an answer may go to, so the person reads it.
      if (!(error instanceof Refused)) throw error;
      return res.writeHead(400, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" })
        .end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>Quicksilver</title><body style="font:1rem/1.5 system-ui;max-width:34rem;margin:15vh auto;padding:0 1rem"><h1 style="font-size:1.25rem">This program cannot be let in</h1><p>It did not ask the way Quicksilver needs it to: ${escaped(error.message)}.</p>`);
    }
    const wrong = one("response_type") !== "code" ? ["unsupported_response_type", "Quicksilver answers with a code"]
      : !/^[\w-]{43}$/.test(one("code_challenge") ?? "") || one("code_challenge_method") !== "S256" ? ["invalid_request", "PKCE with S256 is needed"]
      : !isOurs(one("resource")) ? ["invalid_target", `the resource here is ${address}`]
      : (asked.state?.length ?? 0) > 2000 ? ["invalid_request", "state is too long"] : null;
    const to = wrong ? answerAt(asked, { error: wrong[0], error_description: wrong[1] })
      // `index.html` by its name stays in this browser where a phone has the Quicksilver app.
      : `${people}/apps/quicksilver/ui/index.html#allow=${seal.put("asked", { ...asked, challenge: one("code_challenge") }, ASKED_SECS)}`;
    res.writeHead(302, { Location: to, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }).end();
  }

  /**
   * The shell asks what was asked for, and says what the person answered: `{ asked }`, and `allow` with the
   * code that the gateway gives the key for, or `allow: false`.
   */
  async function answered(req, res) {
    const { asked: sealed, allow } = await jsonOf(req);
    const asked = seal.open("asked", sealed);
    if (!asked) return send(res, 410, { error: "expired" });
    if (allow === undefined) return send(res, 200, { name: asked.name, ...whither(asked.redirect) });
    if (allow === false) return send(res, 200, { go: answerAt(asked, { error: "access_denied" }) });
    if (typeof allow?.code !== "string" || !/^\w{1,64}$/.test(allow.code)) throw new Refused("invalid_request", "allow has the `code`");
    send(res, 200, { go: answerAt(asked, { code: seal.put("code", { take: allow.code, client: asked.client, redirect: asked.redirect, challenge: asked.challenge }, CODE_SECS) }) });
  }

  // ---- Tokens

  const over = (why) => new Refused("invalid_grant", why);

  /** The record of a key, as the gateway wrote it in the key itself, so that nobody can name another's. */
  const recordOf = (key) => JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString()).delegation;

  /** Use up a turn of a key's record. Answers with the one that comes next. */
  async function trade(key, turn) {
    const answer = await fetch(`${node}${OWN_AT_NODE}/AgentKey('${recordOf(key)}')/App.trade`, {
      method: "POST", headers: { Authorization: `Bearer ${token()}`, "Idempotency-Key": randomBytes(12).toString("hex") }, body: JSON.stringify({ turn }), signal: AbortSignal.timeout(8000),
    });
    const said = await answer.json().catch(() => null);
    if (answer.status >= 500 || answer.status === 401 || answer.status === 403) throw new Error(`the node answered ${answer.status} to a trade`);
    if (!answer.ok || said?.fields?.status !== "Live") throw over("this was used already, or its person took it back");
    return said.fields.turn;
  }

  async function fromGateway(path, headers, body) {
    const answer = await fetch(`${gateway}/auth/${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
    const said = await answer.json().catch(() => null);
    if (answer.status === 401 || answer.status === 404) throw over("this has ended, or its person took it back");
    if (!answer.ok || typeof said?.key !== "string") throw new Error(`the gateway answered ${answer.status} to ${path}`);
    return said;
  }

  async function tokens(req, res) {
    if (!/^application\/x-www-form-urlencoded\b/i.test(req.headers["content-type"] ?? "")) throw new Refused("invalid_request", "the body is a form");
    const form = new URLSearchParams(await bodyOf(req));
    const grant = form.get("grant_type");
    if (grant !== "authorization_code" && grant !== "refresh_token") throw new Refused("unsupported_grant_type", "authorization_code and refresh_token are what there is");
    if (!isOurs(form.get("resource"))) throw new Refused("invalid_target", `the resource here is ${address}`);
    const isFirst = grant === "authorization_code";
    const had = seal.open(isFirst ? "code" : "refresh", form.get(isFirst ? "code" : "refresh_token"));
    if (!had || had.client !== form.get("client_id")) throw over("this was given to nobody, to another program, or has run out");
    if (isFirst) {
      if (form.has("redirect_uri") && form.get("redirect_uri") !== had.redirect) throw over("the answer went to another address");
      if (createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url") !== had.challenge) throw over("code_verifier is not that of the code");
    }
    // The gateway gives a key for a code once. A refresh token is used up first, so that one that was copied gets no key.
    const turned = isFirst ? null : await trade(had.key, had.turn);
    const { key, expiresAt } = isFirst ? await fromGateway("redeem", {}, { code: had.take }) : await fromGateway("renew", { Authorization: `Bearer ${had.key}` }, {});
    const turn = turned ?? await trade(key, 0);
    const left = Math.floor((expiresAt - Date.now()) / 1000);
    const secs = Math.min(TOKEN_SECS, left);
    send(res, 200, {
      access_token: seal.put("access", { key, at: address }, secs), token_type: "Bearer", expires_in: secs,
      refresh_token: seal.put("refresh", { key, turn, client: had.client }, left),
    });
  }

  async function registers(req, res) {
    const said = await jsonOf(req);
    const { name, redirects } = registered(said);
    send(res, 201, {
      client_id: seal.put("client", { name, redirects }), client_id_issued_at: Math.floor(Date.now() / 1000), ...(name && { client_name: name }), redirect_uris: redirects,
      grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none",
    });
  }

  // ---- The connector behind it

  function goOn(req, res) {
    const headers = {};
    for (const [name, value] of Object.entries(req.headers)) if (!HOPS.has(name)) headers[name] = value;
    const sent = /^bearer\s+(.*)$/i.exec(req.headers.authorization ?? "")?.[1].trim();
    if (sent?.startsWith("qs-")) {
      const mine = seal.open("access", sent);
      if (mine?.at !== address) { req.resume(); return send(res, 401, { jsonrpc: "2.0", id: null, error: { code: -32001, message: "This token is not for here, or has run out." } }, { "WWW-Authenticate": challenge(true) }); }
      headers.authorization = `Bearer ${mine.key}`;
    }
    const on = request(`${connector}${req.url}`, { method: req.method, headers, agent: upstream }, (answer) => {
      const back = {};
      for (const [name, value] of Object.entries(answer.headers)) if (!HOPS.has(name)) back[name] = value;
      if (answer.statusCode === 401) back["www-authenticate"] = challenge(!!sent);
      res.writeHead(answer.statusCode, back);
      res.flushHeaders();
      answer.pipe(res);
      answer.on("error", () => res.destroy());
    });
    // A stream is held open for as long as nobody hangs up, and a tool may take as long as it needs.
    on.on("error", (error) => {
      if (res.destroyed) return;
      if (res.headersSent) return res.destroy();
      log(`the connector: ${error.message}`);
      send(res, 502, { error: "the MCP connector does not answer" });
    });
    res.on("close", () => { if (!res.writableFinished) on.destroy(); });
    req.pipe(on);
  }

  // ---- What is where

  const METADATA = {
    issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, registration_endpoint: `${issuer}/register`,
    response_types_supported: ["code"], response_modes_supported: ["query"], grant_types_supported: ["authorization_code", "refresh_token"], token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"], client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true,
  };
  const RESOURCE = { resource: address, authorization_servers: [issuer], bearer_methods_supported: ["header"], resource_name: "Quicksilver" };
  const PLACES = {
    "/.well-known/oauth-protected-resource": { GET: (_, res) => send(res, 200, RESOURCE) },
    "/.well-known/oauth-protected-resource/mcp": { GET: (_, res) => send(res, 200, RESOURCE) },
    "/.well-known/oauth-authorization-server": { GET: (_, res) => send(res, 200, METADATA) },
    "/authorize": { GET: (req, res) => asks(new URL(req.url, issuer).searchParams, res), POST: answered, OPTIONS: (_, res) => res.writeHead(204).end() },
    "/token": { POST: tokens },
    "/register": { POST: registers },
  };

  const server = createServer(async (req, res) => {
    const path = req.url.split("?")[0];
    if (path === "/mcp" || path === "/healthz") return goOn(req, res);
    const place = Object.hasOwn(PLACES, path) ? PLACES[path] : null;
    if (!place) { req.resume(); return send(res, 404, { error: "the MCP server is at /mcp" }); }
    if (path === "/authorize" && req.headers.origin === people) for (const [name, value] of [["Origin", people], ["Headers", "Content-Type"], ["Methods", "POST"]]) res.setHeader(`Access-Control-Allow-${name}`, value);
    if (!Object.hasOwn(place, req.method)) { req.resume(); return send(res, 405, { error: "this path does not take that" }, { Allow: Object.keys(place).join(", ") }); }
    try { await place[req.method](req, res); } catch (error) {
      if (error instanceof Refused) return send(res, 400, { error: error.code, error_description: error.message });
      log(`${path}: ${error.message}`);
      send(res, 503, { error: "temporarily_unavailable", error_description: "Quicksilver is not all there at the moment. Try again" }, { "Retry-After": "2" });
    }
  });
  // Longer than a proxy in front keeps a connection that it may use again, so that the proxy is the one to end it.
  server.keepAliveTimeout = 150_000;
  await new Promise((done, failed) => server.once("error", failed).listen(port, host, done));
  return { port: server.address().port, stop: () => new Promise((done) => { server.close(() => { upstream.destroy(); done(); }); server.closeAllConnections(); }) };
}
