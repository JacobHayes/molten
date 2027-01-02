// How a person signs in: with a passkey, as who they are at Tailscale, or with a link. The gateway checks who is there
// and writes it down in a `WayIn` record of theirs; this draws what it offers and what they have (docs/signing-in.md).
//
// A passkey needs an address with a name that came over https, or this machine's own `localhost`, and is good at that
// name alone. The Quicksilver app says whether its frame makes any for this server (`quicksilverApp.passkeys`). Where it does not, this
// device's browser does it (docs/client.md).

const bytesOf = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const textOf = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const byName = !/^[\d.]+$|:/.test(location.hostname);
export const canPasskey = () => !!window.PublicKeyCredential && window.isSecureContext && byName && (!window.quicksilverApp || window.quicksilverApp.passkeys === true);
// The system said no to a passkey. In the app that may be its last word, as the browser's may not be, and nobody is told which it was.
let wasRefused = false;
/** Whether the browser of this device is to be offered for passkeys besides the app that this is open in, or in its place. */
export const inBrowser = () => (!canPasskey() || wasRefused) && byName && window.isSecureContext && !!window.quicksilverApp;

/** What this device is called, to start with. Its person may say it better. */
function thisDevice() {
  const said = navigator.userAgent;
  const system = /iPhone|iPad/.exec(said)?.[0] ?? (/Android/.test(said) ? "Android" : /Mac/.test(said) ? "Mac" : /Windows/.test(said) ? "Windows" : /Linux/.test(said) ? "Linux" : "");
  const browser = /Firefox|FxiOS/.test(said) ? "Firefox" : /Edg/.test(said) ? "Edge" : /Chrome|CriOS/.test(said) ? "Chrome" : /Safari/.test(said) ? "Safari" : "";
  return [browser, system].filter(Boolean).join(" on ") || "This device";
}

/**
 * Have the system make a passkey or sign in with one, and say in words for a person what it says when nothing came of that: `what` is "made"
 * or "used". Someone who puts the question away and a system that never asks get one and the same error, and only the time tells them apart:
 * nobody answers within a second and a half. `isAtOnce` is that the system never asked.
 */
async function askSystem(what, ask) {
  const since = Date.now();
  try { return await ask(); } catch (error) {
    if (error?.name === "InvalidStateError") throw { isThere: true, why: "This device has a passkey of yours for this Quicksilver already." };
    if (error?.name !== "NotAllowedError") throw { why: `No passkey was ${what}: ${error?.message || "the system did not say why"} (${error?.name ?? "error"})` };
    wasRefused = true;
    const isAtOnce = Date.now() - since < 1500;
    const by = window.quicksilverApp ? "this app" : "this browser";
    throw { isAtOnce, why: isAtOnce ? `No passkey was ${what}: this device refused ${by} one for ${location.hostname} without asking you.`
      : what === "made" ? "No passkey was made: it was cancelled, or took too long." : `No passkey was used: it was cancelled, or there is none for ${location.hostname} on this device.` };
  }
}

/** `Jacob Hayes (jacob@example.com)`, or the login alone where that is the name too. */
const called = ({ name, subject }) => (name && name !== subject ? `${name} (${subject})` : subject);

/** An IPv4 address, or a range of them. */
const isAddress = (text) => {
  const [address, bits, ...rest] = text.split("/");
  const parts = address.split(".");
  return rest.length === 0 && parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) < 256) && (bits === undefined || (/^\d{1,2}$/.test(bits) && Number(bits) <= 32));
};

