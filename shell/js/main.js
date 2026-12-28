// The shell: signing in, the home screen of a place, and an app's page in a frame.
//
// It reads and changes Molten's own records the way any app's page does: through the bridge (`bridge.js`) and the
// host behind it, with moves on the `molten` automaton. Nothing here is asked of a server of Molten's own.
import { mountFrame, setLook } from "./frames.js";
import { Host } from "./host.js";
import { Session } from "./session.js";
import { apply, BUILT_IN, compile, DEFAULT, message, MODES } from "./theme.js";

const ROLES = ["viewer", "participant", "editor", "admin"];
const $app = document.getElementById("app");
const session = new Session();
const host = new Host(session);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The bridge to Molten's own automaton, once signed in. */
let sys;

const state = {
  loaded: false,
  places: [],
  mayFound: false,
  /** What this person asked the agent, in every place. */
  turns: [],
  /** The keys this person gave agents of their own. */
  keys: [],
  /** The themes that people wrote, as records of Molten's own. */
  themes: [],
  /** The themes that each app of the place on screen keeps: app -> its Theme records. */
  appThemes: new Map(),
  /** The pages of each app in the place on screen. */
  catalog: new Map(),
  /** Who was heard in the place on screen, and when. */
  here: new Map(),
  /** Which of the asks that wait in the place on screen this person may answer with a yes: ask id -> whether. */
  mayDo: new Map(),
  notice: null,
  shown: {},
};

// ---- Small things

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === false || value === null || value === undefined) continue;
    if (name.startsWith("on")) el.addEventListener(name.slice(2), value);
    else if (name === "class") el.className = value;
    else if (name === "value") el.value = value;
    else el.setAttribute(name, value === true ? "" : value);
  }
  el.append(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false));
  return el;
}

const titled = (name) => name.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());
const initials = (name) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";
const words = (error) => error?.why ?? error?.message ?? "That did not work.";

function mark() {
  const svg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c4.6 5.9 8 9.700 8 14a8 8 0 0 1-16 0c0-4.300 3.400-8.100 8-14z" fill="currentColor"/></svg>';
  const a = h("a", { class: "mark", href: "#/", "aria-label": "Molten, home" });
  a.innerHTML = svg;
  a.append(h("span", null, "Molten"));
  return a;
}

/** A link to hand to somebody, with a button that copies it. */
function linkField(url) {
  const input = h("input", { readonly: true, value: url, "aria-label": "Link", onfocus: (e) => e.target.select() });
  const copy = h("button", { type: "button", onclick: async () => {
    input.select();
    await navigator.clipboard?.writeText(url).catch(() => {});
    copy.textContent = "Copied";
  } }, "Copy");
  return h("div", { class: "link" }, input, copy);
}

/** Run something a person asked for, and show its refusal in the node's own words. */
async function attempt(work, button) {
  if (button) button.disabled = true;
  try {
    state.notice = null;
    await work();
  } catch (error) {
    state.notice = words(error);
  } finally {
    if (button) button.disabled = false;
    render();
  }
}

const form = (onsubmit, ...kids) => h("form", { onsubmit: (e) => {
  e.preventDefault();
  // Once it is sent, what was typed is no longer waiting.
  attempt(async () => {
    await onsubmit(Object.fromEntries(new FormData(e.target)));
    e.target.reset();
  }, e.submitter);
} }, kids);

// ---- Where we are

function route() {
  const hash = location.hash.slice(1);
  const [kind, rest] = hash.split("=");
  if (kind === "claim" && rest) return { screen: "claim", code: rest };
  if (kind === "join" && rest) return { screen: "join", place: rest.split(".")[0], code: rest.split(".")[1] ?? "" };
  if (kind === "device" && rest) return { screen: "device", id: rest.split(".")[0], code: rest.split(".")[1] ?? "" };
  const [, p, place, app, page] = hash.split("/");
  return p === "p" && place ? { screen: app ? "app" : "home", place, app, page } : { screen: "home" };
}

const go = (hash) => { location.hash = hash; };
const me = () => session.subject;
const placeOf = (id) => state.places.find((p) => p.id === id);
const isAdmin = (place) => place.fields.members[me()] === "admin";

function currentPlace(r) {
  const wanted = r.place ?? localStorage.getItem("molten.place");
  return placeOf(wanted) ?? state.places[0] ?? null;
}

// ---- Screens for one thing

function single(title, lead, ...kids) {
  return [
    h("header", { class: "bar" }, mark()),
    h("main", { class: "card-screen panel" }, h("h2", null, title), lead && h("p", { class: "quiet" }, lead), state.notice && h("p", { class: "error", role: "alert" }, state.notice), kids),
  ];
}

const nameField = () => h("label", null, "Your name", h("input", { name: "name", required: true, maxlength: 40, autocomplete: "name", autofocus: true }));

/** Make a place. The owner's role is given as the claim commits, so a refusal right after it is asked again. */
async function found(title, name) {
  const id = sys.newId().slice(0, 12);
  for (let tries = 0; ; tries++) {
    try {
      const place = await sys.move("Place", id, "found", { title, name });
      return go(`#/p/${place.id}`);
    } catch (error) {
      if (error.status !== 403 || tries >= 20) throw error;
      await sleep(150);
    }
  }
}

function claimScreen(r) {
  return single("Set up Molten", "This link makes you the owner of this install. It works once.", form(async ({ name, title }) => {
    // A link that was used still works for whoever used it: making the place tells the two apart.
    const refusal = await sys.move("Install", "main", "claim", { setup_code: r.code }).then(() => null, (error) => error);
    await found(title, name).catch((error) => { throw refusal ?? error; });
  }, nameField(), h("label", null, "Your first place", h("input", { name: "title", required: true, maxlength: 60, value: "Home" })), h("button", { class: "primary" }, "Set up")));
}

