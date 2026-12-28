// Setting a key of an app: the one write the shell cannot make itself.
//
// An app's keys are in the node's vault. A key that is written with what it is for (`x-temper-vault-for`) is pinned:
// the node gives it to the calls that go there and to nothing else, in every version of the app. The gateway does
// not pass that header on, and a key written through it would be good for anything. So the browser seals the key to
// the runner (`SecretWrite`, as a provider connection's secret is sealed), and the runner writes it at the node
// itself, always with the header, as the agent of whoever asked. The node's policy for that app then decides, as
// it would for the person: their role has to be let `write_vault_key` there.
//
// Nothing here says, logs or keeps what a key is.

const VERSION = "x-temper-vault-version";
const FOR = "x-temper-vault-for";

/** The uses a pin names, as the node reads them: with commas between, and none that is empty. */
export const usesOf = (pin) => String(pin ?? "").split(",").map((part) => part.trim()).filter(Boolean);

/**
 * Write the key that `row` (a `SecretWrite`) asks for. Answers "" when the node holds it, pinned to what was
 * asked, and else why not, in words for whoever asked.
 */
export async function writeKey({ row, gateway, node, agents, unseal }) {
  const { asker, forge, app, key, uses } = row.fields;
  try {
    if (!node) return "This install's runner was not told where the node is, so it sets no keys.";
    const pin = usesOf(uses).join(",");
    if (!pin) return "Say where the key may be sent.";
    if (!/^[A-Za-z0-9_]{1,128}$/.test(key) || !/^[A-Za-z0-9_]{1,96}$/.test(app)) return "A key's name has letters, digits and _ only.";
    const secret = unseal(row.fields.sealed, row.id);
    const asked = await fetch(`${gateway}/auth/agent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${agents()}` },
      body: JSON.stringify({ person: asker, place: forge, apps: [app], agent: "secrets", agent_kind: "assistant" }),
    });
    const token = (await asked.json().catch(() => ({}))).token;
    if (!asked.ok || !token) return "You are not in this forge, or the app is not.";
    const at = `${node}/automatons/${app}/vault`;
    const call = async (method, path = "", headers = {}, body) => {
      const answer = await fetch(`${at}${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...headers }, body });
      return { status: answer.status, said: await answer.json().catch(() => null) };
    };
    const held = async () => {
      const list = await call("GET");
      return list.status === 200 ? { key: list.said.keys.find((k) => k.handle === key) } : { why: whyNot(list) };
    };
    for (let tries = 0; tries < 3; tries++) {
      const before = await held();
      if (before.why) return before.why;
      const sent = await call("POST", `/${key}`, { "Content-Type": "application/octet-stream", [VERSION]: String(before.key?.version ?? 0), [FOR]: pin }, secret);
      if (sent.status === 409) continue; // somebody else wrote it meanwhile
      if (sent.status !== 200) return whyNot(sent);
      // The node says what it holds the key for. One that is not pinned as asked is taken away again.
      const after = await held();
      if (after.key && after.key.for === pin) return "";
      if (after.key) await call("DELETE", `/${key}`, { [VERSION]: String(after.key.version) });
      return "The node did not pin the key to what was asked, so it was not kept.";
    }
    return "Somebody else was setting this key at the same moment. Try again.";
  } catch (error) {
    return error.cause?.code === "ECONNREFUSED" ? "The node could not be reached." : "The key could not be opened or sent. Set it again.";
  }
}

/** Why the node did not do it, in its own words where it has some. */
function whyNot({ status, said }) {
  if (status === 403) return "Your role in this app may not set its keys. Its policy has to let your role `write_vault_key`.";
  if (status === 404) return "There is no such app for you.";
  return String(said?.why ?? said?.reason ?? `The node answered ${status}.`);
}
