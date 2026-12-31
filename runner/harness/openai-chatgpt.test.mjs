// The ChatGPT sign-in against an OpenAI of our own: one that registers a client, gives tokens and signs ID tokens.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { fakeOpenAI as openai, idToken } from "./fake-openai.mjs";
import { createBackend, openaiChatGPT } from "./index.mjs";
import { fakeMcp } from "./testing.mjs";

const { beginSignIn, finishSignIn, refresh } = openaiChatGPT;

/** Begin a sign-in and give what the browser would come back with after the person agreed. */
function begun(provider, more = {}) {
  const { url, pending } = beginSignIn({ hostId: "urn:uuid:host-1", appName: "Quicksilver", endpoints: provider.endpoints, ...more });
  const asked = new URL(url).searchParams;
  provider.sawNonce(asked.get("nonce"));
  const callback = (params) => `${pending.redirectUri}?${new URLSearchParams({ code: "code-1", state: asked.get("state"), ...params })}`;
  return { asked, pending, callback };
}

test("a first sign-in registers the app and gives credentials for the plan", async () => {
  const provider = await openai();
  try {
    const { asked, pending, callback } = begun(provider);
    assert.equal(asked.get("client_id"), "dynamic_agent_client");
    assert.equal(asked.get("ext_agent_host_id"), "urn:uuid:host-1");
    assert.equal(asked.get("code_challenge"), createHash("sha256").update(pending.verifier).digest("base64url"));
    assert.equal(new URL(asked.get("redirect_uri")).hostname, "127.0.0.1");
    const credentials = await finishSignIn({ pending, callback: callback({ client_id: "oaiapp_1" }), endpoints: provider.endpoints });
    assert.equal(credentials.clientId, "oaiapp_1");
    assert.equal(credentials.subject, "person-1");
    assert.equal(credentials.accessToken, "access-1");
    assert.equal(credentials.refreshToken, "refresh-1");
    assert.ok(credentials.expiresAt > Date.now());
    const form = provider.seen.tokenForms[0];
    assert.equal(form.client_id, "oaiapp_1");
    assert.equal(form.code_verifier, pending.verifier);
    assert.equal(form.redirect_uri, pending.redirectUri);
  } finally {
    await provider.close();
  }
});

test("a later sign-in uses the registered client and must be the same account", async () => {
  const provider = await openai();
  try {
    const first = begun(provider);
    const credentials = await finishSignIn({ pending: first.pending, callback: first.callback({ client_id: "oaiapp_1" }), endpoints: provider.endpoints });
    provider.seen.tokenForms.length = 0;
    const again = begun(provider, { credentials });
    assert.equal(again.asked.get("client_id"), "oaiapp_1");
    assert.equal(again.asked.get("agent_name_hint"), null);
    assert.equal(again.asked.get("id_token_hint"), credentials.idToken);
    await assert.rejects(finishSignIn({ pending: again.pending, callback: again.callback({ client_id: "oaiapp_other" }), credentials, endpoints: provider.endpoints }));
    await assert.rejects(finishSignIn({ pending: again.pending, callback: again.callback({}), credentials: { ...credentials, subject: "someone-else" }, endpoints: provider.endpoints }));
  } finally {
    await provider.close();
  }
});

test("an answer that is not to this sign-in, was refused, or registers nothing gives no credentials", async () => {
  const provider = await openai();
  try {
    const { pending, callback } = begun(provider);
    const finish = (params) => finishSignIn({ pending, callback: callback(params), endpoints: provider.endpoints });
    await assert.rejects(finish({ client_id: "oaiapp_1", state: "another" }));
    await assert.rejects(finish({ error: "access_denied" }));
    await assert.rejects(finish({}));
    await assert.rejects(finish({ client_id: "oaiapp_1", code: "wrong" }));
    assert.equal(provider.seen.tokenForms.filter((f) => f.code === "code-1").length, 0);
  } finally {
    await provider.close();
  }
});