function joinScreen(r) {
  return single("You are invited", "Say what the others should call you. No account is needed.", form(async ({ name }) => {
    await sys.move("Place", r.place, "join", { code: r.code, name });
    go(`#/p/${r.place}`);
  }, nameField(), h("button", { class: "primary" }, "Join")));
}

function nowhereScreen() {
  if (!state.mayFound) return single("Nothing here yet", "You are not in any place. Ask somebody in one for an invite link.");
  return single("Make a place", "A place holds apps and the people who use them.", form(({ name, title }) => found(title, name), nameField(), h("label", null, "Its name", h("input", { name: "title", required: true, maxlength: 60, value: "Home" })), h("button", { class: "primary" }, "Make it")));
}

// ---- The catalog: which pages each app in the place has

async function lookAtApps() {
  if (document.hidden || !state.loaded) return;
  const place = currentPlace(route());
  let changed = false;
  await Promise.all((place?.fields.apps ?? []).map(async (app) => {
    // Asked with the viewer's token for the app: a private app is there for the people of its place alone.
    // Nobody has a role in an app whose name the place has taken and that an agent is still building.
    const said = await host.request(app, "GET", "surfaces").catch((error) => (error.status === 404 ? { missing: true } : error.status === 403 ? { building: true } : null));
    if (!said) return;
    const now = { missing: !!said.missing, building: !!said.building, main: said.surface_version ?? 0, pages: said.pages ?? [] };
    if (JSON.stringify(state.catalog.get(app)) === JSON.stringify(now)) return;
    state.catalog.set(app, now);
    changed = true;
  }));
  if (changed) render();
  lookAtThemes(changed);
}

// ---- Who is here

const presence = { place: null, stop: null };

function attend(place) {
  if (presence.place === place) return;
  presence.stop?.();
  presence.place = place;
  state.here = new Map([[me(), Infinity]]);
  if (!place) return;
  const say = (channel) => sys.signal("Place", place, channel, {}).catch(() => {});
  const stop = sys.onSignal("Place", place, ({ channel, from }) => {
    // Whoever just came has heard of nobody yet, so they ask and everyone answers.
    if (channel === "$open") return say("who");
    if (channel === "gone") state.here.delete(from);
    if (channel === "who") say("here");
    if (channel === "who" || channel === "here") state.here.set(from, Date.now());
    renderPeople();
  });
  const beat = setInterval(() => {
    say("here");
    for (const [who, seen] of state.here) if (Date.now() - seen > 25_000) state.here.delete(who);
    renderPeople();
  }, 10_000);
  const leave = () => say("gone");
  addEventListener("pagehide", leave);
  presence.stop = () => {
    leave();
    clearInterval(beat);
    removeEventListener("pagehide", leave);
    stop();
  };
}

function people(place) {
  const { members, names } = place.fields;
  return Object.keys(members).sort((a, b) => names[a].localeCompare(names[b])).map((id) =>
    h("div", { class: "person", "data-here": state.here.has(id), "data-person": id, title: state.here.has(id) ? "Here now" : "Not here" },
      h("span", { class: "face" }, initials(names[id])),
      h("span", null, names[id], id === me() && " (you)"), h("small", { class: "label" }, members[id])));
}

function renderPeople() {
  const place = currentPlace(route());
  const el = document.querySelector("[data-people]");
  if (el && place) el.replaceChildren(...people(place));
}

// ---- Frames that stay while the rest is drawn again

const mounted = new Map(); // key -> { el, unmount }

function frameContext(place, app, kind) {
  return {
    app,
    hello: async () => {
      const mine = await session.role(app);
      const now = placeOf(place.id) ?? place;
      const { members, names } = now.fields;
      return {
        app, kind,
        viewer: { id: me(), name: names[me()], role: mine.role },
        place: { id: now.id, title: now.fields.title },
        people: Object.fromEntries(Object.keys(members).map((id) => [id, { name: names[id], role: members[id] }])),
      };
    },
  };
}

/**
 * Have exactly these frames, keeping the ones that are there already. What comes back are slots: a frame that is
 * taken out of the page and put back loads again, so a frame stays where it is and `patch` draws around it.
 */
function syncFrames(scope, wanted) {
  for (const [key, frame] of mounted) {
    if (key.startsWith(`${scope}|`) && !wanted.some((w) => `${scope}|${w.key}` === key)) {
      frame.unmount();
      frame.el.remove();
      mounted.delete(key);
    }
  }
  return wanted.map((w) => {
    const key = `${scope}|${w.key}`;
    if (!mounted.has(key)) {
      const el = w.make();
      el.dataset.kept = key;
      mounted.set(key, { el, unmount: w.mount(el) });
    }
    return h("div", { "data-slot": key });
  });
}

/** Put each frame where its slot is, in something that is about to go into the page whole. */
function fill(node) {
  if (node.nodeType !== 1) return node;
  for (const slot of node.querySelectorAll("[data-slot]")) slot.replaceWith(mounted.get(slot.dataset.slot).el);
  return node;
}

const holdsFrame = (node) => node?.nodeType === 1 && (node.dataset.kept !== undefined || node.querySelector("[data-kept]") !== null);

