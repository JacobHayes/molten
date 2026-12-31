// What runs before the shell itself is here. It is in index.html, so it costs no request of its own: it draws the
// frame of the screen as this browser last had it, and asks at once for what the shell will ask for first. The
// shell takes each answer from `quicksilverEarly` if there is one, and asks by itself if there is not.
//
// The page this is in comes out of what the browser kept (the gateway's `--ui-keep-secs`), so Quicksilver opens at once
// and without a network. What is kept may be old, so the first thing it does is to look for the one that the server
// has.
import { atGateway, OWN_AT_GATEWAY } from "../../system/address.mjs";

(() => {
  const kept = (name) => { try { return JSON.parse(localStorage.getItem(name)); } catch { return null; } };
  const json = { "Content-Type": "application/json" };
  // The Quicksilver app opens a server from what it kept before it knows that the server is still who it was. Until it
  // does, nothing is asked of whoever answers there.
  const sure = window.quicksilverApp?.sure ?? Promise.resolve();
  const ok = (answer) => answer.then((a) => (a.ok ? a.json() : null)).catch(() => null);
  const post = (path, body) => ok(sure.then(() => fetch(path, { method: "POST", headers: json, body: JSON.stringify(body) })));
  const get = (path, signed) => early.gets.set(path, signed.then((said) => said && ok(fetch(path, { headers: { Authorization: `Bearer ${said.token}` } }))));
  const status = document.querySelector(".opening p");
  const early = window.quicksilverEarly = {
    /** Who this browser is signed in as: what `/auth/session` said, or null. */
    session: post("/auth/session", {}),
    /** `<forge>/<app>` -> its token as `/auth/token` said it, or null. */
    tokens: new Map(),
    /** A path -> what a GET of it said, or null. */
    gets: new Map(),
    /** Whether the shell is here, and asks for what it needs by itself. */
    over: false,
    /** The script did not come: the server may have another one by now, which its page of today names. */
    async lost() {
      const answer = await sure.then(() => fetch(here, { cache: "reload" })).catch(() => null);
      if (answer?.ok && again()) return;
      status.textContent = `Can't reach ${location.host}. Check your connection and open it again.`;
    },
    /** Whether the server has a newer page than this one, and nobody was in the middle of anything to have it. */
    isOld: false,
    /** Look for a newer page, which then takes the place of the one that is kept. Never fails. */
    look: () => (early.looked = sure.then(newer).catch(() => {})),
    looked: null,
  };

  const here = location.href.replace(/#.*/, "");
  const { build } = document.documentElement.dataset;
  const began = Date.now();
  let isTouched = false;
  for (const sign of ["pointerdown", "keydown", "blur"]) addEventListener(sign, () => { isTouched = true; }, { once: true, capture: true });
  /** Load the page again, which a browser asks the server for. Not twice in a row, whatever the server says. */
  function again() {
    const last = Number(sessionStorage.getItem("quicksilver.again")) || 0;
    if (Date.now() - last < 10_000) return false;
    sessionStorage.setItem("quicksilver.again", String(Date.now()));
    location.reload();
    return true;
  }
  async function newer() {
    const answer = await fetch(here, { cache: "no-cache", redirect: "manual", priority: "low" });
    // Something in front of the server wants to know who this is first, and says so to a page that is loaded.
    if (answer.type === "opaqueredirect" || answer.status === 401 || answer.status === 403) return again();
    if (!answer.ok) return;
    const now = /<html[^>]* data-build="(\w+)"/.exec(await answer.text())?.[1];
    if (now === build) return;
    if (!isTouched && Date.now() - began < 10_000 && again()) return;
    early.isOld = true;
    dispatchEvent(new Event("quicksilver-old"));
  }
  early.look();

  // The styles come without holding up what is drawn before them.
  const { href } = document.querySelector("link[data-shell]");
  early.styled = new Promise((done) => document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href, onload: done, onerror: done })));

  // As this browser last looked, which `wearKept` reads properly in a moment.
  const root = document.documentElement;
  const look = kept("quicksilver.look");
  for (const name in look?.light ?? {}) root.style.setProperty(`--${name}`, look.light[name] === look.dark?.[name] ? look.light[name] : `light-dark(${look.light[name]}, ${look.dark?.[name]})`);
  if (look?.mode === "light" || look?.mode === "dark") root.style.colorScheme = look.mode;

  // A link that signs this browser in or lets somebody in leads to a screen of its own.
  const hash = location.hash.slice(1);
  if (hash.startsWith("device=")) return;
  const forges = `${OWN_AT_GATEWAY}/tdata/$events?set=Forge&$top=1000`;
  get(forges, early.session);
  const ask = (tenant, apps) => apps.forEach((app) => {
    const token = post("/auth/token", { tenant, app });
    early.tokens.set(`${tenant}/${app}`, token);
    get(`${atGateway(tenant, app)}/surfaces`, token);
  });
  const was = kept("quicksilver.was");
  const [, forge] = hash.match(/^\/f\/([^/?]+)/) ?? [];
  if (!was?.apps || was.left || (hash.includes("=") && !forge) || (forge && forge !== was.id)) {
    // Nothing is remembered. Somebody in one forge will be shown that one, unless the shell is here by then.
    early.gets.get(forges).then((said) => { if (!early.over && said?.rows.length === 1) ask(said.rows[0].id, said.rows[0].fields.apps ?? []); });
    return;
  }
  ask(was.id, was.apps);
  // The home screen has the forge's name on its bar, and its apps under it.
  if (!/^(\/f\/[^/]+)?\/?$/.test(hash)) return;
  document.querySelector(".bar h1").textContent = was.title;
  status.after(...was.apps.map(() => document.createElement("i")));
})();