for (const [what, options] of Object.entries({
  "from another issuer": { tweak: (c) => ({ ...c, iss: "https://elsewhere.test" }) },
  "for another client": { tweak: (c) => ({ ...c, aud: "oaiapp_other" }) },
  "for another sign-in": { tweak: (c) => ({ ...c, nonce: "stale" }) },
  "that has expired": { tweak: (c) => ({ ...c, exp: 1 }) },
  "without leave to use the plan": { scope: "openid profile email" },
})) {
  test(`an ID token ${what} is not taken`, async () => {
    const provider = await openai(options);
    try {
      const { pending, callback } = begun(provider);
      await assert.rejects(finishSignIn({ pending, callback: callback({ client_id: "oaiapp_1" }), endpoints: provider.endpoints }));
    } finally {
      await provider.close();
    }
  });
}

test("an ID token signed by somebody else is not taken", async () => {
  const provider = await openai();
  const forged = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  try {
    const { pending, callback } = begun(provider);
    const real = globalThis.fetch;
    const swap = async (url, init) => {
      const response = await real(url, init);
      if (!String(url).endsWith("/token")) return response;
      const said = await response.json();
      const claims = JSON.parse(Buffer.from(said.id_token.split(".")[1], "base64url"));
      return Response.json({ ...said, id_token: idToken(claims, forged) });
    };
    await assert.rejects(finishSignIn({ pending, callback: callback({ client_id: "oaiapp_1" }), endpoints: provider.endpoints, fetch: swap }));
  } finally {
    await provider.close();
  }
});

test("refreshing gives new tokens and spends the old refresh token", async () => {
  const provider = await openai();
  try {
    const { pending, callback } = begun(provider);
    const first = await finishSignIn({ pending, callback: callback({ client_id: "oaiapp_1" }), endpoints: provider.endpoints });
    const second = await refresh(first, { endpoints: provider.endpoints });
    assert.equal(second.accessToken, "access-2");
    assert.equal(second.refreshToken, "refresh-2");
    assert.equal(second.clientId, first.clientId);
    await assert.rejects(refresh(first, { endpoints: provider.endpoints }));
  } finally {
    await provider.close();
  }
});

test("a backend on a sign-in renews it once when it is due, hands the new secret over, and calls the model with it", async () => {
  const provider = await openai();
  try {
    const { pending, callback } = begun(provider);
    const credentials = await finishSignIn({ pending, callback: callback({ client_id: "oaiapp_1" }), endpoints: provider.endpoints });
    const stored = [];
    const backend = createBackend(
      { kind: "native", api: "openai-responses", auth: "openai-chatgpt", baseUrl: `${provider.url}/v1`, model: "m", endpoints: provider.endpoints, secret: JSON.stringify({ ...credentials, expiresAt: Date.now() - 1 }) },
      { onSecret: (secret) => stored.push(JSON.parse(secret)) },
    );
    const mcp = await fakeMcp();
    const results = await Promise.all([backend.run({ prompt: "one", mcpUrl: mcp.url }), backend.run({ prompt: "two" })]).finally(() => mcp.close());
    assert.deepEqual(results.map((r) => r.text), ["ok", "ok"]);
    assert.deepEqual(stored.map((s) => s.refreshToken), ["refresh-2"]);
    assert.deepEqual(provider.seen.responses.map((r) => r.authorization), ["Bearer access-2", "Bearer access-2"]);
    // The plan's route takes tools only in a group with a name.
    const tools = provider.seen.responses.map((r) => r.body.tools).find(Boolean);
    assert.deepEqual(tools.map((t) => t.type), ["namespace"]);
    assert.deepEqual(tools[0].tools.map((t) => t.name), ["leave_note"]);
    assert.equal(provider.seen.responses[0].body.store, false);
    assert.equal(provider.seen.responses[0].body.stream, true);
  } finally {
    await provider.close();
  }
});

test("a sign-in that can no longer be renewed ends the run as an error", async () => {
  const provider = await openai();
  try {
    const backend = createBackend({ kind: "native", api: "openai-responses", auth: "openai-chatgpt", baseUrl: `${provider.url}/v1`, model: "m", endpoints: provider.endpoints, secret: JSON.stringify({ clientId: "oaiapp_1", refreshToken: "spent", expiresAt: 0 }) });
    const result = await backend.run({ prompt: "one" });
    assert.equal(result.stopReason, "error");
    assert.equal(provider.seen.responses.length, 0);
  } finally {
    await provider.close();
  }
});