/** Make `parent` hold what `wanted` says, without moving a frame that is already where it should be. */
function patch(parent, wanted) {
  let cur = parent.firstChild;
  for (const w of wanted) {
    if (w.nodeType === 1 && w.dataset.slot) {
      const kept = mounted.get(w.dataset.slot).el;
      while (cur && cur !== kept && !holdsFrame(cur)) {
        const next = cur.nextSibling;
        cur.remove();
        cur = next;
      }
      if (cur === kept) cur = cur.nextSibling;
      else parent.insertBefore(kept, cur);
    } else if (w.nodeType === 1 && w.querySelector("[data-slot]") && cur?.nodeType === 1 && cur.tagName === w.tagName && cur.className === w.className && cur.dataset.kept === undefined) {
      patch(cur, [...w.childNodes]);
      cur = cur.nextSibling;
    } else if (cur && !holdsFrame(cur)) {
      parent.replaceChild(fill(w), cur);
      cur = w.nextSibling;
    } else {
      parent.insertBefore(fill(w), cur);
    }
  }
  while (cur) {
    const next = cur.nextSibling;
    cur.remove();
    cur = next;
  }
}

function dropFrames(keep) {
  for (const [key, frame] of mounted) {
    if (keep && key.startsWith(`${keep}|`)) continue;
    frame.unmount();
    frame.el.remove();
    mounted.delete(key);
  }
}

// ---- What it looks like
//
// A place has a theme and each person may have their own, by name: one that comes with Molten, or "<app>/<id>"
// for a Theme record of Molten's own or of an app of the place. Whatever the name leads to is read by `compile`,
// value by value, before any of it is shown. The screens that are not of a place (setting up, an invite, a device
// link) are always in the default theme.

const look = { said: "", on: null };

/** The themes there are to pick from in a place: `[{ ref, title }]`. */
function themeChoices(place) {
  const { members, apps } = place.fields;
  return [
    ...Object.entries(BUILT_IN).map(([ref, theme]) => ({ ref, title: theme.title })),
    ...state.themes.filter((t) => t.fields.status === "Kept" && t.fields.place === place.id && members[t.fields.by])
      .map((t) => ({ ref: `molten/${t.id}`, title: t.fields.title, row: t })),
    ...apps.flatMap((app) => (state.appThemes.get(app) ?? []).map((t) => ({ ref: `${app}/${t.id}`, title: `${t.fields.title} (${titled(app)})` }))),
  ];
}

/** The theme that a name leads to in a place, or null if it leads nowhere there. */
function themeNamed(ref, place) {
  if (typeof ref !== "string" || ref === "") return null;
  if (Object.hasOwn(BUILT_IN, ref)) return { ref, title: BUILT_IN[ref].title, source: BUILT_IN[ref] };
  const cut = ref.indexOf("/");
  const [app, id] = [ref.slice(0, cut), ref.slice(cut + 1)];
  const row = app === "molten"
    ? state.themes.find((t) => t.id === id && t.fields.status === "Kept" && t.fields.place === place.id)
    : place.fields.apps.includes(app) && state.appThemes.get(app)?.find((t) => t.id === id);
  return row ? { ref, title: row.fields.title, source: row.fields.tokens } : null;
}

/** What `place` looks like for this person: their own theme if they picked one, or else the place's. */
function lookOf(place) {
  const mine = place?.fields.looks?.[me()];
  const chosen = (place && (themeNamed(mine?.theme, place) ?? themeNamed(place.fields.theme, place))) || { ref: DEFAULT, title: BUILT_IN[DEFAULT].title, source: BUILT_IN[DEFAULT] };
  return { ref: chosen.ref, mode: mine?.mode ?? "system", compiled: compile(chosen.source, chosen.title) };
}

/** Put a look on the shell and on every frame, if it is not the one that is on already. */
function wear({ mode, compiled }) {
  const said = message(compiled, mode);
  const key = JSON.stringify(said);
  if (key === look.said) return;
  look.said = key;
  look.on = { mode, compiled };
  apply(document, said);
  setLook(said);
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    const dark = mode === "system" ? meta.media.includes("dark") : mode === "dark";
    meta.content = (dark ? compiled.dark : compiled.light)["color-chrome"];
  }
}

function showLook(place) {
  const now = lookOf(place);
  wear(now);
  // What this browser wore last is what it starts in next time, before it has read anything.
  if (place) localStorage.setItem("molten.look", JSON.stringify({ mode: now.mode, light: now.compiled.light, dark: now.compiled.dark }));
}

/** Start as this browser last looked. What was kept is read like any theme. */
function wearKept() {
  try {
    const kept = JSON.parse(localStorage.getItem("molten.look"));
    wear({ mode: MODES.includes(kept.mode) ? kept.mode : "system", compiled: compile({ tokens: kept.light, dark: kept.dark }) });
  } catch {
    wear(lookOf(null));
  }
}

/** Read the themes that the apps of the place on screen keep: their records called Theme whose status is Kept. */
async function lookAtThemes(again = false) {
  const place = currentPlace(route());
  if (!place || !state.loaded) return;
  let changed = false;
  for (const app of state.appThemes.keys()) if (!place.fields.apps.includes(app)) changed = state.appThemes.delete(app) || changed;
  await Promise.all(place.fields.apps.map(async (app) => {
    if (state.appThemes.has(app) && !again) return;
    const known = state.catalog.get(app);
    if (!known || known.missing || known.building) return;
    const rows = await door(app).call("list", { record: "Theme", query: { top: 50 } }).catch(() => []);
    const themes = rows.filter((t) => t.fields?.status === "Kept" && typeof t.fields.title === "string" && typeof t.fields.tokens === "string")
      .map((t) => ({ id: t.id, fields: { title: t.fields.title.slice(0, 60), tokens: t.fields.tokens } }));
    if (JSON.stringify(state.appThemes.get(app)) === JSON.stringify(themes)) return;
    state.appThemes.set(app, themes);
    changed = true;
  }));
  if (changed) render();
}

