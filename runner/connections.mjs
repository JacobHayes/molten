// Which provider connection pays for a run, and what a connection may be.

/** The kinds that run a program on the machine Molten runs on. Only the install's owner makes those. */
export const ON_HOST = new Set(["claude-code", "codex", "acp"]);

/**
 * The connection for a run that `asker` asks in a forge, of all there are: the one they prefer here, else one of
 * their own for this forge, else the one that its owner lends the forge. Never somebody else's that was not lent.
 */
export function pick(connections, forge, asker) {
  // One that its owner has not signed in to yet pays for nothing.
  const live = connections.filter((c) => c.fields.status === "Live" && c.fields.forge === forge.id && ((c.fields.signing ?? "settled") === "settled" || c.fields.checked !== ""));
  const own = live.filter((c) => c.fields.owner === asker).sort((a, b) => a.fields.created - b.fields.created);
  const lent = live.find((c) => c.id === forge.fields.connection && c.fields.lent);
  return own.find((c) => c.id === forge.fields.prefers?.[asker]) ?? (forge.fields.prefers?.[asker] === lent?.id ? lent : null) ?? own[0] ?? lent ?? null;
}

/** Where the providers that Molten knows by name answer. Whoever has an account there has no say in what is answered. */
const KNOWN = new Set(["api.anthropic.com", "api.openai.com", "chatgpt.com", "openrouter.ai"]);

/**
 * Why a run of `asker` may not go to this connection, or "". Whoever is at a provider's address reads what the
 * run reads and says what its agent does, with the asker's rights. So for anybody but its owner a connection has to be
 * of somebody who is in the forge still, and go to a provider Molten knows, or be an admin's, who has every right there.
 */
export function unfit(connection, forge, asker) {
  const { owner, title, kind, settings } = connection.fields;
  if (owner === asker) return "";
  const role = forge.fields.members[owner];
  if (!role) return `The model connection "${title}" is of somebody who is no longer in this forge.`;
  if (role === "admin" || ON_HOST.has(kind)) return "";
  let host = "";
  try {
    const { baseUrl } = JSON.parse(settings || "{}");
    if (!baseUrl) return "";
    host = new URL(baseUrl).host;
  } catch { /* no address that can be told */ }
  return KNOWN.has(host) ? "" : `The model connection "${title}" goes to an address of its owner's choosing. Other people's questions go there only if its owner is an admin of the forge.`;
}

/**
 * What the harness takes for a connection record, with its secret unsealed. Throws with why it cannot be used. What goes
 * to an address that its owner chose is sent with `fetch` of `outbound.mjs`, which holds it to where a request may go.
 */
export async function open(row, { unseal, allowed, outbound }) {
  const { kind, settings, sealed } = row.fields;
  if (!allowed.has(kind)) throw new Error(`connections of the kind ${kind} are not switched on here`);
  let said;
  try { said = JSON.parse(settings || "{}"); } catch { throw new Error("the connection's settings are not JSON"); }
  if (kind === "native") {
    // A person says where the provider is and which model, and nothing about this machine.
    // `decide` and `decideModel` say who answers decide calls with this connection (`decide/index.mjs`).
    // `takes` is what they say of the files its model takes (`harness/takes.mjs`).
    const { api, auth, baseUrl, model, maxTokens, maxTurns, decide, decideModel, takes } = said;
    // What somebody signed in with goes to the provider they signed in at and to no address of their choosing.
    // `signins.mjs` puts the token in.
    if (auth === "openai-chatgpt") return { kind, api: "openai-responses", auth, model, maxTurns, decideModel, takes };
    const { judge, fetch } = outbound.within(row.fields.forge);
    // Each request is judged when it is made. This says it before one is, in words of its own.
    if (baseUrl) await judge(baseUrl);
    return { kind, fetch, api, baseUrl, model, maxTokens, maxTurns, decide, decideModel, takes, secret: unseal(sealed, row.id) || undefined };
  }
  return { ...said, kind };
}
