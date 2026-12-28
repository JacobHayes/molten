// "Sign in with ChatGPT" for open-source and locally hosted apps: a person signs in at OpenAI in their browser and
// this app then calls the Responses API on their ChatGPT plan. See https://developers.openai.com/siwc/ .
//
// These are the steps, with nothing kept here: the caller stores what each step gives. OpenAI sends the browser
// back to a loopback address (http://127.0.0.1:<port>/auth/callback) only, so the sign-in has to finish on the
// machine the browser runs on.
import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import { createServer } from "node:http";

export const ENDPOINTS = {
  issuer: "https://auth.openai.com",
  authorize: "https://auth.openai.com/api/accounts/authorize",
  token: "https://auth.openai.com/api/accounts/oauth/token",
  jwks: "https://auth.openai.com/.well-known/jwks.json",
};
export const RESOURCE = "https://api.openai.com/v1";
const SCOPE = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const FIRST_CLIENT = "dynamic_agent_client";

const b64 = (bytes) => Buffer.from(bytes).toString("base64url");
const unb64 = (text) => JSON.parse(Buffer.from(text, "base64url").toString("utf8"));

/**
 * Start a sign-in. `hostId` is this installation's own id, kept for good (`urn:uuid:<uuid>`). `appName` is shown to
 * the person the first time. `credentials` are those of an earlier sign-in of the same account, if there are any.
 * Gives the `url` to send the browser to and `pending`, which `finishSignIn` needs.
 */
export function beginSignIn({ hostId, appName, redirectUri = "http://127.0.0.1:1455/auth/callback", credentials = null, endpoints = ENDPOINTS }) {
  const pending = { state: b64(randomBytes(32)), nonce: b64(randomBytes(32)), verifier: b64(randomBytes(64)), redirectUri, hostId, clientId: credentials?.clientId ?? null };
  const url = new URL(endpoints.authorize);
  const q = url.searchParams;
  q.set("client_id", pending.clientId ?? FIRST_CLIENT);
  if (!pending.clientId) q.set("agent_name_hint", appName);
  q.set("ext_agent_host_id", hostId);
  if (credentials?.idToken) q.set("id_token_hint", credentials.idToken);
  if (credentials?.email) q.set("login_hint", credentials.email);
  q.set("response_type", "code");
  q.set("redirect_uri", redirectUri);
  q.set("scope", SCOPE);
  q.set("resource", RESOURCE);
  q.set("state", pending.state);
  q.set("nonce", pending.nonce);
  q.set("code_challenge_method", "S256");
  q.set("code_challenge", b64(createHash("sha256").update(pending.verifier).digest()));
  return { url: url.toString(), pending };
}

/** Wait for the browser to come back to `redirectUri` on this machine, and give the address it came back to. */
export function awaitCallback({ redirectUri, signal }) {
  const at = new URL(redirectUri);
  return new Promise((done, failed) => {
    const server = createServer((request, response) => {
      const came = new URL(request.url, redirectUri);
      if (came.pathname !== at.pathname) { response.writeHead(404).end(); return; }
      response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end("You can close this tab and go back to the app.");
      server.close();
      done(came.toString());
    });
    server.once("error", failed).listen(Number(at.port), "127.0.0.1");
    signal?.addEventListener("abort", () => { server.close(); failed(signal.reason); }, { once: true });
  });
}

async function tokens(form, { fetch: get = fetch, endpoints }) {
  const response = await get(endpoints.token, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form) });
  const said = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(said.error_description ?? said.error ?? `OpenAI answered ${response.status}`), { code: said.error });
  return said;
}