const swatches = (compiled) => h("span", { class: "swatches", "aria-hidden": "true" },
  ["color-ground", "color-surface", "color-band", "color-text", "color-muted", "color-primary", "color-accent"]
    .map((name) => h("i", { style: `background: light-dark(${compiled.light[name]}, ${compiled.dark[name]})` })));

function themeSelect(place, label, current, first, pick) {
  const choices = themeChoices(place);
  return h("label", { class: "grow" }, label,
    h("select", { "data-theme-pick": true, onchange: (e) => attempt(() => pick(e.target.value)) },
      first && h("option", { value: "", selected: !choices.some((c) => c.ref === current) }, first),
      choices.map((c) => h("option", { value: c.ref, selected: c.ref === current }, c.title))));
}

/** In the menu behind your own name: light or dark, and a theme of your own. */
function myLook(place) {
  const mine = place.fields.looks?.[me()] ?? { theme: "", mode: "system" };
  const theirs = themeNamed(place.fields.theme, place)?.title ?? BUILT_IN[DEFAULT].title;
  const set = (next) => sys.move("Place", place.id, "look", { theme: mine.theme, mode: mine.mode, ...next });
  return h("div", { class: "look", "data-look": "mine" },
    h("div", { class: "field" }, h("span", { class: "label", id: "mode-label" }, "Light or dark"),
      h("div", { class: "segments", role: "group", "aria-labelledby": "mode-label" },
        MODES.map((mode) => h("button", { type: "button", "aria-pressed": String(mine.mode === mode), onclick: () => attempt(() => set({ mode })) }, mode === "system" ? "As my device" : titled(mode))))),
    themeSelect(place, "Theme for you", themeNamed(mine.theme, place)?.ref ?? "", `This place's (${theirs})`, (theme) => set({ theme })));
}

/** For an admin: the theme of the place, and the themes that were written for it. */
function placeLook(place) {
  const on = themeNamed(place.fields.theme, place);
  const shown = compile(on?.source ?? BUILT_IN[DEFAULT], on?.title);
  const kept = themeChoices(place).filter((c) => c.row);
  return h("section", { "data-manage": "look", "data-keep": "look" }, h("h3", null, "Look"),
    h("div", { class: "row" }, themeSelect(place, "Theme of this place", on?.ref ?? DEFAULT, null, (theme) => sys.move("Place", place.id, "set_theme", { theme })), swatches(shown)),
    place.fields.theme && !on && h("p", { class: "quiet" }, "The theme that was picked is no longer there, so this is the default."),
    !shown.ok && h("p", { class: "error", "data-theme-refused": true }, `${shown.title || "This theme"} is not shown. ${shown.problems[0]}`),
    shown.ok && shown.problems.length > 0 && h("p", { class: "quiet" }, `Left out of ${shown.title}: ${shown.problems[0]}`),
    h("p", { class: "quiet" }, "Everyone here sees it, unless they picked one for themselves. An app that keeps records called Theme offers them here too."),
    kept.length > 0 && h("ul", null, kept.map((c) => h("li", { "data-theme": c.row.id }, h("span", null, c.title, " ", h("span", { class: "quiet" }, `by ${place.fields.names[c.row.fields.by]}`)),
      c.row.fields.by === me() && h("button", { class: "plain", onclick: (e) => attempt(() => sys.move("Theme", c.row.id, "retire"), e.target) }, "Let go")))),
    h("details", { class: "more", open: state.shown.theme, ontoggle: (e) => { state.shown.theme = e.target.open; } }, h("summary", null, "Write a theme"),
      form(async ({ title, tokens }) => {
        const read = compile(tokens, title);
        if (!read.ok || read.problems.length > 0) throw { why: read.problems[0] };
        await sys.move("Theme", sys.newId(), "keep", { place: place.id, title: title.trim(), tokens });
      },
      h("label", null, "What it is called", h("input", { name: "title", required: true, maxlength: 60 })),
      h("label", null, "Its values, as JSON", h("textarea", { name: "tokens", class: "snippet", required: true, rows: 6, maxlength: 8000, spellcheck: "false", placeholder: '{ "tokens": { "color-accent": "#0a7a5a", "radius-md": "8px" }, "dark": { "color-accent": "#5fd0a8" } }' })),
      h("button", null, "Keep it"))));
}

// ---- Home

function meMenu(place) {
  const name = place.fields.names[me()];
  const link = state.shown.device;
  return h("details", { class: "menu" },
    h("summary", { class: "button", "aria-label": "You" }, h("span", { class: "face" }, initials(name)), name),
    h("div", { class: "sheet", "data-keep": "menu" },
      state.notice && h("p", { class: "error", role: "alert" }, state.notice),
      form(({ name: next }) => sys.move("Place", place.id, "rename", { name: next }),
        h("div", { class: "row" }, h("label", { class: "grow" }, "Your name here", h("input", { name: "name", required: true, maxlength: 40, value: name })), h("button", null, "Save"))),
      myLook(place),
      h("button", { type: "button", onclick: (e) => attempt(async () => {
        const id = sys.newId();
        const code = sys.newId();
        await sys.move("DeviceLink", id, "offer", { code });
        state.shown.device = `${location.origin}${location.pathname}#device=${id}.${code}`;
      }, e.target) }, "Sign in another device"),
      link && [h("p", { class: "quiet" }, "Open this on the other device within ten minutes. It works once."), linkField(link)],
      state.mayFound && form(({ title }) => found(title, name),
        h("div", { class: "row" }, h("label", { class: "grow" }, "A new place", h("input", { name: "title", required: true, maxlength: 60, placeholder: "Its name" })), h("button", null, "Make it"))),
      h("button", { type: "button", class: "plain", onclick: (e) => confirm(`Leave ${place.fields.title}? You will need an invite to come back.`) && attempt(() => sys.move("Place", place.id, "leave"), e.target) }, `Leave ${place.fields.title}`),
      h("button", { type: "button", class: "plain", onclick: () => session.leave().then(() => location.reload()) }, "Sign out")));
}

