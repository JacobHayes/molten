// Who this browser is signed in as, and the short-lived tokens it asks the node with.
//
// The gateway keeps the sign-in itself in a cookie that no script reads. What is here lasts minutes and stays in
// memory: a token that says who the person is, for Molten's own automaton, and for each app one that carries
// their role in the app's forge and counts for that app alone.

/** How long before its end a token is no longer handed out. */
const MARGIN_MS = 30_000;

async function post(path, body) {
  const answer = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const said = await answer.json().catch(() => ({}));
  if (!answer.ok) throw Object.assign(new Error(said.error ?? `${path} answered ${answer.status}`), { status: answer.status, said });
  return said;
}

export class Session {
  subject = null;
  #identity = null; // { token, expiresAt }
  #roles = new Map(); // app -> Promise<{ token, role, forge, expiresAt }>

  /** Sign in as whoever this browser was, or as somebody new. */
  async start() {
    await this.#refresh();
    return this.subject;
  }

  async #refresh() {
    const said = await post("/auth/session");
    this.subject = said.subject;
    this.#identity = said;
    return said;
  }

  /** Become whoever a device link was made by. */
  async useDeviceLink(id, code) {
    const said = await post("/auth/device", { id, code });
    this.subject = said.subject;
    this.#identity = said;
    this.#roles.clear();
  }

  /** A key for an agent of this person's own, for these apps of a forge. The gateway says it once. */
  agentKey(key, forge, apps, agent) {
    return post("/auth/key", { key, place: forge, apps, agent });
  }

  async leave() {
    await post("/auth/leave");
  }

  async identity() {
    const held = this.#identity;
    if (held && held.expiresAt - Date.now() >= MARGIN_MS) return held.token;
    return (await this.#refresh()).token;
  }

  /** The viewer's role in an app and the token that carries it. A role that was lost is found out here. */
  async role(app) {
    const held = await this.#roles.get(app)?.catch(() => null);
    if (held && held.expiresAt - Date.now() >= MARGIN_MS) return held;
    const asked = post("/auth/token", { app });
    this.#roles.set(app, asked);
    return asked;
  }

  /** The token to ask about `app` with. Molten's own automaton reads who is asking from its records, not from a role. */
  async tokenFor(app) {
    return app === "molten_system" ? this.identity() : (await this.role(app)).token;
  }

  /** Have the next call ask the gateway again, after the node said a token has ended. */
  forget(app) {
    if (app === "molten_system") this.#identity = null;
    else this.#roles.delete(app);
  }
}