/** The claims of an ID token whose signature, issuer, audience, expiry and nonce hold. */
async function verified(idToken, { clientId, nonce, now, fetch: get = fetch, endpoints }) {
  const [head, body, signature] = String(idToken).split(".");
  const header = unb64(head);
  const claims = unb64(body);
  const { keys = [] } = await (await get(endpoints.jwks)).json();
  const jwk = keys.find((k) => k.kid === header.kid);
  const how = { RS256: {}, ES256: { dsaEncoding: "ieee-p1363" } }[header.alg];
  if (!jwk || !how) throw new Error("the ID token is signed with a key OpenAI does not publish");
  const signed = verify("sha256", Buffer.from(`${head}.${body}`), { key: createPublicKey({ key: jwk, format: "jwk" }), ...how }, Buffer.from(signature, "base64url"));
  if (!signed) throw new Error("the ID token's signature does not hold");
  const audience = [].concat(claims.aud ?? []);
  if (claims.iss !== endpoints.issuer || !audience.includes(clientId)) throw new Error("the ID token is not from OpenAI for this app");
  if (!(claims.exp * 1000 > now)) throw new Error("the ID token has expired");
  if (nonce !== undefined && claims.nonce !== nonce) throw new Error("the ID token is not for this sign-in");
  return claims;
}

function credentialsOf(said, { clientId, hostId, claims, idToken, now }) {
  return {
    clientId, hostId,
    subject: claims.sub, email: claims.email ?? null, idToken,
    accessToken: said.access_token, refreshToken: said.refresh_token,
    expiresAt: now + (said.expires_in ?? 3600) * 1000,
    scopes: String(said.scope ?? "").split(/\s+/).filter(Boolean),
  };
}

/**
 * Finish a sign-in with the address the browser came back to (`callback`). Gives the credentials to store:
 * `{ clientId, hostId, subject, email, idToken, accessToken, refreshToken, expiresAt, scopes }`. `credentials`
 * are those the sign-in was begun with, if any: it must be the same account again.
 */
export async function finishSignIn({ pending, callback, credentials = null, fetch: get = fetch, now = Date.now(), endpoints = ENDPOINTS }) {
  const came = new URL(callback).searchParams;
  if (came.get("state") !== pending.state) throw new Error("this answer is not to the sign-in that was started");
  if (came.get("error")) throw Object.assign(new Error(came.get("error") === "access_denied" ? "the sign-in was not allowed" : `OpenAI refused the sign-in: ${came.get("error")}`), { code: came.get("error") });
  const issued = came.get("client_id");
  if (pending.clientId && issued && issued !== pending.clientId) throw new Error("the answer is for another registration than the one that was asked for");
  const clientId = pending.clientId ?? issued;
  if (!clientId || clientId === FIRST_CLIENT) throw new Error("OpenAI did not register this app, so the sign-in is not complete");
  const said = await tokens({ grant_type: "authorization_code", client_id: clientId, code: came.get("code") ?? "", code_verifier: pending.verifier, redirect_uri: pending.redirectUri, resource: RESOURCE }, { fetch: get, endpoints });
  const claims = await verified(said.id_token, { clientId, nonce: pending.nonce, now, fetch: get, endpoints });
  if (credentials && credentials.subject !== claims.sub) throw new Error("this is another account than the one that was signed in before");
  const made = credentialsOf(said, { clientId, hostId: pending.hostId, claims, idToken: said.id_token, now });
  if (!made.scopes.includes(PLAN_SCOPE)) throw new Error("this account did not allow the use of its ChatGPT plan");
  return made;
}

/**
 * New credentials from the refresh token of `credentials`. The old refresh token is spent by this, so the caller
 * stores what comes back and never runs two of these for one account at a time.
 */
export async function refresh(credentials, { fetch: get = fetch, now = Date.now(), endpoints = ENDPOINTS } = {}) {
  const said = await tokens({ grant_type: "refresh_token", client_id: credentials.clientId, refresh_token: credentials.refreshToken, resource: RESOURCE }, { fetch: get, endpoints });
  return {
    ...credentials,
    accessToken: said.access_token,
    refreshToken: said.refresh_token ?? credentials.refreshToken,
    idToken: said.id_token ?? credentials.idToken,
    expiresAt: now + (said.expires_in ?? 3600) * 1000,
    scopes: said.scope ? String(said.scope).split(/\s+/).filter(Boolean) : credentials.scopes,
  };
}

/** Whether `credentials` are due for `refresh` before they are used. */
export const stale = (credentials, now = Date.now()) => !(credentials.expiresAt - now > 120_000);