function placeSwitch(place) {
  if (state.places.length < 2) return h("h1", null, place.fields.title);
  return h("select", { "aria-label": "Place", onchange: (e) => go(`#/p/${e.target.value}`) },
    state.places.map((p) => h("option", { value: p.id, selected: p.id === place.id }, p.fields.title)));
}

function widgetTiles(place) {
  const wanted = [];
  for (const app of place.fields.apps) {
    for (const page of state.catalog.get(app)?.pages.filter((p) => p.kind === "widget") ?? []) {
      wanted.push({
        key: `${app}|${page.name}|${page.version}|${place.fields.members[me()]}`,
        make: () => h("article", { class: "tile card", "data-widget": `${app}/${page.name}` },
          h("header", null, h("h3", null, page.title || titled(page.name)), h("a", { href: `#/p/${place.id}/${app}` }, titled(app), " →"))),
        mount: (el) => mountFrame(el, host, frameContext(place, app, "widget"), {
          page: page.name, title: page.title || page.name,
          onResize: (height) => { el.querySelector("iframe").style.height = `${height}px`; },
        }),
      });
    }
  }
  return syncFrames(`home:${place.id}`, wanted);
}

function appTiles(place) {
  return place.fields.apps.map((app) => {
    const known = state.catalog.get(app);
    const pages = (known?.pages ?? []).filter((p) => p.kind === "page");
    return h("article", { class: "tile app card", "data-app": app },
      h("h3", null, titled(app)),
      known?.missing && h("p", { class: "quiet" }, "This app is not running on the node."),
      known?.building && h("p", { class: "quiet" }, "Being built…"),
      h("div", { class: "pages" },
        known?.main > 0 && h("a", { class: "button", href: `#/p/${place.id}/${app}` }, "Open"),
        pages.map((p) => h("a", { class: "button", href: `#/p/${place.id}/${app}/${p.name}` }, p.title || titled(p.name))),
        known && !known.missing && !known.building && known.main === 0 && pages.length === 0 && h("span", { class: "quiet" }, "No page yet")));
  });
}

function manage(place) {
  const { members, names, invites = {}, apps, offered, adding, refused } = place.fields;
  const inviteLink = (code) => `${location.origin}${location.pathname}#join=${place.id}.${code}`;
  return h("details", { class: "manage", open: state.shown.manage, ontoggle: (e) => { state.shown.manage = e.target.open; if (e.target.open) lookAtThemes(true); } },
    h("summary", null, "Manage this place"),
    h("div", { class: "manage-body" },
      h("section", { "data-manage": "invites", "data-keep": "invites" }, h("h3", null, "Invite somebody"),
        form(async ({ role }) => {
          const code = sys.newId();
          await sys.move("Place", place.id, "invite", { code, role });
          state.shown.invite = code;
        }, h("div", { class: "row" }, h("label", { class: "grow" }, "They come in as", h("select", { name: "role" }, ROLES.map((r) => h("option", { selected: r === "participant" }, r)))), h("button", null, "Make a link"))),
        invites[state.shown.invite] && [h("p", { class: "quiet" }, "Send them this. It lets one person in, within a week."), linkField(inviteLink(state.shown.invite))],
        h("ul", null, Object.entries(invites).map(([code, invite]) => h("li", null, h("span", null, "Open invite, ", invite.role),
          h("button", { class: "plain", onclick: (e) => attempt(() => sys.move("Place", place.id, "revoke", { code }), e.target) }, "Take back"))))),
      h("section", { "data-manage": "apps", "data-keep": "apps" }, h("h3", null, "Apps"),
        apps.length + offered.length === 0 && h("p", { class: "quiet" }, "Ask the agent to build one. It lands here by itself."),
        adding && h("p", { class: "quiet" }, `Adding ${adding}…`),
        refused && h("p", { class: "error" }, `${refused} belongs to another place.`),
        h("ul", null,
          apps.map((app) => h("li", null, h("span", null, titled(app)),
            h("button", { class: "plain", onclick: (e) => attempt(() => sys.move("Place", place.id, "remove_app", { app }), e.target) }, "Remove"))),
          offered.map((app) => h("li", { "data-offered": app }, h("span", { class: "quiet" }, titled(app), ", not in this place"),
            h("button", { disabled: adding !== null, onclick: (e) => attempt(() => sys.move("Place", place.id, "add_app", { app }), e.target) }, "Add")))),
        // Whoever owns the install may name an app that an agent of their own deployed. Nobody else names one.
        state.mayFound && form(({ app }) => sys.move("Place", place.id, "offer", { app: app.trim() }),
          h("div", { class: "row" }, h("label", { class: "grow" }, "An app deployed from outside, by name", h("input", { name: "app", required: true, maxlength: 64, pattern: "[a-z][a-z0-9_-]*", autocapitalize: "none" })), h("button", null, "Offer")))),
      placeLook(place),
      h("section", { "data-manage": "people", "data-keep": "people" }, h("h3", null, "People"),
        h("ul", null, Object.keys(members).map((id) => h("li", null, h("span", null, names[id]),
          h("span", { class: "row" },
            h("select", { "aria-label": `Role of ${names[id]}`, onchange: (e) => attempt(() => sys.move("Place", place.id, "set_role", { who: id, role: e.target.value })) },
              ROLES.map((r) => h("option", { selected: r === members[id] }, r))),
            id !== me() && h("button", { class: "plain", onclick: (e) => attempt(() => sys.move("Place", place.id, "remove", { who: id }), e.target) }, "Remove"))))))));
}