/** `ui` is the shell's own, and `session` asks the gateway. */
export function waysIn({ h, form, attempt, state, me, render, session, getSys, readAgain, toBrowser }) {
  /** What `/auth/offers` said last: `{ passkeys, tailscale, you, seen }`. Null until it is known. */
  let offers = null;
  /** This person's ways in, as records, once they are asked for. */
  let mine = null;
  let asked = false, answered = false;

  const look = async () => {
    offers = await session.offers().catch(() => null);
    answered = true;
    render();
  };
  /** Ask once, for whichever screen needs it first. */
  const wanted = () => { if (!asked) { asked = true; look(); } };

  // The passkeys that were made or used in this browser, by whomever.
  const used = () => { try { return JSON.parse(localStorage.getItem("quicksilver.passkeys")) ?? []; } catch { return []; } };
  const use = (id) => localStorage.setItem("quicksilver.passkeys", JSON.stringify([id, ...used().filter((other) => other !== id)].slice(0, 20)));

  /** For somebody new. Whoever has a passkey on this device is not new, and most likely wants to be who they are. */
  async function firstPasskey(name) {
    try { return await makePasskey(thisDevice(), name, used()); } catch (error) {
      if (!error.isThere) throw error;
      if (confirm(`This device has a passkey for ${location.host} already. Sign in with it? Cancel makes somebody new.`)) return usePasskey().then(() => new Promise(() => {}));
      return makePasskey(thisDevice(), name);
    }
  }

  /** Make a passkey this person's, and answer with the id of its record. `name` is what a device lists it under. */
  async function makePasskey(title, name = nameHere() ?? "Quicksilver", besides = []) {
    const { challenge, host } = await session.challenge();
    const made = await askSystem("made", () => navigator.credentials.create({ publicKey: {
      challenge: bytesOf(challenge), rp: { id: host, name: "Quicksilver" },
      user: { id: new TextEncoder().encode(me()), name, displayName: name },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      excludeCredentials: (mine ?? []).filter((way) => way.fields.provider === "passkey" && way.fields.host === host).map((way) => way.fields.subject).concat(besides).map((id) => ({ type: "public-key", id: bytesOf(id) })),
      authenticatorSelection: { residentKey: "required", userVerification: "required" }, attestation: "none",
    } }));
    const said = await session.passkey({ add: true, title, client_data: textOf(made.response.clientDataJSON), auth_data: textOf(made.response.getAuthenticatorData()) });
    use(made.id);
    // Theirs from now on, and not only once the list is read again: a forge that comes next asks for no passkey.
    mine = [...(mine ?? []).filter((way) => way.id !== said.way), { id: said.way, fields: { who: me(), provider: "passkey", host, title, subject: made.id, added: Date.now() } }];
    return said.way;
  }

  async function usePasskey() {
    const { challenge, host } = await session.challenge();
    const said = await askSystem("used", () => navigator.credentials.get({ publicKey: { challenge: bytesOf(challenge), rpId: host, userVerification: "required" } }));
    await session.passkey({ id: said.id, client_data: textOf(said.response.clientDataJSON), auth_data: textOf(said.response.authenticatorData), signature: textOf(said.response.signature) });
    use(said.id);
    again();
  }

  /**
   * Do `work` with a passkey, or `elsewhere` in this device's browser if it is the app that was refused before anybody was asked. An iPhone
   * does that to an app until it has read in the server's file that the two belong together, which can be hours after either of them changed.
   */
  const orInBrowser = (work, elsewhere) => work().catch((error) => {
    if (!error.isAtOnce || !window.quicksilverApp) throw error;
    return elsewhere();
  });
  const signInElsewhere = () => window.quicksilverApp.signIn();

  /** Start over as whoever this browser is now. What the app asked of it, and a link that is for who they are, are still to be done then. */
  const again = () => {
    if (!/^#(app|claim|join|share|allow)=/.test(location.hash)) history.replaceState(null, "", location.pathname);
    location.reload();
  };

  /** What this person is called in a forge of theirs, or calls themselves who is in none. */
  const nameHere = () => state.forges.map((forge) => forge.fields.names[me()]).find(Boolean) ?? (state.name || null);

  /** `Signed in as Ada through Tailscale (ada@example.com).` */
  function signedInAs() {
    const { via } = session;
    const name = nameHere() ?? "somebody new";
    if (!via) return `Signed in as ${name}, for as long as this browser remembers you.`;
    return `Signed in as ${name} ${via.provider === "tailscale" ? `through Tailscale (${via.title})` : `with the passkey “${via.title}”`}.`;
  }

  const passkeyForm = () => form(({ title }) => orInBrowser(() => makePasskey(title.trim()), toBrowser), h("div", { class: "row" },
    h("label", { class: "grow" }, "What to call this device", h("input", { name: "title", required: true, maxlength: 60, value: thisDevice() })), h("button", { "data-add": "passkey" }, "Add a passkey")));

  const passkeysOn = () => { wanted(); return offers?.passkeys !== false; };
  /** To add a passkey from the app, where this device's browser makes it. */
  const browserButton = (props) => h("button", { type: "button", "data-add": "passkey-browser", ...props, onclick: (e) => attempt(toBrowser, e.target) }, "Add a passkey in the browser");

  return {
    /** Whether this person has nothing to sign in with again and could make it here, once both are known. */
    needed() { wanted(); return offers !== null && mine !== null && !mine.some(isOn) && offers.passkeys && (canPasskey() || inBrowser()); },
    /** Whether both were asked for and answered. */
    known() { wanted(); return answered && mine !== null; },
    /** What makes it, and `done` once it is made here. */
    add: (done = () => {}) => [canPasskey() && h("button", { type: "button", class: "primary", "data-add": "passkey", onclick: (e) => attempt(() => orInBrowser(() => makePasskey(thisDevice()).then(done), toBrowser), e.target) }, "Add a passkey"), inBrowser() && browserButton({ class: !canPasskey() && "primary" })],

    /**
     * The ways that somebody new can sign up with here, each as `{ id, words, keep }`, the one to offer first at the head.
     * `keep(name)` makes it theirs and answers with the id of its record, which `Install.sign_up` takes: nobody signs up with
     * nothing to come back with. What they added already is the only one.
     */
    toSignUp() {
      const [own] = (mine ?? []).filter(isOn);
      if (own) return [{ id: "own", words: "Make it", keep: async () => own.id }];
      const on = passkeysOn();
      const you = offers?.you;
      return [
        on && canPasskey() && { id: "passkey", words: "Sign up with a passkey", keep: (name) => orInBrowser(() => firstPasskey(name), () => {
          signInElsewhere();
          throw { why: "This device's browser makes the passkey, and brings you back here signed in." };
        }) },
        you?.linked === "nobody" && { id: "tailscale", words: `Sign up through Tailscale, as ${called(you)}`, keep: async () => (await session.tailscale({ add: true })).way },
      ].filter(Boolean);
    },
    /** Whether that is for this device's browser to do. */
    signsUpInBrowser: () => passkeysOn() && inBrowser(),
    /** Follow this person's ways in. */
    follow() {
      getSys().watch("WayIn", (rows) => {
        mine = rows.filter((way) => !way.pending && way.fields.who === me()).sort((a, b) => a.fields.added - b.fields.added);
        render();
      });
    },
    /** Those that let this person in now, as words for the end of a sentence. */
    left: () => (mine ?? []).filter(isOn).map(titleOf),
    hasPasskey: () => (mine ?? []).some((way) => way.fields.provider === "passkey" && isOn(way)),

    /** For a browser that Quicksilver does not know: what it can sign in with at once. `isFirst` has one of them stand out. */
    offered(isFirst) {
      wanted();
      const you = offers?.you;
      return [
        you?.linked === "other" && h("button", { type: "button", class: isFirst && "primary", "data-sign-in": "tailscale", onclick: (e) => attempt(async () => { await session.tailscale(); again(); }, e.target) }, `Sign in as ${called(you)} through Tailscale`),
        you?.linked === "nobody" && h("p", { class: "quiet", "data-sign-in": "unlinked" }, `Tailscale says you are ${called(you)}. Nobody on this Quicksilver has added that login yet, so it does not sign you in. Once you are in, add it under Settings.`),
        offers?.passkeys && canPasskey() && h("button", { type: "button", class: isFirst && you?.linked !== "other" && "primary", "data-sign-in": "passkey", onclick: (e) => attempt(() => orInBrowser(usePasskey, signInElsewhere), e.target) }, "Sign in with a passkey"),
      ];
    },

    /** On a form that makes somebody new known here: whether to have Tailscale sign them in from then on. */
    box() {
      wanted();
      const you = offers?.you;
      return you?.linked === "nobody" && h("label", { class: "check" }, h("input", { type: "checkbox", name: "tailscale", checked: true }), h("span", { class: "quiet" }, `Sign me in through Tailscale from now on, as ${called(you)}`));
    },
    /** What that box asks for. The person is in either way, and can add it later. */
    async keep(ticked) { if (ticked) await session.tailscale({ add: true }).catch(() => {}); },

    /** Settings: this person's ways in, and `beside` them how another device is signed in. */
    section(beside) {
      wanted();
      const you = offers?.you;
      const on = (mine ?? []).filter(isOn);
      return h("section", { "data-settings": "sign-in", "data-keep": "sign-in" }, h("h2", null, "How you sign in"),
        h("div", { class: "manage-body" }, h("section", null,
          h("p", { "data-signed-in": session.via?.provider ?? "browser" }, signedInAs()),
          mine?.length === 0 && h("p", { class: "quiet" }, "If this browser forgets you, you need a link from another device to come back. Add a way to sign in, so you do not."),
          h("ul", null, (mine ?? []).map((way) => h("li", { class: "stack", "data-way-in": way.id, "data-provider": way.fields.provider }, h("div", { class: "row" },
            h("span", { class: "grow" }, titleOf(way), h("span", { class: "quiet" }, ` added ${new Date(way.fields.added).toLocaleDateString()}${way.fields.host && way.fields.host !== location.hostname ? `, for ${way.fields.host}` : ""}${isOn(way) ? "" : ", turned off on this server"}`)),
            h("button", { type: "button", class: "plain", "aria-label": `Remove ${titleOf(way)}`, disabled: on.length === 1 && on[0] === way, title: on.length === 1 && on[0] === way ? "This is your last one. Add another first." : null,
              onclick: (e) => confirm(`Remove ${titleOf(way)}? It signs you in no more. Browsers that are signed in stay so.`) && attempt(async () => { await session.drop(way.id); readAgain(); await look(); }, e.target) }, "Remove"))))),
          on.length === 1 && mine.length === 1 && h("p", { class: "hint" }, `${titleOf(on[0])} is the only one, so it cannot be removed. Add another first.`),
          you?.linked === "nobody" && h("button", { type: "button", "data-add": "tailscale", onclick: (e) => attempt(async () => { await session.tailscale({ add: true }); await look(); }, e.target) }, `Add Tailscale: ${called(you)}`),
          you?.linked === "other" && h("p", { class: "quiet" }, `Tailscale says you are ${called(you)}, and that login signs somebody else in here.`),
          offers?.passkeys && [canPasskey() && passkeyForm(), inBrowser() && browserButton(),
            !canPasskey() && !inBrowser() && h("p", { class: "quiet" }, "A passkey needs an https address with a name. This one has none.")]), beside));
    },

    /** Settings: what this server lets people sign in with, for its owners. */
    server() {
      if (!state.mayFound) return null;
      wanted();
      if (!state.install) return null;
      const { passkeys, proxies = [], direct } = state.install;
      const seen = offers?.seen;
      const set = (change) => getSys().move("Install", "main", "set_sign_in", { passkeys, proxies, direct, ...change }).then(look);
      const trust = (address) => {
        if (!isAddress(address)) throw { why: `${address} is no IPv4 address. Write it as 10.0.0.2, or a range as 10.0.0.0/8.` };
        return set({ proxies: [...new Set([...proxies, address])] });
      };
      return h("section", { "data-settings": "server-sign-in", "data-keep": "server-sign-in" }, h("h2", null, "Signing in to this server"),
        h("div", { class: "manage-body" },
          h("section", null, h("h3", null, "Passkeys"),
            h("label", { class: "check" }, h("input", { type: "checkbox", name: "passkeys", checked: passkeys, onchange: (e) => attempt(() => set({ passkeys: e.target.checked })) }), h("span", null, "People can sign in with passkeys"))),
          h("section", null, h("h3", null, "Tailscale"),
            h("p", { class: "quiet" }, "People whose login they added sign in without being asked. Tailscale knows the machine and not who sits at it: every program on a machine that is signed in to Tailscale as somebody counts as them here, agents included."),
            seen && !seen.straight && seen.subject && !seen.trusted && h("p", { "data-seen": seen.peer }, `Your own request came through ${seen.peer}, which says you are ${seen.subject} on Tailscale. If that is your proxy, trust it: `,
              h("button", { type: "button", onclick: (e) => attempt(() => trust(seen.peer), e.target) }, `Trust ${seen.peer}`)),
            seen?.straight && seen.subject && !direct && h("p", { "data-seen": seen.peer }, `Your own request came straight from ${seen.peer}, which Tailscale says is ${seen.subject}'s.`),
            proxies.length > 0 && h("ul", null, proxies.map((address) => h("li", { "data-proxy": address }, h("div", { class: "row" }, h("span", { class: "grow" }, `${address} may say who somebody is`),
              h("button", { type: "button", class: "plain", "aria-label": `Trust ${address} no more`, onclick: (e) => attempt(() => set({ proxies: proxies.filter((one) => one !== address) }), e.target) }, "Remove"))))),
            form(({ address }) => trust(address.trim()), h("div", { class: "row" }, h("label", { class: "grow" }, "Address of a proxy that says who somebody is", h("input", { name: "address", required: true, maxlength: 18, placeholder: "127.0.0.1 for tailscale serve on this machine" })), h("button", null, "Trust it"))),
            h("p", { class: "hint" }, "It has to remove Tailscale-User-Login from what its callers send, as tailscale serve does. Whoever can send from that address can sign in as anybody."),
            h("label", { class: "check" }, h("input", { type: "checkbox", name: "direct", checked: direct, onchange: (e) => attempt(() => set({ direct: e.target.checked })) }), h("span", null, "Ask Tailscale who opens Quicksilver at this machine's own Tailscale address")))));
    },
  };

  /** Whether the server lets this way in anybody in now. */
  function isOn(way) { return offers ? (way.fields.provider === "passkey" ? offers.passkeys : offers.tailscale) : true; }
  function titleOf(way) { return way.fields.provider === "passkey" ? `Passkey “${way.fields.title}”` : `Tailscale (${way.fields.title})`; }
}
