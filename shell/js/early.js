// What runs before the shell itself is here. It is in index.html, so it costs no request of its own: it draws the
// frame of the screen as this browser last had it, and asks at once for what the shell will ask for first. The
// shell takes each answer from `moltenEarly` if there is one, and asks by itself if there is not.
import { atGateway, OWN_AT_GATEWAY } from "../../system/address.mjs";

(() => {
  const kept = (name) => { try { return JSON.parse(localStorage.getItem(name)); } catch { return null; } };
  const json = { "Content-Type": "application/json" };
  const ok = (answer) => answer.then((a) => (a.ok ? a.json() : null)).catch(() => null);
  const post = (path, body) => ok(fetch(path, { method: "POST", headers: json, body: JSON.stringify(body) }));
  const get = (path, signed) => early.gets.set(path, signed.then((said) => said && ok(fetch(path, { headers: { Authorization: `Bearer ${said.token}` } }))));
  const status = document.querySelector(".opening p");
  const early = window.moltenEarly = {
    /** Who this browser is signed in as: what `/auth/session` said, or null. */
    session: post("/auth/session", {}),
    /** `<forge>/<app>` -> its token as `/auth/token` said it, or null. */
    tokens: new Map(),
    /** A path -> what a GET of it said, or null. */
    gets: new Map(),
    /** Whether the shell is here, and asks for what it needs by itself. */
    over: false,
    lost: () => { status.textContent = "Molten could not be loaded. Check your connection and open it again."; },
  };

  // The styles come without holding up what is drawn before them.
  const { href } = document.querySelector("link[data-shell]");
  early.styled = new Promise((done) => document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href, onload: done, onerror: done })));

  // As this browser last looked, which `wearKept` reads properly in a moment.
  const root = document.documentElement;
  const look = kept("molten.look");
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
  const was = kept("molten.was");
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