/** Give an agent that runs somewhere else a key to this place's apps, with the role its person has. */
function connect(place) {
  const given = state.shown.key?.place === place.id && state.shown.key;
  const apps = place.fields.apps.filter((app) => !state.catalog.get(app)?.building).slice(0, 16);
  const keys = state.keys.filter((k) => k.fields.place === place.id && k.fields.status === "Live");
  const address = `${location.origin}/mcp`;
  const config = given && JSON.stringify({ mcpServers: { molten: { type: "http", url: address, headers: { Authorization: `Bearer ${given.key}` } } } }, null, 2);
  return h("details", { class: "manage", "data-connect": true, open: state.shown.connect, ontoggle: (e) => { state.shown.connect = e.target.open; } },
    h("summary", null, "Connect an agent of your own"),
    h("div", { class: "manage-body" },
      h("section", { "data-keep": "connect" },
        h("p", { class: "quiet" }, `An agent with a key uses and changes the apps of ${place.fields.title} over MCP, as you, with the role you have at that moment. A key is for the apps that are here now, and lasts 30 days unless you take it back.`),
        apps.length === 0 ? h("p", { class: "quiet" }, "There is no app here yet for a key to be for.") : form(async ({ agent }) => {
          const id = sys.newId();
          await sys.move("AgentKey", id, "make", { name: agent.trim(), place: place.id });
          const slug = agent.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "agent";
          try {
            state.shown.key = { place: place.id, id, key: (await session.agentKey(id, place.id, apps, slug)).key };
          } catch (error) {
            await sys.move("AgentKey", id, "revoke").catch(() => {});
            throw error;
          }
        }, h("div", { class: "row" }, h("label", { class: "grow" }, "What the agent is called", h("input", { name: "agent", required: true, maxlength: 60, placeholder: "My laptop's agent" })), h("button", null, "Make a key"))),
        given && [
          h("p", null, "This is shown once. The agent sends the key as its Bearer token with each POST to the address."),
          h("label", null, "Address", linkField(address)),
          h("label", null, "Key", linkField(given.key)),
          h("label", null, "For an MCP client's settings", h("textarea", { class: "snippet", readonly: true, rows: 10, "aria-label": "MCP settings", onfocus: (e) => e.target.select() }, config)),
        ],
        keys.length > 0 && h("ul", null, keys.map((k) => h("li", { "data-key": k.id }, h("span", null, k.fields.name),
          h("button", { class: "plain", onclick: (e) => attempt(async () => {
            await sys.move("AgentKey", k.id, "revoke");
            if (state.shown.key?.id === k.id) state.shown.key = null;
          }, e.target) }, "Take back")))))));
}

function homeScreen(place) {
  const widgets = widgetTiles(place);
  const apps = appTiles(place);
  return [
    h("header", { class: "bar" }, mark(), h("div", { class: "grow" }, placeSwitch(place)), meMenu(place)),
    h("main", { class: "home" },
      state.notice && h("p", { class: "error", role: "alert" }, state.notice),
      asksSection(place),
      h("section", null, h("h2", null, "People"), h("div", { class: "people", "data-people": true }, people(place))),
      widgets.length > 0 && h("section", null, h("h2", null, "At a glance"), h("div", { class: "grid", "data-widgets": true }, widgets)),
      h("section", null, h("h2", null, "Apps"),
        apps.length > 0 ? h("div", { class: "grid" }, apps) : h("p", { class: "empty" }, "No apps yet. Ask the agent below to build one.")),
      isAdmin(place) && manage(place),
      connect(place)),
    agentBar(place, null),
  ];
}

// ---- An app's own page

function appScreen(place, r) {
  const known = state.catalog.get(r.app);
  const pages = (known?.pages ?? []).filter((p) => p.kind === "page");
  const page = r.page ? pages.find((p) => p.name === r.page) : null;
  const tabs = [known?.main > 0 && { name: null, title: "Main" }, ...pages.map((p) => ({ name: p.name, title: p.title || titled(p.name) }))].filter(Boolean);
  const version = r.page ? page?.version : known?.main;
  const stage = h("main", { class: "stage" });
  if (!place.fields.apps.includes(r.app)) stage.append(h("p", { class: "frame-gone" }, "This app is not in this place."));
  else if (!known) stage.append(h("p", { class: "frame-gone" }, "Opening…"));
  else if (known.building) stage.append(h("p", { class: "frame-gone" }, "This app is being built…"));
  else if (!version) stage.append(h("p", { class: "frame-gone" }, "This app has no such page."));
  else {
    stage.append(...syncFrames(`app:${place.id}`, [{
      key: `${r.app}|${r.page ?? ""}|${version}|${place.fields.members[me()]}`,
      make: () => h("div", { class: "stage", style: "flex:1;display:flex" }),
      mount: (el) => mountFrame(el, host, frameContext(place, r.app, "page"), { page: r.page, title: titled(r.app) }),
    }]));
  }
  return [
    h("header", { class: "bar" }, h("a", { class: "button plain", href: `#/p/${place.id}`, "aria-label": "Home" }, "←"), h("h1", null, titled(r.app)),
      h("nav", { class: "tabs grow" }, tabs.length > 1 && tabs.map((t) => h("a", { href: `#/p/${place.id}/${r.app}${t.name ? `/${t.name}` : ""}`, "aria-current": (t.name ?? undefined) === r.page ? "page" : null }, t.title)))),
    stage,
    agentBar(place, r.app),
  ];
}

