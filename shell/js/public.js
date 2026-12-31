// An app's page for somebody who is not signed in: `public.html#/<forge>/<app>[/<page>][?at=<place>]`
// (docs/public-apps.md).
//
// It is the shell with everything left out that is for a forge's own people. The page is in the same sandboxed frame,
// and talks to the same host (`host.js`), which asks the node with a guest's token. The gateway gives one for an app
// that its forge has open to the public and for no other, and what a guest may read and do there is the app's own
// rules' for `anonymous`. So this page knows nothing that whoever opens it could not ask by themselves.
import { atPages } from "../../system/address.mjs";
import { BRIDGE } from "./built.js";
import { mountFrame, setLook } from "./frames.js";
import { Host } from "./host.js";
import { h } from "./parts.js";
import { apply, BUILT_IN, compile, DEFAULT, message } from "./theme.js";

// The bridge is a plain script, the same one that pages have.
document.head.append(Object.assign(document.createElement("script"), { textContent: BRIDGE }));

const MARGIN_MS = 60_000;
const kept = (name) => { try { return JSON.parse(localStorage.getItem(name)); } catch { return null; } };

/**
 * Who a guest is: a name that the gateway made up for them, one in each app. The browser keeps the token, so they are
 * the same guest when they come back, and what is theirs in the app is theirs still.
 */
class Guest {
  subject = null;
  #asking = null;

  async tokenFor(forge, app) {
    const name = `quicksilver.guest.${forge}/${app}`;
    const held = kept(name);
    if (held?.token && held.expiresAt - Date.now() >= MARGIN_MS) {
      this.subject = held.subject;
      return held.token;
    }
    this.#asking ??= this.#ask(name, forge, app, held?.token).finally(() => { this.#asking = null; });
    return this.#asking;
  }

  async #ask(name, forge, app, previous) {
    const answer = await fetch(`${atPages(forge, app)}/auth/guest`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(previous ? { previous } : {}) });
    if (!answer.ok) throw { status: answer.status, code: "not_public", why: "This is not open to the public." };
    const said = await answer.json();
    this.subject = said.subject;
    try { localStorage.setItem(name, JSON.stringify(said)); } catch { /* a browser that keeps nothing: they are somebody new next time */ }
    return said.token;
  }

  /** The node did not take the token: the next one is asked for without it. */
  forget(forge, app) {
    localStorage.removeItem(`quicksilver.guest.${forge}/${app}`);
  }
}

const session = new Guest();
const host = new Host(session);
host.settle();

const look = message(compile(BUILT_IN[DEFAULT]), "system");
apply(document, look);
setLook(look);

const stage = document.querySelector("main");
const PLACE = /^#\/([a-z0-9][a-z0-9_-]{0,63})\/([a-z][a-z0-9_-]{0,63})(?:\/([A-Za-z0-9_.~-]{1,96}))?(?:\?at=(.*))?$/;

function place() {
  const found = PLACE.exec(location.hash);
  if (!found) return null;
  let at = "";
  try { at = decodeURIComponent(found[4] ?? ""); } catch { /* a broken address: the app's first screen */ }
  return { forge: found[1], app: found[2], page: found[3], at };
}
const address = ({ forge, app, page, at }) => `#/${forge}/${app}${page ? `/${page}` : ""}${at ? `?at=${encodeURIComponent(at)}` : ""}`;

const hearing = new Set(); // the pages that want to know where they are
let shown = ""; // what the frame shows, without the place in it
let told = "";
let unmount = () => {};

function contextOf({ forge, app, page }) {
  const here = () => ({ forge, app, page, at: place()?.at ?? "" });
  return {
    app, guest: true,
    // What a forge is called and who is in it is for its people.
    forge: () => ({ id: forge, fields: {} }),
    hello: async () => {
      await session.tokenFor(forge, app);
      const viewer = { id: session.subject, name: "Guest", role: null };
      return { app, kind: "page", page: page ?? null, at: here().at, viewer, forge: { id: forge, title: "" }, people: { [viewer.id]: { name: viewer.name, role: null } }, apps: [] };
    },
    setAt: (at, replace) => {
      told = at;
      const to = address({ ...here(), at });
      if (replace) history.replaceState(null, "", to);
      else if (to !== location.hash) location.hash = to;
    },
    follow: { at: (say) => { hearing.add(say); return () => hearing.delete(say); } },
    extra: {
      navigate: (to) => {
        if (to?.app !== undefined && to.app !== app) throw { status: 404, code: "no_such_app", why: "Somebody who is not signed in goes to no other app from here." };
        location.hash = address({ forge, app, page: to?.page === "index" ? undefined : to?.page ?? undefined, at: to?.at ? String(to.at) : "" });
      },
    },
  };
}

async function show() {
  const now = place();
  const what = now ? `${now.forge}/${now.app}/${now.page ?? ""}` : "";
  if (what === shown && now) {
    if (now.at !== told) for (const say of hearing) say(now.at);
    told = now.at;
    return;
  }
  shown = what;
  told = now?.at ?? "";
  unmount();
  unmount = () => {};
  hearing.clear();
  const title = now ? now.app.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase()) : "Quicksilver";
  document.title = title;
  document.querySelector("h1").textContent = now ? title : "";
  const into = document.querySelector(".bar a");
  into.href = now ? `./#/f/${address(now).slice(2)}` : "./";
  const say = (text) => stage.replaceChildren(h("p", { class: "frame-gone", role: "status" }, text));
  if (!now) return say("This address leads to no app.");
  try {
    await session.tokenFor(now.forge, now.app);
  } catch (error) {
    if (shown === what) say(error?.status === 404 ? "There is nothing here for people who are not signed in." : "This page could not be opened. Try again in a moment.");
    return;
  }
  if (shown !== what) return;
  const box = h("div", { class: "stage", style: "flex:1;display:flex" });
  stage.replaceChildren(box);
  unmount = mountFrame(box, host, contextOf(now), { page: now.page, title });
}

addEventListener("hashchange", show);
show();
