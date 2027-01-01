// Who this browser is signed in as, and the short-lived tokens it asks the node with.
//
// The gateway keeps the sign-in itself in a cookie that no script reads. What is here lasts minutes and stays in
// memory: a token that says who the person is, for Quicksilver's own automaton, and for each app of a forge
// one that counts for that app there alone, and one that reads all of them, to search with. None of them says a role. The node reads a person's role in an app from the list of the app's forge
// at every request, so a role that changes needs no new token, and one that is lost is refused by the node.

import { early, take } from "./built.js";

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
  /** How this browser signed in: `{ way, provider, title }`, or null for one that came by a link or is somebody new. */
  via = null;
  #identity = null; // { token, expiresAt }
  #asking = null; // Promise<{ token, expiresAt }>, while it is asked for
  #tokens = new Map(); // `<forge>/<app>` -> Promise<{ token, expiresAt }>

  /** Sign in as whoever this browser was, or as somebody new. */
  async start() {
    // Who this is may be asked of the node, which is not there for a moment while Quicksilver starts.
    const ask = (tries) => post("/auth/session").catch((error) => {
      if (!(error.status >= 500) || tries === 0) throw error;
      return new Promise((done) => setTimeout(done, 1000)).then(() => ask(tries - 1));
    });
    this.#took(await early.session ?? await ask(20));
    return this.subject;
  }

  /** Asked once, however many wait for it. */
  #refresh() {
    return this.#asking ??= post("/auth/session").then((said) => (this.subject && said.subject !== this.subject ? this.#over() : this.#took(said))).finally(() => { this.#asking = null; });
  }

  /** This browser is not who it was: they signed out everywhere, or in another tab. Nothing that is open here is for whoever it is now. */
  #over() {
    this.away();
    return new Promise(() => {}); // The page is going, and nobody is to act on an answer.
  }

  /** Open the page again as somebody that nothing is remembered of. */
  away() {
    localStorage.removeItem("quicksilver.was");
    location.reload();
  }

  #took(said) {
    this.subject = said.subject;
    this.via = said.via ?? null;
    this.#identity = said;
    return said;
  }

  /** Become whoever a device link was made by. */
  async useDeviceLink(id, code) {
    this.#took(await post("/auth/device", { id, code }));
    this.#tokens.clear();
  }

  // The other ways to sign in (`ways.js`). One that signs this browser in changes its cookie, and the page is opened again.
  offers() { return post("/auth/offers"); }
  /** Sign in as whoever Tailscale's login was added by, or with `add` make it this person's. */
  tailscale({ add = false } = {}) { return post("/auth/tailscale", { add }); }
  challenge() { return post("/auth/passkey-options"); }
  passkey(said) { return post("/auth/passkey", said); }
  drop(way) { return post("/auth/drop", { way }); }

  /**
   * A key for an agent of this person's own, for these apps of a forge. The gateway says it once.
   *
   * With `{ code: true }`, here and for the two kinds of key below, the gateway keeps the key and answers
   * `{ code, expiresAt }` instead: 16 characters that whoever brings them to `POST /auth/redeem {"code"}` gets the
   * key for (`{ key, expiresAt }`), once and within ten minutes, with no sign-in. So a command that a person
   * pastes somewhere else need not carry the key. A gateway that is started again has forgotten its codes.
   */
  agentKey(key, forge, apps, agent, { code = false } = {}) {
    return post("/auth/key", { key, tenant: forge, apps, agent, ...(code ? { as_code: true } : {}) });
  }

  /**
   * A key for every app of a forge, the ones to come included, for an agent that may build if its person may. The
   * gateway gives it only once an admin of the forge approved the key's record, and again whenever it is asked.
   */
  forgeKey(key, forge, agent, { code = false } = {}) {
    return post("/auth/key", { key, tenant: forge, agent, wide: true, agent_kind: "builder", ...(code ? { as_code: true } : {}) });
  }

  /**
   * A key for a program that works for one app from outside, as this person: an agent of the kind `worker`, held
   * to that app and to these of its moves (`<app>/<Record>.<move>`).
   */
  workerKey(key, forge, app, agent, moves, { code = false } = {}) {
    return post("/auth/key", { key, tenant: forge, apps: [app], agent, agent_kind: "worker", moves, ...(code ? { as_code: true } : {}) });
  }

  /** Sign this browser out. */
  async leave() {
    await post("/auth/leave");
    this.away();
  }

  async identity() {
    const held = this.#identity;
    if (held && held.expiresAt - Date.now() >= MARGIN_MS) return held.token;
    return (await this.#refresh()).token;
  }

  /**
   * The token to ask about an app of a forge with. The gateway gives one for an app to whoever is in its forge (403 if not),
   * and Quicksilver's own automaton, in the forge `""`, takes the token that says who the person is. With no app it is for all of the forge's, and
   * reads only.
   */
  async tokenFor(forge, app) {
    if (forge === "") return this.identity();
    const name = `${forge}/${app}`;
    const held = await this.#tokens.get(name)?.catch(() => null);
    if (held && held.expiresAt - Date.now() >= MARGIN_MS) return held.token;
    const asked = Promise.resolve(take("tokens", name)).then((said) => said ?? post("/auth/token", app === "" ? { tenant: forge, read_only: true } : { tenant: forge, app }));
    this.#tokens.set(name, asked);
    return (await asked).token;
  }

  /** Have the next call ask the gateway again, after the node said a token has ended. */
  forget(forge, app) {
    if (forge === "") this.#identity = null;
    else this.#tokens.delete(`${forge}/${app}`);
  }
}