// ---- What an agent was not allowed, put to the people who are

const doors = new Map();
/** The way to one app as this person, the same one its own pages have. */
const door = (app) => doors.get(app) ?? doors.set(app, host.serve({ app })).get(app);
const waiting = (place) => Object.entries(place.fields.asks ?? {}).filter(([, ask]) => ask.state === "Waiting" && place.fields.apps.includes(ask.app));
const inputOf = (ask) => { try { return JSON.parse(ask.input); } catch { return {}; } };

/** Find out which waiting asks this person could do themselves. The node says, for their own role. */
async function lookAtAsks() {
  const place = currentPlace(route());
  if (!place) return;
  const unknown = waiting(place).filter(([id]) => !state.mayDo.has(id));
  if (unknown.length === 0) return;
  await Promise.all(unknown.map(async ([id, ask]) => {
    const [said] = await door(ask.app).call("can", { moves: [{ record: ask.thing, id: ask.record || undefined, move: ask.move_name, input: inputOf(ask) }] }).catch(() => [{ allowed: false }]);
    state.mayDo.set(id, said.allowed);
  }));
  render();
}

/** Say yes by making the move as oneself, and then say that it was made. The ask's id makes it at most once. */
async function approve(place, id, ask) {
  await door(ask.app).call("move", { record: ask.thing, id: ask.record || id, name: ask.move_name, input: inputOf(ask), key: id });
  await sys.move("Place", place.id, "answer", { id, approve: true });
}

function asksSection(place) {
  const mine = waiting(place).filter(([id]) => state.mayDo.get(id));
  if (mine.length === 0) return null;
  return h("section", { "data-asks": true }, h("h2", null, "Waiting for a yes"),
    h("ul", { class: "asks" }, mine.map(([id, ask]) => h("li", { "data-ask": id },
      h("div", { class: "grow" },
        h("p", null, `${place.fields.names[ask.by] ?? "Somebody"}'s agent was not allowed to: ${ask.thing} ${ask.move_name} in ${titled(ask.app)}`),
        h("p", { class: "quiet" }, [ask.record && `on ${ask.record}`, ...Object.entries(inputOf(ask)).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)].filter(Boolean).join(" · ")),
        h("p", { class: "quiet" }, "If you say yes, it is done as you.")),
      h("button", { class: "primary", onclick: (e) => attempt(() => approve(place, id, ask), e.target) }, "Do it"),
      h("button", { class: "plain", onclick: (e) => attempt(() => sys.move("Place", place.id, "answer", { id, approve: false }), e.target) }, "No")))));
}

// ---- The agent

/** The conversation that goes on in a place: the one this browser started last, or else the person's latest. */
function chatOf(place) {
  const here = state.turns.filter((t) => t.fields.place === place.id).sort((a, b) => b.fields.created - a.fields.created);
  return localStorage.getItem(`molten.chat.${place.id}`) ?? here[0]?.fields.chat ?? sys.newId();
}

function turnView(turn, place) {
  const { status, text, steps = [], reply } = turn.fields;
  // What became of a move that was put to the people of the place.
  const asked = (step) => (step.ask && place.fields.asks?.[step.ask]) || null;
  const answer = (ask) => {
    const who = place.fields.names[ask.answered_by] ?? "somebody";
    return ask.state === "Waiting" ? " (waits for somebody here who may)" : ask.state === "Approved" ? ` (${who} did it)` : ` (${who} said no)`;
  };
  const said = (step) => [step.tool.replace(/_/g, " "), step.app && ` ${step.app}`, step.said && `: ${step.said}`].filter(Boolean).join("");
  return h("article", { class: "turn", "data-turn": status },
    h("p", { class: "asked" }, text),
    steps.length > 0 && h("ul", { class: "steps" }, steps.map((step) =>
      h("li", { "data-outcome": step.outcome, "data-answer": asked(step)?.state ?? null }, step.outcome === "refused" ? "Not allowed: " : step.outcome === "failed" ? "Did not work: " : "", said(step), asked(step) && answer(asked(step))))),
    status === "Asked" && h("p", { class: "quiet" }, "Waiting for the agent…"),
    status === "Running" && h("p", { class: "quiet" }, "Working…"),
    status === "Done" && h("p", { class: "reply" }, reply),
    status === "Failed" && h("p", { class: "error" }, reply));
}

