// An OpenAI of our own for the checks: it signs somebody in who says yes at once, registers a client, gives tokens,
// signs ID tokens, and answers on what it gave.
import { createHash, createSign, generateKeyPairSync } from "node:crypto";
import { bodyOf, serve } from "./testing.mjs";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const b64 = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

export function idToken(claims, key = privateKey) {
  const head = `${b64({ alg: "RS256", kid: "k1" })}.${b64(claims)}`;
  return `${head}.${createSign("RSA-SHA256").update(head).sign(key).toString("base64url")}`;
}

/**
 * It takes the code `code-1`, and its tokens count up with each refresh. `tweak` changes the ID token's claims, and
 * `lasts` is how long an access token is good for, in seconds. `seen` has what it was sent.
 */
export async function fakeOpenAI({ tweak = (claims) => claims, scope = "openid offline_access resource.invoke chatgpt.tokens.use.direct", lasts = 3600 } = {}) {
  const seen = { tokenForms: [], responses: [], authorized: [] };
  let round = 0;
  let nonce = null;
  let challenge = null;
  const server = await serve(async (request, response) => {
    const json = (status, body) => { response.writeHead(status, { "Content-Type": "application/json" }); response.end(JSON.stringify(body)); };
    const at = new URL(request.url, "http://fake");
    if (at.pathname === "/authorize") {
      const asked = Object.fromEntries(at.searchParams);
      seen.authorized.push(asked);
      nonce = asked.nonce;
      challenge = asked.code_challenge;
      const back = new URLSearchParams({ code: "code-1", state: asked.state, ...(asked.client_id === "dynamic_agent_client" ? { client_id: "oaiapp_1" } : {}) });
      return response.writeHead(302, { Location: `${asked.redirect_uri}?${back}` }).end();
    }
    if (at.pathname === "/jwks") return json(200, { keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256" }] });
    if (at.pathname === "/token") {
      let raw = "";
      for await (const chunk of request) raw += chunk;
      const form = Object.fromEntries(new URLSearchParams(raw));
      seen.tokenForms.push(form);
      if (form.grant_type === "authorization_code" && (form.code !== "code-1" || (challenge && createHash("sha256").update(form.code_verifier).digest("base64url") !== challenge))) return json(400, { error: "invalid_grant" });
      if (form.grant_type === "refresh_token" && form.refresh_token !== `refresh-${round}`) return json(400, { error: "invalid_grant" });
      round++;
      const claims = tweak({ iss: endpoints.issuer, aud: form.client_id, sub: "person-1", email: "p@example.com", nonce, exp: Math.floor(Date.now() / 1000) + 600 });
      return json(200, { access_token: `access-${round}`, refresh_token: `refresh-${round}`, id_token: idToken(claims), token_type: "Bearer", expires_in: lasts, scope });
    }
    if (at.pathname.startsWith("/v1/") && !(Number(/^Bearer access-(\d+)$/.exec(request.headers.authorization)?.[1]) <= round)) return json(401, { error: { code: "invalid_api_key", message: "that is no token of now" } });
    if (at.pathname === "/v1/models") return json(200, { models: [{ slug: "plan-large", display_name: "Plan Large", visibility: "list" }, { slug: "plan-small", display_name: "Plan Small", visibility: "list" }, { slug: "plan-hidden", display_name: "Hidden", visibility: "hide" }] });
    if (at.pathname === "/v1/responses") {
      const body = await bodyOf(request);
      seen.responses.push({ authorization: request.headers.authorization, body });
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.end(`data: ${JSON.stringify({ type: "response.output_text.delta", delta: "ok" })}\n\ndata: ${JSON.stringify({ type: "response.completed", response: { usage: {} } })}\n\n`);
      return;
    }
    json(404, {});
  });
  const endpoints = { issuer: server.url, authorize: `${server.url}/authorize`, token: `${server.url}/token`, jwks: `${server.url}/jwks` };
  return { ...server, endpoints, seen, sawNonce: (value) => { nonce = value; } };
}