/** The box to talk to the agent from, on every screen of a place, and above it what was said. */
function agentBar(place, app) {
  const chat = chatOf(place);
  const turns = state.turns.filter((t) => t.fields.place === place.id && t.fields.chat === chat).sort((a, b) => a.fields.created - b.fields.created);
  const busy = turns.some((t) => t.fields.status === "Asked" || t.fields.status === "Running");
  const log = state.shown.agent && turns.length > 0 && h("div", { class: "turns", "data-turns": true }, turns.map((t) => turnView(t, place)));
  return h("footer", { class: "agent", "data-keep": "agent" },
    log,
    h("form", { onsubmit: (e) => {
      e.preventDefault();
      const text = e.target.ask.value.trim();
      if (!text) return;
      e.target.reset();
      localStorage.setItem(`molten.chat.${place.id}`, chat);
      state.shown.agent = true;
      const fields = { place: place.id, chat, app: app ?? "", text };
      sys.move("Turn", sys.newId(), "ask", fields, { optimistic: { ...fields, status: "Asked", steps: [], reply: "", created: Date.now() } })
        .catch((error) => { state.notice = words(error); render(); });
    } },
      h("input", { name: "ask", maxlength: 4000, autocomplete: "off", placeholder: app ? `Ask the agent about ${titled(app)}, or to change it` : "Ask the agent to build or change something", "aria-label": "Ask the agent" }),
      h("button", { class: "primary", disabled: busy }, "Ask"),
      turns.length > 0 && h("button", { type: "button", class: "plain", "aria-expanded": String(!!state.shown.agent), onclick: () => { state.shown.agent = !state.shown.agent; render(); } }, state.shown.agent ? "Hide" : `Show (${turns.length})`),
      turns.length > 0 && !busy && h("button", { type: "button", class: "plain", onclick: () => { localStorage.setItem(`molten.chat.${place.id}`, sys.newId()); render(); } }, "New")));
}

// ---- Drawing

function render() {
  const r = route();
  if (r.screen === "claim") return wear(lookOf(null)), show(null, claimScreen(r));
  if (r.screen === "join" && state.loaded && !placeOf(r.place)) return wear(lookOf(null)), show(null, joinScreen(r));
  if (!state.loaded) return;
  if (r.screen === "join") return go(`#/p/${r.place}`);
  const place = currentPlace(r);
  if (!place) return wear(lookOf(null)), show(null, nowhereScreen());
  localStorage.setItem("molten.place", place.id);
  showLook(place);
  attend(place.id);
  if (r.screen === "app") return show(`app:${place.id}`, appScreen(place, r));
  show(`home:${place.id}`, homeScreen(place));
}

/** Put a screen up. The frames of `scope` stay as they are, and all others go. */
function show(scope, nodes) {
  dropFrames(scope);
  if (!scope) attend(null);
  // What somebody has typed or picked and not sent yet, and the menu they have open, outlive a redraw that
  // another person's move set off.
  const part = (el) => el.closest("[data-keep]")?.dataset.keep ?? "";
  const untouched = (el) => (el.tagName === "SELECT" ? [...el.options].every((o) => o.selected === o.defaultSelected) : el.value === el.defaultValue);
  const typed = [...$app.querySelectorAll("form [name]")].filter((el) => !untouched(el)).map((el) => ({ part: part(el), name: el.name, value: el.value }));
  const focused = document.activeElement?.matches?.("form [name]") && { part: part(document.activeElement), name: document.activeElement.name };
  const menuOpen = document.querySelector(".menu")?.open;
  patch($app, nodes.flat(Infinity).filter(Boolean));
  if (menuOpen && document.querySelector(".menu")) document.querySelector(".menu").open = true;
  const again = (was) => [...$app.querySelectorAll("form [name]")].find((el) => el.name === was.name && part(el) === was.part);
  for (const was of typed) {
    const el = again(was);
    if (el) el.value = was.value;
  }
  if (focused && document.activeElement?.name !== focused.name) again(focused)?.focus();
  const turns = document.querySelector("[data-turns]");
  if (turns) turns.scrollTop = turns.scrollHeight;
}

async function boot() {
  wearKept();
  await session.start();
  const first = route();
  if (first.screen === "device") {
    const failed = await session.useDeviceLink(first.id, first.code).then(() => null, words);
    history.replaceState(null, "", location.pathname);
    if (!failed) return location.reload();
    state.notice = "This link does not sign anyone in. It may have been used, or have run out.";
  }
  sys = MoltenBridge.create(host.serve({ app: "molten", hello: async () => ({ app: "molten", viewer: { id: me() } }) }));
  // Whether this person owns the install, which is what lets them make places. It is asked again when their
  // places change, since claiming the install is what makes the first one.
  const askOwner = () => sys.can([{ record: "Place", move: "found", input: { title: "x", name: "x" } }]).then(([found_]) => {
    if (state.mayFound === found_.allowed) return;
    state.mayFound = found_.allowed;
    render();
  }).catch(() => {});
  sys.watch("Place", (rows) => {
    askOwner();
    // A token for an app carries the role its holder had when it was made. A new role takes a new token.
    for (const now of rows) {
      const was = placeOf(now.id);
      if (was && was.fields.members[me()] !== now.fields.members?.[me()]) {
        was.fields.apps.forEach((app) => session.forget(app));
        state.mayDo.clear();
      }
    }
    state.places = rows.filter((p) => !p.pending && p.fields.members?.[me()]).sort((a, b) => a.fields.title.localeCompare(b.fields.title));
    state.loaded = true;
    render();
    lookAtApps();
    lookAtAsks();
  });
  sys.watch("Theme", (rows) => {
    state.themes = rows.filter((t) => !t.pending);
    render();
  });
  sys.watch("AgentKey", (rows) => {
    state.keys = rows.filter((k) => !k.pending).sort((a, b) => a.fields.created - b.fields.created);
    render();
  });
  sys.watch("Turn", (rows) => {
    state.turns = rows;
    render();
    // An app that the agent built or changed is in the place before its turn says so.
    lookAtApps();
  });
  addEventListener("hashchange", () => { state.notice = null; render(); lookAtApps(); lookAtAsks(); lookAtThemes(); });
  document.addEventListener("visibilitychange", lookAtApps);
  setInterval(lookAtApps, 5_000);
  render();
}

boot().catch((error) => {
  $app.replaceChildren(h("p", { class: "center error" }, `Molten could not start: ${words(error)}`));
});
