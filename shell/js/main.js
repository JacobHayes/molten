// The shell: what Quicksilver itself draws and does in a browser, and has to be trusted with (docs/shell.md). Signing
// in, the bar with its forges and the menu behind your name, the frames that apps' pages are kept apart in, your
// provider connections, managing a forge, and what an agent was not allowed and waits for a yes. Everything else
// on a screen is an app's page: in a slot of the shell (`chat`, `inbox`, `home`), as a widget, or opened by itself.
//
// It reads and changes Quicksilver's own records the way any app's page does: through the bridge (`bridge.js`) and the
// host behind it, with moves on the `quicksilver_system` automaton. Nothing here is asked of a server of Quicksilver's
// own.
import { entryOf, providerOf, SYSTEM, SYSTEM_TENANT } from "../../system/address.mjs";
import { lettingIn } from "./allow.js";
import { BRIDGE, early, MARK } from "./built.js";
import { feedback } from "./feedback.js";
import { mountFrame, setLook, tellSizes } from "./frames.js";
import { sizeInside, sizesFor } from "./sizes.js";
import { connectionFor, Host } from "./host.js";
import { icon } from "./icons.js";
import { models } from "./models.js";
import { owners } from "./owners.js";
import { bar, card, forgeList, h, linkForm, sayDone, switchButton as opensSwitch } from "./parts.js";
import { FILE, pickFiles } from "./pick-files.js";
import { picture } from "./qr.js";
import { Finder, isEnough, marked, recordsOf, since, startsIn } from "./search.js";
import { secrets } from "./secrets.js";
import { removals } from "./removals.js";
import { Session } from "./session.js";
import { sharing } from "./shares.js";
import { seal } from "./sealing.js";
import { apply, BUILT_IN, compile, DEFAULT, message, MODES } from "./theme.js";
import { canPasskey, inBrowser, waysIn as signingIn } from "./ways.js";

// The bridge is a plain script, the same one that pages have.
document.head.append(Object.assign(document.createElement("script"), { textContent: BRIDGE }));

const ROLES = ["viewer", "participant", "editor", "admin"];
const $app = document.getElementById("app");
const session = new Session();
const host = new Host(session);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The bridge to Quicksilver's own automaton, once signed in. */
let sys;

const state = {
  loaded: false,
  forges: [],
  /** Whether this person is an owner of the server, who makes forges on it. */
  mayFound: false,
  /** Whether this person may sign up: make one forge of their own on a server that lets people. */
  maySignUp: false,
  /** The app sent them to this browser for a passkey: "wanted", or "made". */
  passkey: null,
  /** What this person reads of every forge there is: for an owner of the server, the others' titles and people too. */
  everyForge: [],
  /** The apps that are shared with people outside their forge, as far as this person reads them (`shares.js`), once they are asked for. */
  shares: [],
  sharesKnown: false,
  /** What somebody who was let into an app calls themselves, as their own record has it. */
  name: "",
  /** The server's own record: who owns it and how people sign in, for its owners. */
  install: null,
  /** The keys this person gave agents of their own. */
  keys: [],
  /** The provider connections this person may see: their own, and those lent to a forge. */
  connections: [],
  /** What the runner says about itself: the key that secrets are sealed to, and the kinds of connection. */
  service: null,
  /** The apps that a forge can have a copy of. */
  templates: [],
  /** The themes that each app of the forge on screen keeps: `<forge>/<app>` -> its Theme records. */
  appThemes: new Map(),
  /** What the apps of each forge that was on screen show: `<forge>/<app>` -> `{ coming, main, pages }` (`shows`). */
  catalog: new Map(),
  /** Who was heard in the forge on screen, and when. */
  here: new Map(),
  /** Which of the requests that wait in the forge on screen this person may answer with a yes: request id -> whether. */
  mayDo: new Map(),
  /** What was read at least once of all that the home screen is made of besides its apps, and the forges it was drawn for since. */
  heard: new Set(),
  homes: new Set(),
  /** How many things each app says wait for this person: "forge/app" -> count (`quicksilver.badge`). */
  badges: new Map(),
  /** The runs this person may read, for whether they have sent the agent anything yet. */
  runs: [],
  /** Whether this person has a second device, as it was known when the shell came up or is seen to come of a link made here. */
  isLinked: undefined,
  notice: null,
  /** Whether this person was ever seen in a forge, of which they may be in none now. */
  wasIn: false,
  shown: {},
};

// ---- Small things

const worded = (name) => name.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());
/** What an app is called in its forge: by the title it was given there, or else by its name. */
const titled = (forge, app) => (Object.hasOwn(forge.fields.titles ?? {}, app) && forge.fields.titles[app]) || worded(app);
/** What an app of a forge shows, as far as it was looked at. `coming`: it is in the forge, and the node does not show it yet. */
const shows = (forge, app) => state.catalog.get(`${forge.id}/${app}`);
const count = (n) => Number(n).toLocaleString("en");
const initials = (name) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";
const words = (error) => error?.why ?? error?.message ?? "That did not work.";

function mark() {
  const a = h("a", { class: "mark", href: "#/", "aria-label": "Quicksilver, home" });
  a.innerHTML = MARK;
  a.append(h("span", null, "Quicksilver"));
  return a;
}

/** The way home from any other screen of a forge. */
const homeButton = (forge) => h("a", { class: "button plain icon-button", href: at(forge), "aria-label": "Home", title: "Home" }, icon("home"));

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

/** A button that puts a text on the clipboard, and says that it did. */
function copyButton(text, label = "Copy") {
  const copy = h("button", { type: "button", onclick: async () => {
    await navigator.clipboard?.writeText(text).catch(() => {});
    copy.textContent = "Copied";
    setTimeout(() => { copy.textContent = label; }, 2000);
  } }, label);
  return copy;
}

/** What went wrong, over whatever part of a long screen the person is at, until they put it away. */
const toast = () => state.notice && h("p", { class: "toast", role: "alert", "data-toast": true },
  h("span", { class: "error grow" }, state.notice),
  h("button", { type: "button", class: "plain", "aria-label": "Put this away", title: "Put this away", onclick: () => { state.notice = null; render(); } }, icon("close")));

// The buttons whose work is on its way. A button that is not a form's is drawn again with the screen, and the new
// one does nothing either until the first press is answered.
const busy = new Set();
const pressed = (b) => `${b.closest("[data-keep]")?.dataset.keep ?? ""}|${b.getAttribute("aria-label") ?? b.textContent}`;

/** Run something a person asked for, and show its refusal in the node's own words. */
async function attempt(work, button) {
  const press = button && !button.form ? pressed(button) : null;
  if (press && busy.has(press)) return;
  if (press) busy.add(press);
  if (button) button.disabled = true;
  try {
    state.notice = null;
    await work();
  } catch (error) {
    state.notice = words(error);
  } finally {
    if (press) busy.delete(press);
    if (button) button.disabled = false;
    render();
  }
}

// A form that was drawn again while what it sent was on its way: the form that stands where it stood.
const heirs = new WeakMap();

/** What tells one form of a screen from another: the part it is in, and the fields it has. */
const formed = (f) => `${f.closest("[data-keep]")?.dataset.keep ?? ""}|${[...f.elements].map((el) => el.name).filter(Boolean).join(",")}`;
// The forms whose sending is on its way. A second press does nothing until the first is answered, also when the
// screen was drawn again in between and the button is a new one.
const sending = new Set();

const form = (onsubmit, ...kids) => h("form", { onsubmit: (e) => {
  e.preventDefault();
  const which = formed(e.target);
  if (sending.has(which)) return;
  sending.add(which);
  // Once it is sent, what was typed is no longer waiting: not in this form, and not in the one that took its
  // place if the screen was drawn again meanwhile.
  attempt(async () => {
    await onsubmit(Object.fromEntries(new FormData(e.target)), e.target);
    for (let sent = e.target; sent; sent = heirs.get(sent)) sent.reset();
  }, e.submitter).finally(() => {
    sending.delete(which);
    for (const f of $app.querySelectorAll("form")) if (formed(f) === which) for (const b of f.querySelectorAll("button:not([type=button])")) b.disabled = false;
  });
} }, kids);

// ---- Where we are

/** A name as a link carries it, and back: a link that signs a browser in says as whom. */
const wrapped = (name) => btoa(String.fromCharCode(...new TextEncoder().encode(name))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unwrapped = (text) => { try { return new TextDecoder().decode(Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))).slice(0, 40); } catch { return ""; } };

function route() {
  const hash = location.hash.slice(1);
  const [kind, rest] = hash.split("=");
  if (kind === "claim" && rest) return { screen: "claim", code: rest };
  if (kind === "join" && rest) return { screen: "join", forge: rest.split(".")[0], code: rest.split(".")[1] ?? "" };
  if (kind === "share" && rest) {
    const [forge, app = "", code = ""] = rest.split(".");
    return { screen: "share-in", forge, app, code };
  }
  if (kind === "allow" && rest) return { screen: "allow", asked: rest };
  if (kind === "app" && /^[\w-]{1622}$/.test(rest ?? "")) return { screen: "app-in", key: rest };
  if (kind === "device" && rest) {
    const [id, code = "", name = "", why] = rest.split(".");
    return { screen: "device", id, code, name: unwrapped(name), forPasskey: why === "passkey" };
  }
  // After the path, a place in the app that is open: `?at=<a text of the page's own>`.
  const cut = hash.indexOf("?");
  if (hash === "/new") return { screen: "new" };
  const [, p, forge, app, page, part] = (cut < 0 ? hash : hash.slice(0, cut)).split("/");
  // No app is called `-`, so what is the shell's own in a forge is under it. Managing has parts with addresses of
  // their own: `/-/manage/people`, `apps`, `look` and `secrets`. Without one it is the first of them, and
  // `/-/manage/all` is every part on one long screen (`section` is then "").
  if (p === "f" && forge && app === "-" && page === "feedback") return { screen: "feedback", forge };
  if (p === "f" && forge && app === "-" && page === "share" && part) return { screen: "share", forge, app: part };
  if (p === "f" && forge && app === "-") return page === "manage" ? { screen: "manage", forge, section: Object.hasOwn(MANAGING, part ?? "") ? part : part === "all" ? "" : Object.keys(MANAGING)[0] } : { screen: "settings", forge };
  if (p !== "f" || !forge) return { screen: "home" };
  if (!app) return { screen: "home", forge };
  const place = cut < 0 ? "" : new URLSearchParams(hash.slice(cut + 1)).get("at") ?? "";
  return { screen: "app", forge, app, page: page || undefined, at: /^[^\u0000-\u001f\u007f]{0,200}$/.test(place) ? place : "" };
}

/** The address of a page of an app in a forge, at a place in it if one is named. */
const pageAt = (forge, app, page, place) => `#/f/${forge.id}/${app}${page ? `/${page}` : ""}${place ? `?at=${encodeURIComponent(place)}` : ""}`;

const go = (hash) => { location.hash = hash; };
const me = () => session.subject;
const forgeOf = (id) => state.forges.find((p) => p.id === id);
const isAdmin = (forge) => forge.fields.members[me()] === "admin";
/** A forge keeps an admin. Whoever is its only one is told what to do first, and not only that it was refused. */
function notTheOnlyAdmin(forge, what) {
  if (!isAdmin(forge) || Object.values(forge.fields.members).filter((role) => role === "admin").length > 1) return;
  throw { why: `You are the only admin of ${forge.fields.title}, and a forge keeps one. Make somebody else an admin under Manage, and then ${what}.` };
}
const at = (forge, rest = "") => `#/f/${forge.id}${rest}`;
const SETTINGS = "/-/settings";
const MANAGE = "/-/manage";
const FEEDBACK = "/-/feedback";

function currentForge(r) {
  return forgeOf(r.forge) ?? forgeOf(localStorage.getItem("quicksilver.forge")) ?? state.forges[0] ?? null;
}

// ---- Screens for one thing

const switchKeys = /Mac|iPhone|iPad/.test(navigator.platform) ? "⇧⌘K" : "Ctrl Shift K";

/** A button that opens the list of forges, with what it is to say beside the icon. */
function switchButton(said, props) {
  // The app shows a button of its own on a phone, unless there is one on the screen.
  window.quicksilverApp?.placed();
  return opensSwitch(said, { title: `Switch forge (${switchKeys})`, onclick: openSwitch, ...props });
}

let switching = null;
const shutSwitch = () => switching?.close();

/**
 * The forges there are to go to. A browser is at one server, and has that server's. The Quicksilver app has those of
 * every server its person uses in a list of its own, which is opened instead: docs/client.md.
 */
function openSwitch() {
  if (window.quicksilverApp) return window.quicksilverApp.servers();
  if (switching) return shutSwitch();
  shutLauncher();
  const now = currentForge(route());
  const list = switching = h("dialog", { class: "launcher switcher", "aria-label": "Forges", onclose: () => { switching = null; list.remove(); }, onclick: (event) => { if (event.target === list || event.target.closest("a")) shutSwitch(); } },
    state.forges.length > 0 && forgeList([{ forges: state.forges.map((forge) => ({ id: forge.id, title: forge.fields.title, href: at(forge), isHere: forge === now })) }]),
    h("a", { class: "button", href: "#/new" }, "Add a forge"));
  document.body.append(list);
  list.showModal();
}

/** Making a forge on this server, or being let into one. Which server that is, the Quicksilver app has asked already. */
function newScreen() {
  const now = currentForge({});
  return single("Add a forge", "A forge holds apps and the people who use them.",
    state.mayFound ? form(({ title, name }) => found(title, name),
      h("label", null, "Its name", h("input", { name: "title", required: true, maxlength: 60, placeholder: "Trip to Lisbon" })),
      h("label", null, "Your name there", h("input", { name: "name", required: true, maxlength: 40, autocomplete: "name", value: now?.fields.names[me()] ?? "" })),
      h("button", { class: "primary" }, "Make it"))
      : state.maySignUp ? signingUp(now?.fields.names[me()])
      : h("p", null, "Only an owner of this server makes forges on it. Ask one for it, or ask for an invite to a forge there is."),
    pasteLink("Or paste an invite you were given"),
    now && h("a", { class: "button plain", href: at(now) }, `Back to ${now.fields.title}`));
}

/** For whoever has a link and no address bar to open it in, as in the app or on a phone's home screen. */
const pasteLink = (label) => linkForm(label, "Open", (link) => {
  const hash = /#(?:device|join|share|claim)=[\w.-]+/.exec(link)?.[0];
  if (hash) return go(hash);
  state.notice = "That is not one of Quicksilver's links. It has #device=, #join=, #share= or #claim= in it.";
  render();
});

const plainBar = () => bar(mark(), window.quicksilverApp && switchButton("Forges"), saying.button());
const single = (title, lead, ...kids) => [plainBar(), card("main", title, lead, state.notice, kids)];

const nameField = () => h("label", null, "Your name", h("input", { name: "name", required: true, maxlength: 40, autocomplete: "name", autofocus: true, value: currentForge({})?.fields.names[me()] ?? state.name }));

/** Make a forge. */
async function found(title, name) {
  const forge = await sys.move("Forge", sys.newId().slice(0, 12), "found", { title, name });
  if (route().screen !== "allow") go(`#/f/${forge.id}`);
}

/**
 * Make the one forge that somebody who is no owner may have here, which takes a way to sign in again (`ways.toSignUp`): it is made
 * theirs first, and nobody has a forge without one.
 */
function signingUp(name = "") {
  const offered = ways.toSignUp();
  const elsewhere = (props) => ways.signsUpInBrowser() && h("button", { type: "button", "data-sign-up": "browser", ...props, onclick: () => window.quicksilverApp.signIn() }, "Sign up in the browser");
  if (offered.length === 0) return ways.signsUpInBrowser()
    ? [h("p", { class: "quiet" }, "There is no password. You make a passkey in this device's browser, which then brings you back here."), elsewhere({ class: "primary" })]
    : h("p", { "data-sign-up": "none" }, `Signing up takes a passkey, and ${location.host} can have none here: that takes an https address with a name, and a browser that makes them. Or ask somebody for an invite.`);
  let [way] = offered;
  return form(async (said) => {
    const id = sys.newId().slice(0, 12);
    await sys.move("Install", "main", "sign_up", { forge: id, title: said.title, name: said.name, way: await way.keep(said.name) });
    // A browser that is to sign the app in, or to let a program in, does that next.
    if (!["app-in", "allow"].includes(route().screen)) go(`#/f/${id}`);
  }, h("label", null, "Your name", h("input", { name: "name", required: true, maxlength: 40, autocomplete: "name", value: name })),
  h("label", null, "What to call your forge", h("input", { name: "title", required: true, maxlength: 60, value: "Home" })),
  offered[0].id === "passkey" && h("p", { class: "hint" }, "There is no password. You make a passkey, which your phone or password manager keeps and shares with your other devices."),
  offered.map((one, i) => h("button", { class: i === 0 && "primary", "data-sign-up": one.id, onclick: () => { way = one; } }, one.words)), elsewhere());
}

/** The app had this browser open to make a passkey (`toBrowser`). */
function forPasskeyScreen() {
  const back = h("a", { class: "button primary", href: `qs://open?u=${encodeURIComponent(location.origin)}` }, "Back to the app");
  return state.passkey === "made" ? single("Your passkey is made", `It signs you in to ${location.host} on this device and on those that share your passkeys.`, back)
    : single("Add a passkey", `It signs you in to ${location.host} on this device and on those that share your passkeys.`,
      ways.add(() => { state.passkey = "made"; }));
}

/** Why an owner's link did nothing, with what to do about it. */
const notClaimed = (error) => (error?.status < 500 ? "This link was used already, or it is not this server's. It makes one person the owner, once. An owner can make you one too, in their Settings." : words(error));

// What came of the owner's link that somebody with a forge opened: `is` is "made", "already" or "refused", and null until the
// server has answered.
let claimed = null;
async function claim(code) {
  const now = claimed = { code, is: null, why: null, isOver: true };
  await sys.move("Install", "main", "claim", { setup_code: code }).then(() => { now.is = "made"; }, async (error) => {
    // Only an owner makes forges without a place for it, so that tells who is one.
    const [owns] = await sys.can([{ record: "Forge", move: "found", input: { title: "x", name: "x" } }]).catch(() => [{ allowed: false }]);
    [now.is, now.why, now.isOver] = [owns.allowed ? "already" : "refused", notClaimed(error), error?.status < 500];
  });
  render();
}

/** Who is signed in and has a forge owns the server by opening the link, as who they are, and reads here what came of it. */
function claimedScreen(r) {
  if (claimed?.code !== r.code) claim(r.code);
  const forge = currentForge({});
  const on = h("a", { class: "button primary", href: at(forge) }, `Go to ${forge.fields.title}`);
  const screen = claimed.is === null ? single("One moment", `Making you the owner of ${location.host}.`)
    : claimed.is === "refused" ? [plainBar(), card("main", "You are not the owner", null, claimed.why, claimed.isOver ? on : h("button", { type: "button", class: "primary", onclick: () => claim(r.code) }, "Try again"))]
    : single(claimed.is === "made" ? "You own this server now" : "You own this server already", `${forge.fields.names[me()]}, you are an owner of ${location.host}. What an owner looks after is in Settings.`,
      on, h("a", { class: "button", href: at(forge, SETTINGS) }, "Open Settings"));
  screen[1].dataset.claimed = claimed.is ?? "";
  return screen;
}

/**
 * A link that makes somebody new known here, such as an invite, is also opened by people who are known here already and not signed in on this
 * device. They sign in first, and what the link was for is done then as who they are, with no second person made of them.
 */
const AFTER = "quicksilver.after-sign-in";
const signInFirst = () => {
  sessionStorage.setItem(AFTER, location.hash);
  return waysIn(false);
};
const orSignIn = (words = "I have a forge here already") => state.forges.length === 0 && !state.name && h("details", { class: "more", "data-fold": "known" }, h("summary", null, words), h("div", { class: "ways-in" }, signInFirst()));

function claimScreen(r) {
  const said = ["Set up Quicksilver", "This link makes you the owner of this server. It works once. You can make others owners too, later."];
  const setUp = form(async ({ name, title, tailscale }) => {
    // A link that was used still works for whoever used it: making the forge tells the two apart.
    state.arriving = true;
    try {
      const refusal = await sys.move("Install", "main", "claim", { setup_code: r.code }).then(() => null, (error) => error);
      await found(title, name).catch((error) => { throw refusal ? { why: notClaimed(refusal) } : error; });
      await ways.keep(tailscale);
      sessionStorage.removeItem(AFTER);
      if (!refusal) sayDone(`You own ${location.host} now.`);
    } finally {
      state.arriving = false;
    }
  }, nameField(), ways.box(), h("label", null, "Your first forge", h("input", { name: "title", required: true, maxlength: 60, value: "Home" })), h("button", { class: "primary" }, "Set up"));
  // Where people sign up, whoever opens this may well be one of them.
  return state.maySignUp ? entrance(card("section", "Have a forge here already?", `Sign in first, and you own ${location.host} as who you are.`, null, signInFirst()), card("section", ...said, null, setUp))
    : single(...said, setUp, orSignIn());
}

function joinScreen(r) {
  return single("You are invited", "Say what the others should call you. No account is needed.", form(async ({ name, tailscale }) => {
    // The forge opens once their login is kept as well, and not as soon as they are in it.
    state.arriving = true;
    try {
      await sys.move("Forge", r.forge, "join", { code: r.code, name }).catch((error) => {
        // The node says what it found. Whoever holds a link needs to hear what to do about it.
        if (error?.status === 404) throw { why: "This invite leads to a forge that is not there. Ask whoever sent it for a new link." };
        throw { why: `${words(error)} It may have been used, taken back, or be older than a week. Ask whoever sent it for a new link.` };
      });
      await ways.keep(tailscale);
      sessionStorage.removeItem(AFTER);
      go(`#/f/${r.forge}`);
    } finally {
      state.arriving = false;
    }
  }, nameField(), ways.box(), h("button", { class: "primary" }, "Join")), orSignIn());
}

// The forge this browser last showed its person, and whether they left it from here: what the screen for somebody
// who is in no forge has to go by. The forge's own record is no longer theirs to read.
const lastForge = () => {
  try { const was = JSON.parse(localStorage.getItem("quicksilver.was")); return was?.who === me() && typeof was.title === "string" ? was : null; } catch { return null; }
};
const noteForge = (forge, left = false) => {
  // `early.js` goes by the name and the apps at the next start.
  const now = JSON.stringify({ who: me(), id: forge.id, title: forge.fields.title, apps: forge.fields.apps, left });
  if (localStorage.getItem("quicksilver.was") !== now) localStorage.setItem("quicksilver.was", now);
};

/**
 * What somebody can do whose browser Quicksilver does not know: a phone that was just picked up, or a browser that forgot
 * them. What signs them in at once comes first, and the rest is folded away: where a link comes from, and a field for one, for whoever
 * has no address bar to open it in, as on a phone's home screen. `isFirst` says whether this is what the screen is for.
 */
function waysIn(isFirst) {
  const way = (id, title, ...say) => h("li", { "data-way": id }, h("strong", null, title), h("p", { class: "quiet" }, say));
  const app = window.quicksilverApp;
  const offered = ways.offered(isFirst).filter(Boolean);
  const atOnce = [
    offered,
    app?.signIn && (!canPasskey() || inBrowser()) && h("button", { type: "button", class: isFirst && !canPasskey() && "primary", "data-way": "browser", onclick: () => app.signIn() }, "Sign in with the browser"),
    app?.scan && h("button", { type: "button", "data-way": "scan", onclick: () => app.scan() }, "Scan a code from another device"),
  ].flat().filter(Boolean);
  return [
    atOnce,
    h("details", { class: "more", open: !atOnce.some((one) => one.tagName === "BUTTON") }, h("summary", null, atOnce.length > 0 ? "Other ways to sign in" : "Ways to sign in"),
      h("ul", { class: "ways-in" },
        way("device", "From a device that is signed in", `Press “Sign in another device” under your name there. ${app?.scan ? "Scan its code here" : "Point this device's camera at its code"}, or paste its link below.`),
        way("invite", "With a link you were sent", "An invite or a sign-in link. Open it in this browser, or paste it below."),
        way("lost", "If you lost every device", "Ask an owner of this server for a new sign-in link."),
        way("owner", "If you run this server", "Run ", h("code", null, "quicksilver sign-in owner-link"), " on its machine and open the link.")),
      pasteLink("Paste a link")),
  ];
}

/** A screen for somebody who is not in yet: one card for each thing they can do. */
const entrance = (...cards) => [plainBar(), h("main", { class: "entrance" }, state.notice && h("p", { class: "error panel", role: "alert" }, state.notice), cards)];
const signUpCard = (title, lead) => card("section", title, lead, null, signingUp());
const signInCard = (title, lead) => card("section", title, lead, null, waysIn(!state.maySignUp));

// ---- The Quicksilver app, seen from a browser (docs/client.md)

const LATER = 30 * 24 * 60 * 60_000;
/**
 * Whether there is an app for this phone that opens this server, as the server says it (`apps` of
 * `/.well-known/quicksilver`), and where to get it. Null in the app itself, on a computer, and from a home screen.
 */
async function appHere() {
  const kind = /iPhone|iPad|iPod/.test(navigator.userAgent) ? "apple" : /Android/.test(navigator.userAgent) ? "android" : null;
  if (!kind || window.quicksilverApp || navigator.standalone || matchMedia("(display-mode: standalone)").matches) return null;
  const said = await fetch("/.well-known/quicksilver").then((a) => a.json()).catch(() => null);
  return said?.apps?.[kind] ? { get: /^https:/.test(said.apps.get ?? "") ? said.apps.get : null } : null;
}

/** Open an address of this server in the app. A browser never says whether there was one, so a page still seen after a moment was not left. */
async function openInApp(address, app) {
  location.href = `qs://open?u=${encodeURIComponent(address)}`;
  await sleep(2000);
  if (document.hidden) return;
  state.notice = null;
  offer.replaceChildren(h("span", { class: "grow" }, "The app did not open. It may not be on this phone. "), app.get && h("a", { class: "button", href: app.get }, "Get it"), notNow());
}

const offer = h("aside", { class: "offer", "aria-label": "The Quicksilver app" });
const notNow = () => h("button", { type: "button", class: "plain", "aria-label": "Not now", title: "Not now", onclick: () => { localStorage.setItem("quicksilver.app-later", String(Date.now())); offer.remove(); } }, icon("close"));
/** Say on a phone that this address opens in the app, unless they said not now this month. */
async function offerApp() {
  if (Date.now() - (Number(localStorage.getItem("quicksilver.app-later")) || 0) < LATER) return;
  const app = await appHere();
  if (!app) return;
  offer.replaceChildren(h("span", { class: "grow" }, "Quicksilver has an app."), h("button", { type: "button", onclick: () => openInApp(location.href, app) }, "Open in the app"), notNow());
  document.body.append(offer);
}

/** A sign-in link works once, so on a phone that may have the app it is asked first which of the two it is for. */
async function forTheApp(title, lead, here) {
  const app = await appHere();
  if (!app) return false;
  return new Promise((done) => {
    show(null, single(title, lead,
      h("button", { type: "button", class: "primary", onclick: () => done(false) }, here),
      h("button", { type: "button", onclick: () => { openInApp(location.href, app); document.body.append(offer); } }, "Open in the app")));
  });
}

/**
 * The app asked this device's browser to sign it in, and gave it a key it made for this alone. What signs it in is
 * sealed to that key, so whatever else took the address in the app's place would have nothing of it.
 */
function appInScreen(r) {
  const who = currentForge({})?.fields.names[me()];
  if (state.forges.length === 0 && !state.mayFound) return entrance(
    state.maySignUp && signUpCard("Sign up", "Make a forge of your own: a place for your apps and the people who use them. Then this browser signs the app in."),
    signInCard("Sign in", `Once you are signed in to ${location.host} here, this browser signs the app in.`));
  if (state.shown.appIn) return single("Go back to the app", `It is signed in to ${location.host}. If it did not open, press again within ten minutes.`, h("a", { class: "button", href: state.shown.appIn }, "Open the app"));
  return single(`Sign the app in${who ? ` as ${who}` : ""}?`, `The Quicksilver app on this device asked to be signed in to ${location.host} with everything you can do here. If you did not just press “Sign in with the browser” in it, say no.`,
    form(async () => {
      const [id, code] = [sys.newId(), sys.newId()];
      const sealed = await seal(r.key, `${id}.${code}`, "quicksilver app sign-in");
      await sys.move("DeviceLink", id, "offer", { code });
      state.shown.appIn = `qs://in?k=${r.key.slice(0, 16)}&s=${sealed}`;
      location.href = state.shown.appIn;
      render();
    }, h("div", { class: "row" }, h("button", { class: "primary" }, "Sign it in"), h("a", { class: "button", href: "#/" }, "No"))));
}

/**
 * The screen of somebody who is in no forge. It says which of four things happened: they left the
 * forge they were in, they deleted it, they are in it no more by what was not done here, or they were never in one.
 */
function nowhereScreen() {
  const was = lastForge();
  const why = !was && !state.wasIn ? "new" : was?.left ? "left" : removing.ended(was?.id) ? "deleted" : "removed";
  const back = "To come back, ask somebody in it for an invite link.";
  const [title, lead] = why === "left" ? [`You left ${was.title}`, `You are in no forge now. ${back}`]
    : why === "deleted" ? [`You deleted ${was.title}`, "You are in no forge now. Ask somebody in another for an invite link."]
    : why === "removed" ? [`You are no longer in ${was?.title ?? "the forge you were in"}`, `It was deleted, an admin took you out of it, or you left it on another device. ${back}`]
      : ["Sign in", "With a passkey you made, or from a device that is signed in."];
  const screen = state.mayFound
    ? single(why === "new" ? "Make a forge" : title, why === "new" ? "A forge holds apps and the people who use them." : `${lead} Or make a forge of your own: it holds apps and the people who use them.`, form(({ name, title: called }) => found(called, name), nameField(), h("label", null, "Its name", h("input", { name: "title", required: true, maxlength: 60, value: "Home" })), h("button", { class: "primary" }, "Make it")))
    : why !== "new" ? state.maySignUp ? single(title, `${lead} Or make a forge of your own on this server.`, signingUp()) : single(title, lead)
      : entrance(state.maySignUp && signUpCard("Sign up", "Make a forge of your own: a place for your apps and the people who use them."),
        state.maySignUp ? signInCard("Sign in", "If you have a forge here already.") : signInCard(title, lead));
  screen[1].dataset.nowhere = why;
  return screen;
}

// ---- The catalog: which pages each app in the forge has

let looks = 0;
let sooner = null;

async function lookAtApps() {
  if (document.hidden || !state.loaded) return;
  const r = route();
  const shared = shares.at(r);
  const forge = shared ? { id: r.forge } : currentForge(r);
  const apps = shared ? [r.app] : forge?.fields.apps ?? [];
  let changed = false;
  await Promise.all(apps.map(async (app) => {
    // Asked with the viewer's token for the app: a private app is there for the people of its forge alone, and one
    // that was just brought back is given them again a moment after.
    const said = await host.request(forge.id, app, "GET", "surfaces").catch((error) => (error.status === 404 || error.status === 403 ? { coming: true } : null));
    // One that did not answer is as one on its way, until it does.
    if (!said && shows(forge, app)) return;
    const now = { coming: !said || !!said.coming, main: said?.surface_version ?? 0, pages: said?.pages ?? [], records: (said?.records ?? []).map((type) => type.name) };
    if (JSON.stringify(shows(forge, app)) === JSON.stringify(now)) return;
    state.catalog.set(`${forge.id}/${app}`, now);
    changed = true;
  }));
  // An app that is on its way is looked at again soon, a few times, and not only when the clock comes round.
  clearTimeout(sooner);
  const coming = apps.some((app) => shows(forge, app)?.coming !== false);
  looks = coming ? looks + 1 : 0;
  if (coming && looks < 12) sooner = setTimeout(lookAtApps, 600);
  if (changed) render();
  if (!shared) lookAtThemes(changed);
}

// ---- Who is here

const presence = { forge: null, stop: null };
/** What tells this browser from another that the same person is signed in on. It says nothing about either. */
function thisBrowser() {
  if (!localStorage.getItem("quicksilver.browser")) localStorage.setItem("quicksilver.browser", crypto.randomUUID?.() ?? String(Math.random()).slice(2));
  return localStorage.getItem("quicksilver.browser");
}

function attend(forge) {
  if (presence.forge === forge) return;
  presence.stop?.();
  presence.forge = forge;
  state.here = new Map([[me(), Infinity]]);
  if (!forge) return;
  const say = (channel) => sys.signal("Forge", forge, channel, { browser: thisBrowser() }).catch(() => {});
  const stop = sys.onSignal("Forge", forge, ({ channel, from, data }) => {
    // Hearing oneself from another browser is how this one learns that its person has a second device.
    if (from === me() && typeof data?.browser === "string" && data.browser !== thisBrowser() && localStorage.getItem("quicksilver.linked") !== me()) {
      localStorage.setItem("quicksilver.linked", me());
      // Somebody who waits for it sees it. Anybody else has it on their next visit, and nothing moves under them now.
      if (state.shown.device) {
        state.isLinked = true;
        render();
      }
    }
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

function people(forge) {
  const { members, names } = forge.fields;
  return Object.keys(members).sort((a, b) => names[a].localeCompare(names[b])).map((id) =>
    h("div", { class: "person", "data-here": state.here.has(id), "data-person": id, title: state.here.has(id) ? "Here now" : "Not here" },
      h("span", { class: "face" }, initials(names[id])),
      h("span", null, names[id], id === me() && " (you)"), h("small", { class: "label" }, members[id])));
}

function renderPeople() {
  const forge = currentForge(route());
  const el = document.querySelector("[data-people]");
  if (el && forge) el.replaceChildren(...people(forge));
}

// ---- Frames that stay while the rest is drawn again

const mounted = new Map(); // key -> { el, unmount }

/** The apps of a forge that this person can open, with their pages, as a page is told them: what each is used for besides (`provides`), and the slots it fills. */
function openApps(forge) {
  const { providers = {}, slots = {} } = forge.fields;
  return forge.fields.apps.flatMap((app) => {
    const known = shows(forge, app);
    if (!known || known.coming) return [];
    const pages = [known.main > 0 && { name: null, title: titled(forge, app), kind: "page" }, ...known.pages.map((p) => ({ name: p.name, title: p.title || worded(p.name), kind: p.kind }))].filter(Boolean);
    return [{
      name: app, title: titled(forge, app), pages,
      provides: Object.keys(providers).filter((what) => providers[what] === app).sort(),
      fills: Object.keys(slots).filter((slot) => slots[slot].split("/")[0] === app).sort(),
    }];
  });
}

// The frames that asked to hear when their place in the app, or the forge's people and apps, change.
const hearing = new Set(); // { what: "at" | "people", place, said, say }
// Where a page is does not make its people news.
const saidOf = (what, now) => (what === "at" ? now : JSON.stringify({ ...now, at: "" }));

/** Tell each frame that asked what is news to it. */
function tellFrames() {
  for (const one of hearing) {
    const now = one.what === "at" ? one.place.at() : one.place.who();
    if (now === null || saidOf(one.what, now) === one.said) continue;
    one.said = saidOf(one.what, now);
    one.say(now);
  }
}

/** Models write an app's main page as `index`. It is that, unless the app has a page of that very name. */
const mainIfIndex = (forge, app, page) => (page === "index" && !shows(forge, app)?.pages.some((p) => p.name === "index") ? undefined : page);

/** How a frame hears of where it is or who is there: `place` says both as they are now. */
const hearer = (place) => (what) => (say) => {
  // News is what differs from what the page was told when it opened.
  const one = { what, place, say, said: saidOf(what, what === "at" ? place.at() : place.who() ?? {}) };
  hearing.add(one);
  return () => hearing.delete(one);
};

/** What takes a page to a place in itself. `here` is whether the address is this page's now. */
const goesTo = (forge, app, page, place, here) => (where, replace) => {
  if (!here()) throw { status: 409, code: "no_place", why: "only a page that is open by itself has a place" };
  if (where === route().at) return;
  // The page knows where it went, and is not told.
  for (const one of hearing) if (one.what === "at" && one.place === place) one.said = where;
  const to = pageAt(forge(), app, page, where);
  if (replace) history.replaceState(history.state, "", to);
  // Going to where the person just came from is the step back: the list after a note, the folder after a file.
  else if (history.state?.from === to) history.back();
  else go(to);
};

/** What takes the number of things that an app says wait for this person. */
const counts = (forge, app) => (count) => {
  const key = `${forge}/${app}`;
  if ((state.badges.get(key) ?? 0) === count) return;
  state.badges.set(key, count);
  render();
};

/**
 * The same as `frameContext` for the page of an app that is shared with somebody who is not in its forge. It is told of
 * nobody but them, and there is nothing of the forge behind it: no agent, files or other app.
 */
function guestContext({ forge, app }, page) {
  const here = () => { const r = route(); return r.screen === "app" && r.forge === forge && r.app === app && (r.page ?? "") === (page ?? ""); };
  const place = {
    at: () => (here() ? route().at : ""),
    who: () => {
      const viewer = { id: me(), name: state.name || "You", role: "guest" };
      return { app, kind: "page", page: page ?? null, at: place.at(), viewer, forge: { id: forge, title: "" }, people: { [viewer.id]: { name: viewer.name, role: viewer.role } }, apps: [] };
    },
  };
  const hear = hearer(place);
  return {
    app, guest: true, page,
    forge: () => ({ id: forge, fields: {} }),
    hello: async () => place.who(),
    setAt: goesTo(() => ({ id: forge }), app, page, place, here),
    badge: counts(forge, app),
    follow: { at: hear("at"), people: hear("people") },
    extra: {
      navigate: (to) => {
        if (to?.app !== undefined && to.app !== app) throw { status: 404, code: "no_such_app", why: "You are a guest in this app, and go to no other from here." };
        go(pageAt({ id: forge }, app, mainIfIndex({ id: forge }, app, to?.page ?? undefined), to?.at ? String(to.at) : ""));
      },
    },
  };
}

function frameContext(forge, app, kind, page) {
  const current = () => forgeOf(forge.id) ?? forge;
  // Only a page that is open by itself is at a place: the one that the address names.
  const here = () => {
    const r = route();
    return kind === "page" && r.screen === "app" && r.forge === forge.id && r.app === app && (r.page ?? "") === (page ?? "");
  };
  const place = {
    at: () => (here() ? route().at : ""),
    who: () => {
      const now = forgeOf(forge.id);
      if (!now) return null;
      const { members, names } = now.fields;
      return {
        app, kind, page: page ?? null, at: place.at(),
        // The role is the one the forge's list has, which is where the node reads it at each request.
        viewer: { id: me(), name: names[me()], role: members[me()] },
        forge: { id: now.id, title: now.fields.title },
        // Those whom this one app is shared with are told apart by their role.
        people: { ...shares.guestsIn(now.id, app), ...Object.fromEntries(Object.keys(members).map((id) => [id, { name: names[id], role: members[id] }])) },
        apps: openApps(now),
      };
    },
  };
  const hear = hearer(place);
  return {
    app,
    forge: current,
    // A page asks to go somewhere in its own forge. Where that is, the shell says.
    navigate: ({ app: to, page: named, at: where, settings, manage, section }) => {
      const now = current();
      // A widget, and what fills a slot, is on the screen without anybody having opened it: it goes somewhere only from a press in it.
      if (kind !== "page" && !navigator.userActivation.isActive) throw { status: 403, code: "no_press", why: "a page that nobody opened by itself goes somewhere only when somebody presses something in it" };
      if (settings) return go(at(now, SETTINGS));
      if (manage) {
        if (!isAdmin(now)) throw { status: 403, code: "not_allowed", why: "Only an admin manages a forge." };
        // A part of Manage has an address of its own. Without one it is the first part.
        return go(at(now, section && Object.hasOwn(MANAGING, section) ? `${MANAGE}/${section}` : MANAGE));
      }
      if (to && !now.fields.apps.includes(to)) throw { status: 404, code: "no_such_app", why: "there is no such app in this forge" };
      go(to ? pageAt(now, to, mainIfIndex(now, to, named), where) : at(now));
    },
    // A page says where the person now is in it. That is a step in the browser's history, so Back undoes it.
    setAt: goesTo(current, app, page, place, here),
    badge: counts(forge.id, app),
    follow: { at: hear("at"), people: hear("people"), ...(kind === "chat" ? { "agent.begin": (say) => {
      const one = Object.assign((text) => say(text), { forge: forge.id });
      beginning.add(one);
      return () => beginning.delete(one);
    } } : {}) },
    extra: {
      looking: () => ({ ...lookingAt, at: lookingAt.app ? route().at ?? "" : "" }),
      // The box to write feedback in, over the screen. The keys for it are of the whole screen, and a page that opens
      // it by itself is what it is about.
      "feedback.open": ({ about, keys }) => saying.write(keys ? { near: { app, page } } : { about, from: { app, page, here } }),
      // What this page has at a point that the shell asked about.
      "feedback.pointed": ({ n, found }) => saying.pointed(n, found, { app, page, here }),
    },
    // Somebody picks files of the forge for this page, in a list that is the shell's (`quicksilver.files.pick`).
    pickFiles: (most) => {
      const now = current();
      const from = openApps(now).find((one) => one.provides.includes("files"))?.name;
      if (!from) throw { status: 404, code: "no_files", why: "This forge has no app with files for you to open." };
      if (!navigator.userActivation.isActive) throw { status: 403, code: "no_press", why: "a page asks for files only when somebody presses something in it" };
      if (document.querySelector("[data-pick-files]")) return [];
      return pickFiles({ h, follow: (record, fn) => host.follow(forge.id, from, record, fn), asks: titled(now, app), most }).then((rows) => rows.map((row) => ({ ...row, app: from })));
    },
    // A page has one of its own app's themes put on (`quicksilver.look.wear`): for whoever is looking, as their own
    // pick is, or for the whole forge, which an admin is asked about here and nobody else is offered.
    wear: async (id, wide) => {
      const now = current();
      const ref = `${app}/${id}`;
      if (wide && !isAdmin(now)) throw { status: 403, code: "not_allowed", why: "Only an admin picks the theme of a forge." };
      const read = await host.request(forge.id, app, "GET", `tdata/Theme('${encodeURIComponent(id)}')`).catch(() => null);
      const [kept] = keptThemes(read?.fields ? [{ id, fields: read.fields }] : []);
      if (!kept) throw { status: 404, code: "no_such_theme", why: "This app keeps no theme of that id." };
      if (wide && !confirm(`Make "${kept.fields.title}" the theme of ${now.fields.title}?\n\nEveryone here sees it, unless they picked one for themselves. ${titled(now, app)} asks for this.`)) throw { status: 403, code: "not_worn", why: "You did not change the forge's theme." };
      // The theme is known here before the move is answered, so that it is on the screen with the answer.
      const themes = state.appThemes.get(`${forge.id}/${app}`) ?? [];
      if (!themes.some((t) => t.id === id && t.fields.tokens === kept.fields.tokens)) state.appThemes.set(`${forge.id}/${app}`, [...themes.filter((t) => t.id !== id), kept].sort((a, b) => a.id.localeCompare(b.id)));
      if (wide) await sys.move("Forge", now.id, "set_theme", { theme: ref });
      else await sys.move("Forge", now.id, "look", { theme: ref });
      render();
      return { theme: ref, forge: wide };
    },
    // What a page may have shown inside it (frames.js): a page of an app of this same forge, which the viewer is
    // then given as themselves. With no page named it is the app's widget, or else its main page.
    // `main` asks for the main page even of an app that has a widget, and the page `index` is the main page too.
    embed: ({ app: to, page: asked, main }) => {
      const known = (forgeOf(forge.id) ?? forge).fields.apps.includes(to) ? shows(forge, to) : null;
      const page = mainIfIndex(forge, to, asked);
      const whole = known?.main ? { kind: "page" } : null;
      const found = !known || known.coming ? null : page ? known.pages.find((p) => p.name === page) : main || asked === "index" ? whole : known.pages.find((p) => p.kind === "widget") ?? whole;
      if (!found) throw { status: 404, code: "no_such_page", why: "this forge has no such page" };
      const size = found.kind === "widget" ? sizeInside(forgeOf(forge.id) ?? forge, to, found.name) : null;
      return { ctx: frameContext(forge, to, "embed", found.name), page: found.name, kind: found.kind, title: found.title || titled(forge, to), size };
    },
    hello: async () => {
      const now = place.who();
      if (!now) throw { status: 404, code: "no_such_forge", why: "this forge is not there for you" };
      return now;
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
    w.draw?.(mounted.get(key).el);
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
    } else if (w.nodeType === 1 && w.querySelector("[data-slot]") && cur?.nodeType === 1 && cur.tagName === w.tagName && cur.className === w.className && cur.dataset.screen === w.dataset.screen && cur.dataset.kept === undefined) {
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
  // What fills the chat slot and the inbox slot stays from screen to screen of a forge.
  const forge = keep && keep.split(":")[1];
  for (const [key, frame] of mounted) {
    if (keep && (key.startsWith(`${keep}|`) || key.startsWith(`chat:${forge}|`) || key.startsWith(`inbox:${forge}|`))) continue;
    frame.unmount();
    frame.el.remove();
    mounted.delete(key);
  }
}

// ---- What it looks like
//
// A forge has a theme and each person may have their own, by name: one that comes with Quicksilver, "/<id>"
// for one that the forge keeps in its own record, or "<app>/<id>" for a Theme record of an app of the forge.
// Whatever the name leads to is read by `compile`, value by value, so that a theme is plain values and nothing
// else. One whose colours are hard to tell apart is shown all the same, and whoever picks it is told which. The
// screens that are not of a forge (setting up, an invite, a device link) are always in the default theme.

const look = { said: "", on: null, lost: new Set() }; // `lost`: the font files of the theme that is on that did not come

/** The themes there are to pick from in a forge: `[{ ref, title }]`. */
function themeChoices(forge) {
  const { apps } = forge.fields;
  return [
    ...Object.entries(BUILT_IN).map(([ref, theme]) => ({ ref, title: theme.title })),
    ...Object.entries(forge.fields.themes ?? {}).map(([id, t]) => ({ ref: `/${id}`, title: t.title, kept: { id, by: t.by } })),
    ...apps.flatMap((app) => (state.appThemes.get(`${forge.id}/${app}`) ?? []).map((t) => ({ ref: `${app}/${t.id}`, title: `${t.fields.title} (${titled(forge, app)})` }))),
  ];
}

/** The theme that a name leads to in a forge, or null if it leads nowhere there. */
function themeNamed(ref, forge) {
  if (typeof ref !== "string" || ref === "") return null;
  if (Object.hasOwn(BUILT_IN, ref)) return { ref, title: BUILT_IN[ref].title, source: BUILT_IN[ref] };
  const cut = ref.indexOf("/");
  const [app, id] = [ref.slice(0, cut), ref.slice(cut + 1)];
  if (app === "") {
    const kept = Object.hasOwn(forge.fields.themes ?? {}, id) ? forge.fields.themes[id] : null;
    return kept ? { ref, title: kept.title, source: kept.tokens } : null;
  }
  const row = forge.fields.apps.includes(app) && state.appThemes.get(`${forge.id}/${app}`)?.find((t) => t.id === id);
  return row ? { ref, title: row.fields.title, source: row.fields.tokens } : null;
}

/** What `forge` looks like for this person: their own theme if they picked one, or else the forge's. */
function lookOf(forge) {
  const mine = forge?.fields.looks?.[me()];
  const chosen = (forge && (themeNamed(mine?.theme, forge) ?? themeNamed(forge.fields.theme, forge))) || { ref: DEFAULT, title: BUILT_IN[DEFAULT].title, source: BUILT_IN[DEFAULT] };
  return { ref: chosen.ref, mode: mine?.mode ?? "system", compiled: compile(chosen.source, chosen.title), forge };
}

/** The most of one font file of a theme's own: every frame is given a copy. */
const FONT_MOST = 1024 * 1024;
const ownFonts = new Map(); // `<forge>/<app>/<Record>/<id>` -> Promise<ArrayBuffer>

/** One font file that a theme brings, which an app of the forge keeps, read as whoever looks: `{ family, weight, data }`. */
async function ownFont(forge, { family, weight, file }) {
  const name = `${forge.id}/${file}`;
  const [app, record, id] = file.split("/");
  if (!ownFonts.has(name)) {
    ownFonts.set(name, door(forge, app).call("file", { record, id }).then((blob) => {
      if (blob.size > FONT_MOST) throw { code: "too_large", why: "A font file is at most 1 MiB." };
      return blob.arrayBuffer();
    }));
    ownFonts.get(name).catch(() => ownFonts.delete(name));
  }
  return { family, weight, data: await ownFonts.get(name) };
}

/** Put a look on the shell and on every frame, if it is not the one that is on already. */
function wear({ mode, compiled, forge = null }) {
  const said = message(compiled, mode);
  const own = said.files.length > 0 && forge ? (font) => ownFont(forge, font) : null;
  const key = JSON.stringify([said, own && forge.id]);
  if (key === look.said) return;
  look.said = key;
  look.on = { mode, compiled };
  apply(document, said);
  setLook(said, own);
  look.lost.clear();
  for (const font of own ? said.files : []) {
    own(font).then(({ family, weight, data }) => new FontFace(family, data, { weight, display: "swap" }).load()).then((face) => document.fonts.add(face)).catch(() => {
      if (look.said !== key) return;
      look.lost.add(font.file);
      render();
    });
  }
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    const dark = mode === "system" ? meta.media.includes("dark") : mode === "dark";
    meta.content = (dark ? compiled.dark : compiled.light)["color-chrome"];
  }
}

/** What an app's Theme records come to as themes to pick from: those that are kept, in one order. */
const keptThemes = (rows) => rows.filter((t) => t.fields?.status === "Kept" && typeof t.fields.title === "string" && typeof t.fields.tokens === "string")
  .map((t) => ({ id: t.id, fields: { title: t.fields.title.slice(0, 60), tokens: t.fields.tokens } })).sort((a, b) => a.id.localeCompare(b.id));

const worn = new Map(); // `<forge>/<app>` -> stop(): the apps whose Theme records this person is wearing one of

/**
 * A theme that is worn from an app's records (the person's own pick, or the forge's) is followed, so that it is on
 * the screen the moment somebody revises it.
 */
function followWorn(forge) {
  const apps = new Set([forge?.fields.looks?.[me()]?.theme, forge?.fields.theme].flatMap((ref) => {
    const app = typeof ref === "string" && ref.includes("/") ? ref.slice(0, ref.indexOf("/")) : "";
    return app && forge.fields.apps.includes(app) ? [`${forge.id}/${app}`] : [];
  }));
  for (const [name, stop] of worn) if (!apps.has(name)) stop(), worn.delete(name);
  for (const name of apps) {
    if (worn.has(name)) continue;
    const rows = new Map();
    worn.set(name, host.follow(...name.split("/"), "Theme", (changed, gone = []) => {
      for (const id of gone) rows.delete(id);
      for (const row of changed) rows.set(row.id, row);
      const themes = keptThemes([...rows.values()]);
      if (JSON.stringify(state.appThemes.get(name)) === JSON.stringify(themes)) return;
      state.appThemes.set(name, themes);
      render();
    }));
  }
}

function showLook(forge) {
  const now = lookOf(forge);
  wear(now);
  followWorn(forge);
  // What this browser wore last is what it starts in next time, before it has read anything.
  if (forge) localStorage.setItem("quicksilver.look", JSON.stringify({ mode: now.mode, light: now.compiled.light, dark: now.compiled.dark, fonts: now.compiled.fonts }));
}

/** Start as this browser last looked. What was kept is read like any theme. */
function wearKept() {
  try {
    const kept = JSON.parse(localStorage.getItem("quicksilver.look"));
    wear({ mode: MODES.includes(kept.mode) ? kept.mode : "system", compiled: compile({ tokens: kept.light, dark: kept.dark, fonts: kept.fonts }) });
  } catch {
    wear(lookOf(null));
  }
}

// Whether somebody has opened a place where a theme is picked. What an app's records are called takes a long answer,
// so no app is asked for its themes before that. One that is worn is followed by itself (`followWorn`).
let picking = false;
function pickThemes() {
  if (picking) return;
  picking = true;
  lookAtThemes();
}

/** Read the themes that the apps of the forge on screen keep: their records called Theme whose status is Kept. */
async function lookAtThemes(again = false) {
  const forge = currentForge(route());
  if (!picking || !forge || !state.loaded) return;
  let changed = false;
  const here = new Map(forge.fields.apps.map((app) => [`${forge.id}/${app}`, app]));
  for (const name of state.appThemes.keys()) if (!here.has(name)) changed = state.appThemes.delete(name) || changed;
  await Promise.all([...here].map(async ([name, app]) => {
    if (state.appThemes.has(name) && !again) return;
    const known = shows(forge, app);
    if (!known || known.coming) return;
    // Most apps keep no themes. What an app's records are called is asked first, so that none is asked for records
    // it does not have.
    const described = await host.request(forge.id, app, "GET", "openapi").catch(() => null);
    const rows = described?.paths?.["/tdata/Theme"] ? await door(forge, app).call("list", { record: "Theme", query: { top: 50 } }).catch(() => []) : [];
    const themes = keptThemes(rows);
    if (JSON.stringify(state.appThemes.get(name)) === JSON.stringify(themes)) return;
    state.appThemes.set(name, themes);
    changed = true;
  }));
  if (!changed) return;
  render();
  launcher.draw?.();
}

const swatches = (compiled) => h("span", { class: "swatches", "aria-hidden": "true" },
  ["color-ground", "color-surface", "color-band", "color-text", "color-muted", "color-primary", "color-accent"]
    .map((name) => h("i", { style: `background: light-dark(${compiled.light[name]}, ${compiled.dark[name]})` })));

/** What a theme calls something, as a person would: "color-muted" is "muted". */
const named = (token) => token.replace(/^color-/, "").replace(/-/g, " ");

/** Under a picker: which pairs of the picked theme's colours are hard to tell apart, if any are. */
function hardToRead(compiled) {
  const hard = compiled.hard ?? [];
  if (hard.length === 0) return null;
  const said = hard.slice(0, 3).map((p) => `${named(p.ink)} on ${named(p.on)} in the ${p.scheme} (${p.contrast} to 1)`);
  return h("p", { class: "note", role: "status", "data-theme-hard": hard.length },
    `${compiled.title || "This theme"} is used, and is hard to read in places: ${said.join(", ")}${hard.length > said.length ? `, and ${hard.length - said.length} more` : ""}.`);
}

function themeSelect(forge, label, current, first, pick) {
  const choices = themeChoices(forge);
  return h("label", { class: "grow" }, label,
    h("select", { "data-theme-pick": true, onchange: (e) => attempt(() => pick(e.target.value)) },
      first && h("option", { value: "", selected: !choices.some((c) => c.ref === current) }, first),
      choices.map((c) => h("option", { value: c.ref, selected: c.ref === current }, c.title))));
}

/** In the menu behind your own name: light or dark, and a theme of your own. */
function myLook(forge) {
  const mine = forge.fields.looks?.[me()] ?? { theme: "", mode: "system" };
  const theirs = themeNamed(forge.fields.theme, forge)?.title ?? BUILT_IN[DEFAULT].title;
  const set = (next) => sys.move("Forge", forge.id, "look", next);
  return h("div", { class: "look", "data-look": "mine" },
    h("div", { class: "field" }, h("span", { class: "label", id: "mode-label" }, "Light or dark"),
      h("div", { class: "segments", role: "group", "aria-labelledby": "mode-label" },
        MODES.map((mode) => h("button", { type: "button", "aria-pressed": String(mine.mode === mode), onclick: () => attempt(() => set({ mode })) }, mode === "system" ? "As my device" : worded(mode))))),
    themeSelect(forge, "Theme for you", themeNamed(mine.theme, forge)?.ref ?? "", `This forge's (${theirs})`, (theme) => set({ theme })),
    hardToRead(lookOf(forge).compiled));
}

/** For an admin: the theme of the forge, and the themes that were written for it. */
function forgeLook(forge) {
  const on = themeNamed(forge.fields.theme, forge);
  const shown = compile(on?.source ?? BUILT_IN[DEFAULT], on?.title);
  const kept = themeChoices(forge).filter((c) => c.kept);
  return h("section", { "data-manage": "look", "data-keep": "look" }, h("h3", null, "Look"),
    h("div", { class: "row" }, themeSelect(forge, "Theme of this forge", on?.ref ?? DEFAULT, null, (theme) => sys.move("Forge", forge.id, "set_theme", { theme })), swatches(shown)),
    forge.fields.theme && !on && h("p", { class: "quiet" }, "The theme that was picked is no longer there, so this is the default."),
    !shown.ok && h("p", { class: "error", "data-theme-refused": true }, `${shown.title || "This theme"} is not shown. ${shown.problems[0]}`),
    hardToRead(shown),
    shown.ok && shown.problems.length > 0 && h("p", { class: "quiet", "data-theme-left-out": true }, `Left out of ${shown.title}: ${shown.problems[0]}`),
    shown.files.some(({ file }) => look.lost.has(file)) && h("p", { class: "quiet", "data-theme-font-lost": true }, `A font file of ${shown.title} could not be read, so the next family in its list is used.`),
    h("p", { class: "quiet" }, "Everyone here sees it, unless they picked one for themselves. An app that keeps records called Theme offers them here too, and the forge keeps up to eight of its own."),
    kept.length > 0 && h("ul", null, kept.map((c) => h("li", { "data-theme": c.kept.id }, h("span", null, c.title, forge.fields.names[c.kept.by] && [" ", h("span", { class: "quiet" }, `by ${forge.fields.names[c.kept.by]}`)]),
      h("button", { class: "plain", "aria-label": `Let go of ${c.title}`, onclick: (e) => attempt(() => sys.move("Forge", forge.id, "drop_theme", { id: c.kept.id }), e.target) }, "Let go")))),
    h("details", { class: "more", open: state.shown.theme, ontoggle: (e) => { state.shown.theme = e.target.open; } }, h("summary", null, "Write a theme"),
      form(async ({ title, tokens }) => {
        try { JSON.parse(tokens); } catch (error) {
          throw { why: `Those values are not JSON (${String(error.message).slice(0, 120)}). “Start from” fills in a theme to change.` };
        }
        const read = compile(tokens, title);
        // A value that is not of its kind is said here, before it is kept. Colours that are hard to tell apart are
        // not a reason to refuse it: the picker says so once it is picked.
        if (!read.ok || read.problems.length > 0) throw { why: read.problems[0] };
        await sys.move("Forge", forge.id, "keep_theme", { id: sys.newId().slice(0, 12), title: title.trim(), tokens });
      },
      h("label", null, "What it is called", h("input", { name: "title", required: true, maxlength: 60 })),
      h("label", null, "Its values, as JSON", h("textarea", { name: "tokens", class: "snippet", required: true, rows: 6, maxlength: 4000, spellcheck: "false", placeholder: '{ "tokens": { "color-accent": "#0a7a5a", "radius-md": "8px" }, "dark": { "color-accent": "#5fd0a8" } }' })),
      h("div", { class: "row" }, h("button", null, "Keep it"),
        // Nobody knows the names by heart. The theme that is on is a whole one to change.
        h("button", { type: "button", class: "plain", "data-theme-start": true, onclick: (e) => {
          const from = on?.source ?? BUILT_IN[DEFAULT];
          let values = from;
          if (typeof from === "string") try { values = JSON.parse(from); } catch { values = BUILT_IN[DEFAULT]; }
          const field = e.target.form.elements.tokens;
          field.value = JSON.stringify({ tokens: values.tokens, dark: values.dark, fonts: values.fonts }, null, 1);
          field.focus();
        } }, `Start from ${on?.title ?? BUILT_IN[DEFAULT].title}`)))));
}

// ---- The bar, and the menu behind your own name

function meMenu(forge, inApp = false) {
  const name = forge.fields.names[me()];
  // Beside an app's own name and tabs there is less room, so on a narrow screen the initials stand for the name.
  return h("details", { class: inApp ? "menu in-app" : "menu", ontoggle: (e) => { if (e.target.open) pickThemes(); } },
    h("summary", { class: "button", "aria-label": "You" }, h("span", { class: "face" }, initials(name)), h("span", { class: "me-name" }, name)),
    h("div", { class: "sheet", "data-keep": "menu" },
      // On a narrow screen the sheet is as wide as the screen, and what went wrong is said in it and not over it.
      state.notice && h("p", { class: "error in-sheet", role: "alert" }, state.notice),
      h("nav", { class: "ways" },
        h("a", { class: "button", href: at(forge, SETTINGS) }, "Settings"),
        h("a", { class: "button", href: at(forge, FEEDBACK) }, "Feedback", saying.waiting() > 0 && ` (${saying.waiting()})`),
        isAdmin(forge) && h("a", { class: "button", href: at(forge, MANAGE) }, "Manage this forge"),
        switchButton("Switch forge", { class: "button" })),
      form(({ name: next }) => sys.move("Forge", forge.id, "rename", { name: next }),
        h("div", { class: "row" }, h("label", { class: "grow" }, "Your name here", h("input", { name: "name", required: true, maxlength: 40, value: name })), h("button", null, "Save"))),
      myLook(forge),
      otherDevice(),
      shares.mine().map((one) => h("a", { class: "button", href: shares.link(one) }, `${shares.titled(one)}, shared by ${one.by}`)),
      h("button", { type: "button", class: "plain", onclick: (e) => attempt(() => {
        notTheOnlyAdmin(forge, "leave");
        if (!confirm(`Leave ${forge.fields.title}? You will need an invite to come back.`)) return null;
        return sys.move("Forge", forge.id, "leave").then(() => noteForge(forge, true));
      }, e.target) }, `Leave ${forge.fields.title}`),
      h("button", { type: "button", class: "plain", onclick: () => confirm(signOutWords()) && session.leave() }, "Sign out")));
}

/** The same from elsewhere than the menu, which is opened at the link and its code for a camera. */
async function showDevice() {
  await offerDevice();
  requestAnimationFrame(() => { const menu = document.querySelector(".menu"); if (menu) { menu.open = true; menu.querySelector(".qr, .link")?.scrollIntoView({ block: "nearest" }); } });
}

/** Make a link that signs another device in as this person. */
async function newDeviceLink() {
  const [id, code] = [sys.newId(), sys.newId()];
  await sys.move("DeviceLink", id, "offer", { code });
  return deviceLink(id, code, state.forges.map((forge) => forge.fields.names[me()]).find(Boolean) ?? state.name);
}
/** Show one, in the menu and in Settings. */
async function offerDevice() { state.shown.device = await newDeviceLink(); }

/** The button that makes that link, and the link once there is one. */
const otherDevice = () => [
  h("button", { type: "button", onclick: (e) => attempt(offerDevice, e.target) }, "Sign in another device"),
  state.shown.device && [h("p", { class: "quiet" }, "Open this on the other device within ten minutes: point its camera here, or send it the link. It works once."), picture(state.shown.device, "The link to sign in with, as a QR code"), linkField(state.shown.device)],
];
/** The same in Settings, with the way that takes no link. */
const deviceSection = () => h("section", { "data-settings": "device" }, h("h3", null, "Your other devices"),
  ways.hasPasskey() && h("p", { class: "quiet" }, `On a device that shares your passkey, open ${location.host} and sign in with it. On any other, use a code:`),
  otherDevice());

/** From the app, where its frame makes no passkeys: have this device's browser make one. Named as it is, `index.html` is not the app's to open. */
async function toBrowser() {
  const link = await newDeviceLink();
  window.quicksilverApp.open(`${link.replace("#", "index.html#")}.passkey`);
}

/** For somebody who has nothing to sign in with again, until they do or say not now in this browser. */
function keepIn() {
  const later = `quicksilver.keep-in-later.${me()}`;
  if (!ways.needed() || localStorage.getItem(later)) return null;
  return h("section", { class: "keep-in panel", "data-keep-in": true, "aria-label": "Your way back in" },
    h("div", { class: "grow" }, h("strong", null, "You have no way back in yet"), h("p", { class: "quiet" }, `Only this ${window.quicksilverApp ? "app" : "browser"} knows you. A passkey signs you in again, and on your other devices.`)),
    h("div", { class: "row" }, ways.add(), h("button", { type: "button", class: "plain", onclick: () => { localStorage.setItem(later, "1"); render(); } }, "Not now")));
}

const deviceLink = (id, code, name) => `${location.origin}${location.pathname}#device=${id}.${code}.${wrapped(name)}`;

/** What signing out means, said before it is done: there is no password to come back with. */
function signOutWords() {
  const left = ways.left();
  if (left.length > 0) return `Sign out of this browser? To come back, use ${left.join(" or ")}.`;
  const back = "This browser will forget you, and there is no password to come back with. To be you again here you need a passkey (add one in Settings first), or a link from “Sign in another device”, made in a browser that is still signed in. If this is the only one, do that first, or you are locked out.";
  // An owner of the server has one more way, on the machine itself.
  return `Sign out of this browser? ${back}${state.mayFound ? " As an owner of this server you can also get a new link on the machine Quicksilver runs on (quicksilver sign-in owner-link), or from another owner." : ""}`;
}

/** End every session of this person's, here too. The gateway hears of it from the record, and refuses what they held. */
async function signOutEverywhere() {
  const left = ways.left();
  const back = left.length > 0 ? `To come back, use ${left.join(" or ")}.` : `You have no way to sign in again: add a passkey first, or you are locked out until ${state.mayFound ? "you get a link on the machine Quicksilver runs on (quicksilver sign-in owner-link), or from another owner" : "an owner of this server sends you a link"}.`;
  if (!confirm(`Sign out everywhere, in every browser and app and in this one too? ${back}`)) return;
  await sys.move("Person", me(), "sign_out_everywhere");
  await session.leave();
}

const everywhereSection = () => h("section", { "data-settings": "everywhere" }, h("h3", null, "Sign out everywhere"),
  h("p", { class: "quiet" }, "If you lost a device, or somebody else may be signed in as you. It takes a few seconds and ends every sign-in of yours, this one too. If you do not know one of your ways to sign in, remove it here first. The keys of your agents and machines go on until you take them back."),
  h("button", { type: "button", onclick: (e) => attempt(signOutEverywhere, e.target) }, "Sign out everywhere"));

/** Which forge this is, which is also the way to another. */
const forgeSwitch = (forge) => h("h1", null, switchButton(forge.fields.title, { "data-forge": forge.id }));

/** The bar of a screen of the shell's own that is not the home screen. */
const barOf = (forge, title) => [h("header", { class: "bar" },
  homeButton(forge), h("h1", { class: "grow" }, title), launcherButton(), inboxButton(forge), saying.button(), meMenu(forge, true)), inboxSlot(forge)];

// ---- Home

/** The pages that fill a slot of the shell here, as "app/page" or "app" for an app's main page. */
const inSlots = (forge) => new Set(Object.values(forge.fields.slots ?? {}));
const SLOTS = {
  chat: { title: "Chat", where: "At the foot of every screen of this forge." },
  inbox: { title: "Inbox", where: "Behind a button on the bar of every screen, with the count that its app says waits for you." },
  home: { title: "Home", where: "In place of the people, widgets and apps of the home screen." },
};

/**
 * The widgets of the home screen. Each has the room that its size says (sizes.js), whatever it shows and before it is there, so
 * nothing on the screen moves as they come or change. What fills the inbox is first if it is one: it is what waits for the person.
 */
function widgetTiles(forge) {
  const wanted = [];
  const sizeNow = (app, page) => sizesFor(forgeOf(forge.id) ?? forge, me(), app, page);
  const resizeWidget = (app, page, size) => attempt(() => sys.move("Forge", forge.id, "size_widget", { app, page, size }));
  const { inbox, ...others } = forge.fields.slots ?? {};
  const elsewhere = new Set(Object.values(others));
  for (const app of forge.fields.apps) {
    // A page that fills another slot is on the screen already, and is no tile as well.
    for (const page of shows(forge, app)?.pages.filter((p) => p.kind === "widget" && !elsewhere.has(`${app}/${p.name}`)) ?? []) {
      wanted[inbox === `${app}/${page.name}` ? "unshift" : "push"]({
        key: `${app}|${page.name}|${page.version}|${forge.fields.members[me()]}`,
        isResizable: sizeNow(app, page.name).offered.length > 1,
        make: () => h("article", { class: "tile card", "data-widget": `${app}/${page.name}` }, h("header")),
        mount: (el) => mountFrame(el, host, frameContext(forge, app, "widget", page.name), {
          page: page.name, title: page.title || page.name, size: () => sizeNow(app, page.name).size,
        }),
        // The frame stays as it is, and the tile around it is as the size and the screen are now.
        draw: (el) => {
          const { offered, size } = sizeNow(app, page.name);
          el.dataset.size = size;
          const title = page.title || worded(page.name);
          el.querySelector("header").replaceChildren(...[
            h("h3", null, h("a", { href: at(forge, `/${app}`) }, title)),
            state.shown.sizes && offered.length > 1
              ? h("span", { class: "segments", role: "group", "aria-label": `Size of ${title}` }, offered.map((one) => h("button", {
                type: "button", "aria-pressed": String(one === size), "aria-label": worded(one), "data-size-pick": one, onclick: () => resizeWidget(app, page.name, one),
              }, one[0].toUpperCase())))
              : h("span", { class: "from" }, titled(forge, app)),
          ]);
        },
      });
    }
  }
  return wanted;
}

/** The pages of an app that are opened by themselves: not the ones that fill a slot. */
function pagesOf(forge, app) {
  const known = shows(forge, app);
  const elsewhere = inSlots(forge);
  return {
    known,
    main: known?.main > 0 && !elsewhere.has(app),
    pages: (known?.pages ?? []).filter((p) => p.kind === "page" && !elsewhere.has(`${app}/${p.name}`)),
    fills: Object.entries(forge.fields.slots ?? {}).filter(([, with_]) => with_.split("/")[0] === app).map(([slot]) => slot),
  };
}

function appTiles(forge) {
  return forge.fields.apps.map((app) => {
    const { known, main, pages, fills } = pagesOf(forge, app);
    // An app that is on the screen in a slot, and has nothing else to open, is no tile as well.
    if (known && !known.coming && !main && pages.length === 0 && fills.length > 0) return null;
    const waits = state.badges.get(`${forge.id}/${app}`) ?? 0;
    // The whole tile opens the app: its Open link is stretched over it, and the other pages lie on top.
    return h("article", { class: "tile app card", "data-app": app },
      h("h3", null, titled(forge, app), waits > 0 && h("span", { class: "count", "data-badge": waits, "aria-label": `${waits} waiting` }, String(waits)), isPublic(forge, app) && h("span", { class: "badge warn", "data-public": true, title: "Anybody who has its address can open this app without signing in." }, "Public")),
      known?.coming && h("p", { class: "quiet" }, "On its way…"),
      h("div", { class: "pages" },
        main && h("a", { class: "button whole", href: at(forge, `/${app}`) }, "Open"),
        pages.map((p) => h("a", { class: "button", href: at(forge, `/${app}/${p.name}`) }, p.title || worded(p.name))),
        known && !known.coming && !main && pages.length === 0
          && h("span", { class: "quiet" }, "No page yet")));
  }).filter(Boolean);
}

/** Building an app takes an editor or an admin, and something that answers them. */
const mayBuild = (forge) => ["editor", "admin"].includes(forge.fields.members[me()]) && !!slotOf(forge, "chat");
const STARTER = "Let's build an app that ";

/** The ways to more apps: a template, for an admin to install, and one of your own, which the agent is asked for. */
function moreApps(forge) {
  const template = isAdmin(forge) && h("a", { href: at(forge, `${MANAGE}/apps`), "data-install-way": true }, "Use a template");
  const own = mayBuild(forge) && h("button", { type: "button", class: "plain", "data-build-way": true, onclick: () => beginMessage(forge, STARTER) }, template ? "build your own" : "Build your own");
  return (template || own) && h("span", { class: "more-apps" }, template, template && own && " or ", own);
}

/** Put the start of a message in the chat bar, for the person to finish. */
function beginMessage(forge, text) {
  document.querySelector("[data-slot-chat] iframe")?.focus();
  for (const say of beginning) if (say.forge === forge.id) say(text);
}
const beginning = new Set(); // what each page in a chat slot that can be handed the start of a message is told it with

// ---- The first things to do in a forge, for whoever runs it

const putAway = (forge) => `quicksilver.started.${forge.id}.${me()}`;
const hasSteps = (forge) => isAdmin(forge) && !localStorage.getItem(putAway(forge));

/**
 * What an admin does first in a forge, each said to be done when the forge's own records show that it is. Nothing
 * is kept about the steps themselves. The list goes when all are done, or when it is put away in this browser.
 */
function firstSteps(forge) {
  if (!hasSteps(forge)) return null;
  const { apps, members, invites = {}, wanted = {} } = forge.fields;
  const chats = slotOf(forge, "chat");
  const pays = connectionFor(state.connections, forge, me());
  // A new forge starts with an app to chat in. Adding one is having another.
  const own = apps.filter((app) => app !== chats?.app);
  const steps = [
    { id: "model", title: "Connect a model", done: !!pays,
      say: pays ? `${pays.fields.title} pays for your chats here.` : "The agent needs one to think with. Use an API key, a subscription, or an agent program you already have.",
      act: h("a", { class: "button", href: at(forge, SETTINGS) }, "Connect") },
    { id: "app", title: "Add an app", done: own.length > 0,
      say: own.length > 0 ? `${forge.fields.title} has ${own.slice(0, 3).map((app) => titled(forge, app)).join(", ")}${own.length > 3 ? " and more" : ""}.` : Object.keys(wanted).length > 0 ? "One is on its way." : "Start from a template (tasks, notes, files, polls) and change it as you like, or have the agent build one.",
      act: h("a", { class: "button", href: at(forge, `${MANAGE}/apps`) }, "See the templates") },
    { id: "invite", title: "Invite somebody", done: Object.keys(members).length > 1,
      say: Object.keys(members).length > 1 ? `${Object.keys(members).length} people are here.` : Object.keys(invites).length > 0 ? "A link is made. It is done when they have opened it." : "A link lets one person in. No account is needed.",
      act: h("a", { class: "button", href: at(forge, `${MANAGE}/people`) }, "Make a link") },
    { id: "device", title: "Add a second device", done: (state.isLinked ??= localStorage.getItem("quicksilver.linked") === me()),
      say: "Your phone, say. Make a code here and open it there.",
      act: h("button", { type: "button", "data-step-device": true, onclick: (e) => attempt(showDevice, e.target) }, "Link a device") },
    chats && { id: "chat", title: "Message the agent", done: state.runs.some((r) => r.fields?.user === me() && r.fields.forge === forge.id),
      say: "In the chat bar at the foot of every screen: “What can you do here?”, or “Build us a meal planner”." },
  ].filter(Boolean);
  const left = steps.filter((step) => !step.done).length;
  if (left === 0) return null;
  return h("section", { class: "first", "data-first-steps": left, "aria-label": "Getting started" },
    h("header", null, h("h2", null, "Getting started"), h("span", { class: "quiet" }, `${steps.length - left} of ${steps.length} done`),
      h("button", { type: "button", class: "plain", "aria-label": "Put this list away", onclick: () => { localStorage.setItem(putAway(forge), "1"); render(); } }, icon("close"))),
    h("ol", null, steps.map((step) => h("li", { "data-step": step.id, "data-done": step.done },
      h("span", { class: "tick", "aria-hidden": "true" }, step.done ? "✓" : ""),
      h("div", { class: "grow" }, h("strong", null, step.title, step.done && h("span", { class: "quiet" }, " (done)")), h("p", { class: "quiet" }, step.say)),
      !step.done && step.act))));
}

/** What stands where a part of a screen is when that part is not there. */
const away = () => h("div", { hidden: true });

const homeDrawn = Promise.withResolvers(); // once the home screen was, or is not waited for any longer

/**
 * Whether all is known that says which parts the home screen has. Until then it is not drawn: what came later would
 * push the rest from under a finger. Once it was drawn it stays, and what is new comes to it as it happens.
 */
function homeKnown(forge) {
  const isKept = ways.known(); // asked first, so that it is on its way with the rest
  const steps = !hasSteps(forge) || (state.heard.has("Connection") && state.heard.has("Run"));
  const known = state.homes.has(forge.id) || state.heard.has("late")
    || (isKept && steps && forge.fields.apps.every((app) => shows(forge, app)) && waiting(forge).every(([id]) => state.mayDo.has(id)));
  if (known) {
    state.homes.add(forge.id);
    homeDrawn.resolve();
  }
  return known;
}

function homeScreen(forge) {
  // As the page is before the shell's script is there (index.html, early.js).
  if (!homeKnown(forge)) return [
    h("header", { class: "bar" }, mark(), h("div", { class: "grow where" }, forgeSwitch(forge)), launcherButton(), saying.button(), meMenu(forge)),
    h("main", { class: "opening", "aria-busy": "true" }, h("p", { class: "quiet", role: "status" }, "Opening…"), forge.fields.apps.map(() => h("i", null))),
    chatSlot(forge),
    toast(),
  ];
  const filled = slotOf(forge, "home");
  const chats = forge.fields.slots?.chat;
  let body;
  if (filled) {
    // The forge's own home: a page of one of its apps, where the shell would have put people, widgets and apps.
    body = syncFrames(`home:${forge.id}`, [{
      key: `${filled.app}|${filled.page ?? ""}|${filled.version}|${forge.fields.members[me()]}`,
      make: () => h("div", { class: "home-slot", "data-slot-home": filled.app }),
      mount: (el) => mountFrame(el, host, frameContext(forge, filled.app, "home", filled.page), { page: filled.page, title: forge.fields.title }),
    }]);
  } else {
    const tiles = widgetTiles(forge);
    const isResizable = tiles.some((tile) => tile.isResizable);
    const widgets = syncFrames(`home:${forge.id}`, tiles);
    tellSizes();
    const apps = appTiles(forge);
    body = [
      h("section", null, h("h2", null, "People"), h("div", { class: "people", "data-people": true }, people(forge))),
      widgets.length > 0 && h("section", null,
        h("div", { class: "section-head" }, h("h2", null, "At a glance"), isResizable && h("button", { type: "button", class: "plain", "data-sizes": true, "aria-pressed": String(!!state.shown.sizes), onclick: () => { state.shown.sizes = !state.shown.sizes; render(); } }, state.shown.sizes ? "Done" : "Sizes")),
        h("div", { class: "grid widgets", "data-widgets": true }, widgets)),
      h("section", null,
        h("div", { class: "section-head" }, h("h2", null, "Apps"), moreApps(forge)),
        apps.length > 0 ? h("div", { class: "grid apps" }, apps)
          : h("p", { class: "empty" }, "No apps yet.", !isAdmin(forge) && !mayBuild(forge) && " An admin of this forge can add one.")),
      shares.mine().length > 0 && shares.withMe(),
    ];
  }
  return [
    h("header", { class: "bar" }, mark(), h("div", { class: "grow where" }, forgeSwitch(forge), filled && appsWay(forge)), launcherButton(), inboxButton(forge), saying.button(), meMenu(forge, !!filled)),
    inboxSlot(forge),
    // Each part that comes and goes keeps its place while it is away, so that nothing under it moves: a frame
    // that is moved loads again.
    h("main", { class: filled ? "home filled" : "home" },
      keepIn() ?? away(),
      firstSteps(forge) ?? away(),
      requestsSection(forge) ?? away(),
      body,
      // Nothing was put in the chat slot. Whoever could put something there is told where, and nobody else.
      !chats && isAdmin(forge) && h("p", { class: "quiet", "data-chat-hint": true }, "There is no agent to chat with here yet. ", h("a", { href: at(forge, `${MANAGE}/apps`) }, "Add an agent from the templates"), ".")),
    chatSlot(forge),
    toast(),
  ];
}

// ---- Your own settings in a forge: provider connections, and agents of your own

/** What `models.js` draws with. */
const ui = { h, copyButton, form, attempt, state, me, isAdmin, titled, shows, request: (...asked) => host.request(...asked), tokenFor: (forge, app) => session.tokenFor(forge, app), render: () => render(), get sys() { return sys; } };
const ways = signingIn({ ...ui, session, getSys: () => sys, toBrowser,
  // One that was taken away is nobody's, so no change to it is told to whoever had it.
  readAgain: () => host.refresh("") });
const shares = sharing({ ...ui, getSys: () => sys, go, route, forgeOf, currentForge, linkField, copyButton, picture, dayOf, worded, single, mark, barOf, chatSlot, toast, nameField, orSignIn, ways, keepIn, otherDevice, signOutWords, session, host, AFTER, mayBuild, mayFound: () => state.mayFound || state.maySignUp,
  // An app's agent writes its rules. The chat bar takes the start of a message on every screen of the forge.
  ask: beginMessage, frames: syncFrames, mount: (el, one, page) => mountFrame(el, host, guestContext(one, page), { page, title: shares.titled(one) }) });
const removing = removals({ ...ui, getSys: () => sys, sayDone });
const owning = owners({ ...ui, getSys: () => sys, linkTo: deviceLink, linkField, picture, removals: removing });

/**
 * Where an agent that runs somewhere else reaches Quicksilver, and what it is told to send. This is the one place that
 * says so: the address field, the settings to paste and the sentence above them are all made from it.
 */
const outside = {
  address: () => state.service?.fields.tools ?? "",
  settings: (key) => ({ mcpServers: { quicksilver: { type: "http", url: outside.address(), headers: { Authorization: `Bearer ${key}` } } } }),
};

const slugOf = (name) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "agent";
// The gateway takes 16 names. One is Quicksilver's own automaton, where the agent finds the guide and reads feedback.
const appsForKey = (forge) => forge.fields.apps.filter((app) => !shows(forge, app)?.coming).slice(0, 15);

/** Take back a key. One for the whole forge is its forge's to end, so that the forge's list of them stays true. */
const dropKey = (forge, id, wide) => (wide ? sys.move("Forge", forge.id, "end_key", { key: id }) : sys.move("AgentKey", id, "revoke"));

/**
 * Write down a key of this person's for an agent that runs somewhere else, and answer with its id. One for the whole forge waits for an
 * admin, which `yes` says at once for an admin. `client` is where a program that signs in comes from.
 */
async function askKey(forge, name, { wide, client = "", yes = () => true }) {
  if (!wide && appsForKey(forge).length === 0) throw new Error("There is no app here yet for a key to be for. A key for the whole forge needs none.");
  const id = sys.newId();
  await sys.move("AgentKey", id, wide ? "make_wide" : "make", { name, forge: forge.id, client });
  if (!wide) return id;
  try {
    await sys.move("Forge", forge.id, "want_key", { key: id, name });
  } catch (error) {
    await sys.move("AgentKey", id, "revoke").catch(() => {});
    throw error;
  }
  if (isAdmin(forge) && yes()) await sys.move("Forge", forge.id, "approve_key", { key: id });
  return id;
}

/** Have the gateway give the key with that record, or with `code` a code that it is fetched with. */
const giveKey = (forge, id, name, { wide, code }) => (wide ? session.forgeKey(id, forge.id, slugOf(name), { code }) : session.agentKey(id, forge.id, [...appsForKey(forge), `${SYSTEM_TENANT}/${SYSTEM}`], slugOf(name), { code }));

const allowScreen = lettingIn({ ...ui, sleep, single, entrance, signUpCard, nowhereScreen, appsForKey, askKey, giveKey, dropKey, currentForge, forgeOf, address: () => outside.address(),
  signInFirst: (title, lead) => card("section", title, lead, null, signInFirst()), isHere: (asked) => route().asked === asked, wideWords: (...of) => wideWords(...of) });

/** What a key for the whole forge lets its agent do, said of whoever the agent is for. */
const wideWords = (whose, they) => `use and change every app here as ${whose}, the ones to come included, and build new ones if ${they} an editor or an admin`;

/** Give an agent that runs somewhere else a key to this forge's apps, with the role its person has. */
function connect(forge) {
  const given = state.shown.key?.forge === forge.id && state.shown.key;
  // A key that an admin ended is out of its person's sight, which no socket tells. The forge's own list does.
  const keys = state.keys.filter((k) => k.fields.forge === forge.id && k.fields.status === "Live" && (!k.fields.wide || forge.fields.keys?.[k.id]));
  const address = outside.address();
  const config = given && JSON.stringify(outside.settings(given.key), null, 2);
  return h("section", { class: "wide", "data-connect": true, "data-keep": "connect" }, h("h3", null, "An agent of your own"),
    h("p", { class: "quiet" }, `An agent that runs somewhere else uses and changes the apps of ${forge.fields.title} over MCP, as you, with the role you have at that moment. It is for the apps that are here now, or for the whole forge once an admin approves that, until you take it back. One that signed in stays for as long as it is used once in 30 days, and a key that you made lasts 30 days.`),
    address && [h("h4", { class: "label" }, "One that can sign in"),
      h("p", null, "Add this address in it, as an MCP server or connector. It sends you here to say yes, and is then in the list below."),
      linkField(address),
      h("h4", { class: "label" }, "One that takes a key")],
    form(async ({ agent, wide }) => {
      const name = agent.trim();
      const id = await askKey(forge, name, { wide: !!wide, yes: () => confirm(`You are an admin here, so you can approve this yourself. Let "${name}" ${wideWords("you", "you are")}?`) });
      if (wide) return;
      try {
        state.shown.key = { forge: forge.id, id, name, key: (await giveKey(forge, id, name, {})).key };
      } catch (error) {
        await sys.move("AgentKey", id, "revoke").catch(() => {});
        throw error;
      }
    }, h("div", { class: "row" }, h("label", { class: "grow" }, "What the agent is called", h("input", { name: "agent", required: true, maxlength: 60, placeholder: "My laptop's agent" })), h("button", null, "Make a key")),
    h("label", { class: "check" }, h("input", { type: "checkbox", name: "wide", value: "1" }),
      h("span", { class: "quiet" }, `For the whole forge: this agent can ${wideWords("you", "you are")}. An admin of ${forge.fields.title} approves it first.`))),
    given && [
      h("h4", { class: "label", "data-key-shown": given.id }, `The key of ${given.name}`),
      h("p", null, given.wide ? "The agent sends the key as its Bearer token with each POST to the address. It reaches every app of this forge, and builds a new one with one call. It is told how to begin when it connects, and where Quicksilver's guide to building apps is." : "This is shown once. The agent sends the key as its Bearer token with each POST to the address."),
      h("label", null, "Address", linkField(address)),
      h("label", { "data-secret": "" }, "Key", linkField(given.key)),
      h("label", null, "For an MCP client's settings", h("textarea", { class: "snippet", readonly: true, rows: 10, "aria-label": "MCP settings", onfocus: (e) => e.target.select() }, config)),
      h("div", { class: "row" }, copyButton(config, "Copy the settings"),
        h("button", { type: "button", class: "plain", onclick: () => { state.shown.key = null; render(); } }, given.wide ? "Hide the key" : "I have it, hide it")),
    ],
    keys.length > 0 && h("ul", null, keys.map((k) => {
      const approved = k.fields.wide && k.fields.approved_by;
      return h("li", { "data-key": k.id, "data-key-state": !k.fields.wide ? "apps" : approved ? "approved" : "waiting" }, h("span", { class: "grow" }, k.fields.name, k.fields.client && h("span", { class: "quiet" }, ` signed in from ${k.fields.client}`)),
        k.fields.wide && h("span", { class: `badge ${approved ? "good" : "ring"}` }, approved ? "For the whole forge" : "Waits for an admin"),
        approved && !k.fields.client && h("button", { class: "plain", onclick: (e) => attempt(async () => {
          state.shown.key = { forge: forge.id, id: k.id, name: k.fields.name, wide: true, key: (await giveKey(forge, k.id, k.fields.name, { wide: true })).key };
        }, e.target) }, "Show the key"),
        h("button", { class: "plain", onclick: (e) => attempt(async () => {
          await dropKey(forge, k.id, k.fields.wide);
          if (state.shown.key?.id === k.id) state.shown.key = null;
        }, e.target) }, "Take back"));
    })));
}

/** What this server's apps may reach besides the public internet, for its owners. It is changed where the server runs, and by nobody here. */
function reachOf(forge) {
  const reaches = state.service?.fields?.reaches;
  if (typeof reaches !== "string") return null;
  const all = reaches.split("\n").filter(Boolean).map((line) => line.split(" "));
  const whose = (id) => (id ? state.forges.find((one) => one.id === id)?.fields.title ?? id : "every forge");
  return h("section", { "data-reaches": true }, h("h2", null, "What apps can reach"), h("div", { class: "manage-body" }, h("section", { class: "wide" },
    h("p", null, all.length ? "Apps and model connections on this server reach the public internet, and these private addresses:" : "Apps and model connections on this server reach the public internet, and nothing on your own network or on the server itself."),
    all.length > 0 && h("ul", null, all.map(([address, id]) => h("li", null, h("code", null, address), h("span", { class: "quiet" }, `for ${whose(id)}`)))),
    h("p", { class: "quiet" }, "To let them reach something on your network, run ", h("code", null, "quicksilver outbound add 192.168.1.20:8123"), " on the server, with that thing's address."))));
}

function settingsScreen(forge) {
  return [
    barOf(forge, "Settings"),
    h("main", { class: "home", "data-screen": "settings" },
      h("section", null, h("h2", null, `Models in ${forge.fields.title}`), models(ui, forge)),
      ways.section([deviceSection(), everywhereSection()]),
      h("section", null, h("h2", null, "Agents from outside"), h("div", { class: "manage-body" }, connect(forge))),
      owning.behind(),
      reachOf(forge),
      ways.server(),
      owning.signUp(),
      owning.open(),
      owning.forges(),
      owning.section()),
    chatSlot(forge),
    toast(),
  ];
}

// ---- Managing a forge, for its admins

/** Whether an app has an agent of its own to trust, which its template says. One that came from no template may have one. */
const hasAgent = (app) => state.templates.find((t) => t.id === app)?.fields.agent !== false;

function lookAtManage() {
  const r = route();
  const forge = currentForge(r);
  if (r.screen === "manage" && forge && isAdmin(forge)) pickThemes();
}

/** What a forge is called, for its admins to change. */
function forgeName(forge) {
  return h("section", { "data-manage": "name", "data-keep": "name" }, h("h3", null, "Name"),
    form(({ title }) => sys.move("Forge", forge.id, "retitle", { title: title.trim() }),
      h("div", { class: "row" }, h("label", { class: "grow" }, "What this forge is called", h("input", { name: "title", required: true, maxlength: 60, value: forge.fields.title })), h("button", null, "Rename"))));
}

/** The end of a forge, for any of its admins. */
const forgeEnd = (forge) => h("section", { "data-manage": "delete", "data-keep": "delete" }, h("h3", null, "Delete this forge"),
  h("p", { class: "quiet" }, "Its apps go, with all that is in them, for everybody here. So do its chats, files, invites and keys. You are told what there is before you say yes."),
  removing.panel({ forge: forge.id }) || h("div", { class: "row" }, removing.button({ forge: forge.id }, forge.fields.title, "Delete this forge")));

function appsOf(forge) {
  const { apps, away: gone, wide = [], used = {} } = forge.fields;
  const trusted = apps.filter((app) => wide.includes(app) || hasAgent(app));
  return h("section", { "data-manage": "apps", "data-keep": "apps" }, h("h3", null, "Apps"),
    apps.length + gone.length === 0 && h("p", { class: "quiet" }, "There is none yet. Install a template, or ask an agent to build one: it lands here by itself."),
    trusted.length > 0 && h("p", { class: "hint" }, "An agent that acts forge-wide may use and change every app here, and build new ones, as whoever it works for."),
    h("ul", null,
      apps.map((app) => h("li", { class: "stack", "data-app-row": app, "data-wide": wide.includes(app) },
        h("div", { class: "row" },
          h("span", { class: "grow" }, titled(forge, app)),
          used[app] > 0 && h("span", { class: "quiet num", "data-used": used[app] }, `${count(used[app])} tokens`),
          shares.button(forge, app),
          h("button", { class: "plain", "aria-label": `Put away ${titled(forge, app)}`, onclick: (e) => attempt(() => sys.move("Forge", forge.id, "put_away", { app }), e.target) }, "Put away")),
        owning.behindOf(forge.id, app),
        trusted.includes(app) && h("label", { class: "check" },
          h("input", { type: "checkbox", checked: wide.includes(app), "aria-label": `Let the agent of ${titled(forge, app)} act in every app of this forge`, onchange: (e) => attempt(() => sys.move("Forge", forge.id, "trust", { app, wide: e.target.checked })) }),
          h("span", { class: "quiet" }, "Its agent acts forge-wide"))))),
    gone.length > 0 && [
      h("h4", { class: "label" }, "Put away"),
      h("p", { class: "hint" }, "Nobody can open or use these. What is in them is kept, and is there again when you bring one back."),
      h("ul", null, gone.map((app) => h("li", { "data-away": app }, h("span", { class: "quiet" }, titled(forge, app)),
        h("button", { "aria-label": `Bring back ${titled(forge, app)}`, onclick: (e) => attempt(() => sys.move("Forge", forge.id, "bring_back", { app }), e.target) }, "Bring back"))))]);
}

/** The address of an app for people who are not signed in (`public.js`). */
const publicLink = (forge, app) => `${location.origin}${location.pathname.replace(/[^/]*$/, "")}public.html#/${forge.id}/${app}`;
/** Whether people who are not signed in may open an app now: its forge has it open, and the server lets it. */
const isPublic = (forge, app) => state.install?.public_apps === true && (forge.fields.public_apps ?? []).includes(app);

const PUBLIC_RULES = { off: "No public apps", approval: "Public once an admin approves", open: "Public without approval" };

/** Which apps of the forge are open to people who are not signed in, and which would be. */
function publicOf(forge) {
  const { apps, public_rule: rule = "off", public_apps: open = [], for_public: made = [] } = forge.fields;
  const allowed = state.install?.public_apps === true;
  const listed = apps.filter((app) => made.includes(app));
  const move = (name, app) => (e) => attempt(() => sys.move("Forge", forge.id, name, { app }), e.target);
  return h("section", { "data-manage": "public", "data-keep": "public" }, h("h3", null, "Public apps"),
    h("p", { class: "hint" }, "A public app opens for anybody who has its address, without signing in. They can do in it what its own rules give to people who are not signed in, and nothing else here."),
    !allowed && h("p", { class: "quiet", "data-public-off": true }, "This server has public apps turned off, so none is open now. An owner of the server turns them on under Settings."),
    h("label", null, "In this forge",
      h("select", { "data-public-rule": true, onchange: (e) => attempt(() => sys.move("Forge", forge.id, "set_public", { rule: e.target.value })) },
        Object.entries(PUBLIC_RULES).map(([value, title]) => h("option", { value, selected: value === rule }, title)))),
    listed.length === 0 ? h("p", { class: "quiet" }, "No app here is made for people who are not signed in. Ask an agent to make one public.") : h("ul", null, listed.map((app) => h("li", { class: "stack", "data-public-app": app, "data-state": open.includes(app) ? "open" : "closed" },
      h("div", { class: "row" },
        h("span", { class: "grow" }, titled(forge, app)),
        open.includes(app) ? h("span", { class: allowed ? "badge warn" : "badge" }, allowed ? "Public" : "Closed by the server") : h("span", { class: "badge ring" }, rule === "approval" ? "Waits for a yes" : "Not public"),
        open.includes(app) ? h("button", { class: "plain", "aria-label": `Close ${titled(forge, app)} to the public`, onclick: move("close_app", app) }, "Close")
          : rule !== "off" && h("button", { "aria-label": `Open ${titled(forge, app)} to the public`, onclick: move("open_app", app) }, "Make public")),
      open.includes(app) && linkField(publicLink(forge, app))))));
}

/** The apps that a forge can have a copy of, and the copies that are on their way. */
function catalogOf(forge) {
  const { apps, away: gone, trouble, wanted = {} } = forge.fields;
  const templates = state.templates.filter((t) => t.fields.title).sort((a, b) => a.fields.title.localeCompare(b.fields.title));
  const unlisted = Object.keys(wanted).filter((id) => !templates.some((t) => t.id === id));
  return h("section", { class: "wide", "data-manage": "catalog" }, h("h3", null, "Templates"),
    h("p", { class: "quiet" }, "Each is a start and not a finished product: what you install becomes this forge's own app, and you or your agent can change anything about it."),
    templates.length + unlisted.length === 0 && h("p", { class: "quiet" }, "This Quicksilver has no templates yet."),
    trouble && h("p", { class: "error", role: "alert", "data-trouble": true }, trouble),
    h("ul", null,
      templates.map((t) => {
        const has = apps.includes(t.id) || gone.includes(t.id);
        const coming = Object.hasOwn(wanted, t.id);
        return h("li", { class: "stack", "data-template": t.id, "data-state": has ? "installed" : coming ? "wanted" : "offered", "data-keep": `template-${t.id}` },
          h("div", { class: "row" },
            h("strong", { class: "grow" }, t.fields.title),
            has && h("span", { class: apps.includes(t.id) ? "badge good" : "badge" }, apps.includes(t.id) ? "Installed" : "Put away"),
            coming && h("span", { class: "badge ring" }, "Being installed")),
          t.fields.summary && h("p", { class: "quiet" }, t.fields.summary),
          !has && !coming && form(() => sys.move("Forge", forge.id, "install", { template: t.id, wide: t.fields.wide === true }),
            // What the template asks for is said in full, and is not given without a yes of its own.
            t.fields.wide === true && h("label", { class: "check" },
              h("input", { type: "checkbox", name: "wide", required: true }),
              h("span", null, "I let this app's agent use and change every app in this forge, and build new ones, as whoever it works for.")),
            h("button", { "aria-label": `Install ${t.fields.title}` }, "Install")));
      }),
      unlisted.map((id) => h("li", { "data-template": id, "data-state": "wanted" }, h("span", null, worded(id)), h("span", { class: "badge ring" }, "Being installed")))));
}

/** What fills each slot of the shell here: a page of one of the forge's apps, or nothing. */
function slotsOf(forge) {
  const choices = forge.fields.apps.flatMap((app) => {
    const known = shows(forge, app);
    if (!known || known.coming) return [];
    return [
      known.main > 0 && { value: app, title: titled(forge, app) },
      ...known.pages.map((p) => ({ value: `${app}/${p.name}`, title: `${titled(forge, app)}: ${p.title || worded(p.name)}` })),
    ].filter(Boolean);
  });
  return h("section", { "data-manage": "slots", "data-keep": "slots" }, h("h3", null, "What fills the shell"),
    h("p", { class: "quiet" }, "Quicksilver draws the bar, these settings and what waits for a yes. The rest of a screen is a page of one of this forge's apps."),
    Object.entries(SLOTS).map(([slot, { title, where }]) => {
      const now = forge.fields.slots?.[slot] ?? "";
      return h("div", { class: "field" }, h("label", null, title,
        h("select", { "data-slot-pick": slot, onchange: (e) => attempt(() => sys.move("Forge", forge.id, "fill", { slot, with: e.target.value })) },
          h("option", { value: "", selected: now === "" }, "Nothing"),
          choices.map((c) => h("option", { value: c.value, selected: c.value === now }, c.title)),
          now !== "" && !choices.some((c) => c.value === now) && h("option", { value: now, selected: true }, `${titled(forge, now.split("/")[0])} (not there now)`))),
        h("p", { class: "hint" }, where));
    }), usedFor(forge));
}

/** What the forge's apps are used for, where an admin has something to pick: more than one offers it, or none is used yet. */
function usedFor(forge) {
  const { apps, offers = {} } = forge.fields;
  const offered = [...new Set(apps.flatMap((app) => entryOf(offers, app) ?? []))].sort();
  return offered.map((what) => [what, providerOf(forge.fields, what), apps.filter((app) => (entryOf(offers, app) ?? []).includes(what))]).filter(([, used, some]) => some.length > 1 || !used).map(([what, used, some]) =>
    h("div", { class: "field" }, h("label", null, worded(what),
      h("select", { "data-provider-pick": what, onchange: (e) => attempt(() => sys.move("Forge", forge.id, "provide", { what, app: e.target.value })) },
        !used && h("option", { value: "", selected: true, disabled: true }, "Nothing yet"),
        some.map((app) => h("option", { value: app, selected: app === used }, titled(forge, app))))),
      h("p", { class: "hint" }, used ? `More than one app here provides ${worded(what).toLowerCase()}. The rest of Quicksilver uses this one.` : `An app here says that it provides ${worded(what).toLowerCase()}. Nothing uses it for that until you pick it.`)));
}

/** The keys that people asked for, for agents of their own that are to reach the whole forge. An admin says yes or no. */
function keysOf(forge) {
  const { keys = {}, names, members } = forge.fields;
  const asked = Object.entries(keys).filter(([, k]) => members[k.who]);
  return h("section", { "data-manage": "keys", "data-keep": "keys" }, h("h3", null, "Agents with a key for the whole forge"),
    h("p", { class: "hint" }, `Somebody here asks for such a key under Settings, for an agent of their own that runs somewhere else. Once you approve it, that agent can use and change every app in ${forge.fields.title} as its person, the ones to come included, and build new ones if that person is an editor or an admin. It never does more than its person may. Take it back and its next call is refused.`),
    asked.length === 0 ? h("p", { class: "quiet" }, "Nobody has asked for one.") : h("ul", null, asked.map(([id, k]) => h("li", { class: "stack", "data-wide-key": id, "data-state": k.approved_by ? "approved" : "waiting" },
      h("div", { class: "row" }, h("strong", { class: "grow" }, k.name),
        k.approved_by ? h("span", { class: "badge good" }, `Approved by ${names[k.approved_by] ?? "an admin"}`) : h("span", { class: "badge ring" }, "Waits for a yes")),
      h("p", { class: "quiet" }, `An agent of ${names[k.who]}, who is ${members[k.who]} here.`),
      h("div", { class: "row" },
        !k.approved_by && h("button", { "aria-label": `Approve ${k.name}`, onclick: (e) => attempt(() => sys.move("Forge", forge.id, "approve_key", { key: id }), e.target) }, "Approve"),
        h("button", { class: "plain", "aria-label": `${k.approved_by ? "Take back" : "Decline"} ${k.name}`, onclick: (e) => attempt(() => sys.move("Forge", forge.id, "end_key", { key: id }), e.target) }, k.approved_by ? "Take back" : "Decline"))))));
}

/** A time that a record holds, as a day: "4 Jan". Nothing if it cannot be read. */
function dayOf(time) {
  const date = new Date(typeof time === "number" && time < 1e11 ? time * 1000 : time);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** The parts of managing a forge. Each has an address of its own, which a page may also send an admin to. */
const MANAGING = { people: "People", apps: "Apps", look: "Look", secrets: "Secrets", forge: "Forge" };

function manageScreen(forge, r) {
  const { members, names, invites = {} } = forge.fields;
  const inviteLink = (code) => `${location.origin}${location.pathname}#join=${forge.id}.${code}`;
  const open = Object.entries(invites).sort(([, a], [, b]) => String(a.expires).localeCompare(String(b.expires), "en", { numeric: true }));
  const parts = {
    people: () => h("div", { class: "manage-cols" },
      h("div", { class: "manage-body" },
        h("section", { "data-manage": "invites", "data-keep": "invites" }, h("h3", null, "Invite somebody"),
          form(async ({ role }) => {
            const code = sys.newId();
            await sys.move("Forge", forge.id, "invite", { code, role });
            state.shown.invite = code;
          }, h("div", { class: "row" }, h("label", { class: "grow" }, "They come in as", h("select", { name: "role" }, ROLES.map((role) => h("option", { selected: role === "participant" }, role)))), h("button", null, "Make a link"))),
          invites[state.shown.invite] && [h("p", { class: "quiet" }, `Send them this. It lets one person in as ${invites[state.shown.invite].role}, within a week.`), linkField(inviteLink(state.shown.invite)),
            h("details", { class: "more" }, h("summary", null, "Show it as a QR code"), picture(inviteLink(state.shown.invite), "The invite link, as a QR code"))],
          open.length > 0 && h("ul", null, open.map(([code, invite]) => h("li", { class: "stack", "data-invite": invite.role },
            h("span", null, `Open invite, ${invite.role}`, dayOf(invite.expires) && h("span", { class: "quiet" }, `, until ${dayOf(invite.expires)}`)),
            h("div", { class: "row wraps" },
              copyButton(inviteLink(code), "Copy link"),
              h("button", { class: "plain", onclick: (e) => attempt(() => sys.move("Forge", forge.id, "revoke", { code }), e.target) }, "Take back"))))))),
      h("div", { class: "manage-body" },
        h("section", { "data-manage": "people", "data-keep": "people" }, h("h3", null, "People"),
          h("ul", null, Object.keys(members).sort((a, b) => names[a].localeCompare(names[b])).map((id) => h("li", null, h("span", null, names[id], id === me() && h("span", { class: "quiet" }, " (you)")),
            h("span", { class: "row" },
              h("select", { "aria-label": `Role of ${names[id]}`, onchange: (e) => attempt(() => { if (id === me() && e.target.value !== "admin") notTheOnlyAdmin(forge, "change your own role"); return sys.move("Forge", forge.id, "set_role", { who: id, role: e.target.value }); }) },
                ROLES.map((role) => h("option", { selected: role === members[id] }, role))),
              id !== me() && h("button", { class: "plain", "aria-label": `Remove ${names[id]}`, onclick: (e) => confirm(`Remove ${names[id]} from ${forge.fields.title}? They will need a new invite to come back.`) && attempt(() => sys.move("Forge", forge.id, "remove", { who: id }), e.target) }, "Remove"))))))),
      h("div", { class: "manage-body" }, keysOf(forge))),
    // What can be installed comes first: it is what an admin of a new forge is here for.
    apps: () => [
      h("div", { class: "manage-body" }, catalogOf(forge)),
      h("div", { class: "manage-cols" }, h("div", { class: "manage-body" }, appsOf(forge)), h("div", { class: "manage-body" }, publicOf(forge), slotsOf(forge)))],
    look: () => h("div", { class: "manage-cols" }, h("div", { class: "manage-body" }, forgeLook(forge))),
    secrets: () => h("div", { class: "manage-body" }, secrets(ui, forge)),
    forge: () => h("div", { class: "manage-cols" }, h("div", { class: "manage-body" }, forgeName(forge)), h("div", { class: "manage-body" }, forgeEnd(forge))),
  };
  const shown = r.section ? [r.section] : Object.keys(MANAGING);
  return [
    barOf(forge, `Manage ${forge.fields.title}`),
    h("main", { class: "home", "data-screen": "manage", "data-section": r.section },
      // The screen is long, most of all on a phone. Each part is one press away, at an address of its own.
      h("nav", { class: "parts", "aria-label": "Parts of managing this forge" },
        Object.entries(MANAGING).map(([part, title]) => h("a", { href: at(forge, `${MANAGE}/${part}`), "aria-current": r.section === part ? "page" : null, "data-part": part }, title)),
        h("a", { href: at(forge, `${MANAGE}/all`), "aria-current": r.section === "" ? "page" : null, "data-part": "all" }, "All")),
      shown.map((part) => h("section", { class: "part", "data-part-of": part }, r.section === "" && h("h2", null, MANAGING[part]), parts[part]()))),
    chatSlot(forge),
    toast(),
  ];
}

// ---- An app's own page

/** The name of the app that is open. With more apps to open it is also the way to each of them, without going home. */
const waysTo = (forge, app) => forge.fields.apps.flatMap((name) => {
  const { known, main, pages } = pagesOf(forge, name);
  if (name === app) return [{ name, to: at(forge, `/${name}`) }];
  if (!known || known.coming || (!main && pages.length === 0)) return [];
  return [{ name, to: at(forge, `/${name}${main ? "" : `/${pages[0].name}`}`) }];
}).sort((a, b) => titled(forge, a.name).localeCompare(titled(forge, b.name)));

/** On a home screen that a page fills, which shows no tiles: the way to each app that has something to open. */
function appsWay(forge) {
  const ways = waysTo(forge, null);
  if (ways.length === 0) return null;
  return h("select", { class: "app-switch", "aria-label": "Open an app", "data-apps-way": true, onchange: (e) => { if (e.target.value) go(e.target.value); } },
    h("option", { value: "", selected: true }, "Apps"), ways.map((o) => h("option", { value: o.to }, titled(forge, o.name))));
}

function appSwitch(forge, app) {
  const others = waysTo(forge, app);
  if (others.length < 2 || !others.some((o) => o.name === app)) return h("h1", null, titled(forge, app));
  return h("select", { class: "app-switch", "aria-label": "App", "data-app-switch": app, onchange: (e) => go(e.target.value) },
    others.map((o) => h("option", { value: o.to, selected: o.name === app }, titled(forge, o.name))));
}

function appScreen(forge, r) {
  const { known, main, pages } = pagesOf(forge, r.app);
  const page = r.page ? known?.pages.find((p) => p.name === r.page) : null;
  const tabs = [main && { name: null, title: "Main" }, ...pages.map((p) => ({ name: p.name, title: p.title || worded(p.name) }))].filter(Boolean);
  const version = r.page ? page?.version : known?.main;
  const stage = h("main", { class: "stage" });
  const away = forge.fields.away?.includes(r.app);
  const gone = away ? `This app was put away.${isAdmin(forge) ? "" : " An admin can bring it back."}` : !forge.fields.apps.includes(r.app) ? "This app is not in this forge." : !known ? "Opening…" : known.coming ? "This app is on its way…" : !version ? "This app has no such page." : null;
  if (gone) stage.append(h("p", { class: "frame-gone" }, gone, away && isAdmin(forge) && [" ", h("a", { href: at(forge, "/-/manage/apps") }, "Bring it back")]));
  stage.append(...syncFrames(`app:${forge.id}`, gone ? [] : [{
    key: `${r.app}|${r.page ?? ""}|${version}|${forge.fields.members[me()]}`,
    make: () => h("div", { class: "stage", style: "flex:1;display:flex" }),
    mount: (el) => mountFrame(el, host, frameContext(forge, r.app, "page", r.page), { page: r.page, title: titled(forge, r.app) }),
  }]));
  return [
    h("header", { class: "bar" }, homeButton(forge), appSwitch(forge, r.app),
      h("nav", { class: "tabs grow" }, tabs.length > 1 && tabs.map((t) => h("a", { href: at(forge, `/${r.app}${t.name ? `/${t.name}` : ""}`), "aria-current": (t.name ?? undefined) === r.page ? "page" : null }, t.title))),
      !gone && shares.button(forge, r.app), launcherButton(), inboxButton(forge), saying.button(), meMenu(forge, true)),
    inboxSlot(forge),
    stage,
    chatSlot(forge),
    toast(),
  ];
}

// ---- Going anywhere in a forge: a list of its apps, their pages and their records to type in, from any screen
//
// It is drawn over the screen and is no part of it, so that a screen which is drawn again while somebody types
// takes nothing from them.

/** Everywhere there is to go in a forge, as `[{ title, kind, to, waits }]`. */
function placesIn(forge) {
  const waits = (app) => state.badges.get(`${forge.id}/${app}`) ?? 0;
  const places = [{ title: "Home", kind: `People, and what is new in ${forge.fields.title}`, to: at(forge) }];
  for (const app of [...forge.fields.apps].sort((a, b) => titled(forge, a).localeCompare(titled(forge, b)))) {
    const { known, main, pages } = pagesOf(forge, app);
    if (!known || known.coming) continue;
    // What waits in an app is said once, on the first of its pages.
    const all = [main && { title: titled(forge, app), kind: "App", to: at(forge, `/${app}`) }, ...pages.map((p) => ({ title: `${titled(forge, app)}: ${p.title || worded(p.name)}`, kind: "Page", to: at(forge, `/${app}/${p.name}`) }))].filter(Boolean);
    if (all.length > 0) all[0].waits = waits(app);
    places.push(...all);
  }
  places.push({ title: "Settings", kind: "Models and your agents", to: at(forge, SETTINGS) });
  places.push({ title: "Feedback", kind: "What was said, and what came of it", to: at(forge, FEEDBACK) });
  if (isAdmin(forge)) for (const [part, title] of Object.entries(MANAGING)) places.push({ title: `Manage: ${title}`, kind: "For admins", to: at(forge, `${MANAGE}/${part}`) });
  for (const other of state.forges) if (other.id !== forge.id) places.push({ title: other.fields.title, kind: "Forge", to: at(other) });
  // Those on other servers are in the app's own list.
  if (window.quicksilverApp) places.push({ title: "All forges", kind: "On every server you use", does: "forges", act: openSwitch });
  places.push({ title: "Add a forge", kind: "Make one, or open an invite", to: "#/new" });
  return places;
}

/**
 * The themes there are to put on, for the same list: typed by name, and Enter puts one on for this person alone,
 * as picking it in the menu behind their name does. They are found only by what is typed, so that the list of
 * places stays one of places.
 */
function themesIn(forge) {
  const mine = forge.fields.looks?.[me()] ?? { theme: "", mode: "system" };
  const on = themeNamed(mine.theme, forge)?.ref ?? "";
  const put = (theme) => () => attempt(() => sys.move("Forge", forge.id, "look", { theme }));
  const theirs = themeNamed(forge.fields.theme, forge)?.title ?? BUILT_IN[DEFAULT].title;
  return [
    ...themeChoices(forge).map((c) => ({ title: c.title, kind: c.ref === on ? "Theme, on for you now" : "Theme: put it on for you", theme: c.ref, act: put(c.ref) })),
    { title: `This forge's theme (${theirs})`, kind: on === "" ? "Theme, on for you now" : "Theme: back to the forge's", theme: "", act: put("") },
  ];
}

/** What there is to do from the same list, found by what is typed as themes are, each as `{ title, kind, does, act }` or with a `to`. */
function actionsIn(forge) {
  const mine = forge.fields.looks?.[me()] ?? { theme: "", mode: "system" };
  const look = (mode) => () => attempt(() => sys.move("Forge", forge.id, "look", { mode }));
  return [
    ...MODES.map((mode) => ({ title: mode === "system" ? "Light or dark as my device" : `${worded(mode)} mode`, kind: mine.mode === mode ? "On for you now" : "Put it on for you", does: `mode-${mode}`, act: look(mode) })),
    { title: "Give feedback", kind: "Do it", does: "feedback", act: () => saying.write() },
    slotOf(forge, "inbox") && { title: "Open the inbox", kind: "Do it", does: "inbox", act: () => { state.shown.inbox = true; render(); } },
    { title: "Sign in another device", kind: "Do it", does: "device", act: () => attempt(showDevice) },
    isAdmin(forge) && { title: "Invite somebody", kind: "Do it", does: "invite", to: at(forge, `${MANAGE}/people`) },
  ].filter(Boolean);
}

/** What a type of record is called: `ShoppingItem` is a shopping item. */
const typeWords = (record) => worded(record.replace(/(?<=[a-z])(?=[A-Z])/g, " ").toLowerCase());

/**
 * The types of record that the forge's apps keep and this person may read, by their own names: each word that is typed
 * starts one of the app's or the type's, and one at least the type's. Picking one opens its app.
 */
function typesIn(forge, searched, asked) {
  return [...searched].flatMap(([app, page]) => (shows(forge, app)?.records ?? [])
    .filter((record) => asked.some((word) => startsIn(typeWords(record), word)) && asked.every((word) => startsIn(`${titled(forge, app)} ${typeWords(record)}`, word)))
    .map((record) => ({ title: `${titled(forge, app)} › ${typeWords(record)}`, kind: "Records", type: `${app}/${record}`, to: pageAt(forge, app, page) })));
}

const launcher = { el: null, back: null, draw: null };

function shutLauncher() {
  if (!launcher.el) return;
  launcher.el.remove();
  launcher.stop();
  launcher.el = launcher.draw = null;
  // Whoever closes it without going anywhere is back at the button that opened it.
  launcher.back?.isConnected ? launcher.back.focus() : document.querySelector("[data-launcher]")?.focus();
  launcher.back = null;
}

/** How many records of one app are listed, and how many once somebody asks for more of them. */
const FEW = 5;
const MANY = 50;
/** How long nothing is typed before the node is asked. */
const PAUSE_MS = 100;

/** The apps of a forge whose records can be opened, each with the page that opens them. */
function searchedIn(forge) {
  return new Map(forge.fields.apps.flatMap((app) => {
    const { known } = pagesOf(forge, app);
    const own = known && !known.coming && (known.main > 0 ? "" : known.pages.find((p) => p.kind === "page")?.name);
    return own === undefined || own === null || own === false || forge.fields.away?.includes(app) ? [] : [[app, own]];
  }));
}

function openLauncher() {
  const forge = state.loaded && currentForge(route());
  if (!forge || launcher.el) return;
  saying.shut();
  launcher.back = document.activeElement?.matches?.("[data-launcher]") ? document.activeElement : null;
  document.querySelector(".menu[open]")?.removeAttribute("open");
  const list = h("ul", { role: "listbox", id: "launcher-list", "aria-label": "Places and records" });
  // What there is to pick, each with the line that shows it, and which of them Enter takes.
  let options = [];
  let on = 0;
  let chosen = false; // whether they went to that one themselves, since the last key that was typed
  const shown = new Map(); // key -> { li, said }: a line that says the same as before stays the element it is
  // The records that hold what is typed. Those of the last words stay until the next come, and nobody is taken to one
  // of them meanwhile: Enter waits for the ones that were asked for (`eager`).
  const searched = searchedIn(forge);
  const openApp = route().screen === "app" ? route().app : null;
  const typedNow = () => input.value.trim();
  let timer = null; // while the last key is only just pressed
  let eager = false;
  const records = new Finder(
    (app, typed, many, signal) => recordsOf(host, forge.id, { typed, app, each: many ? MANY : FEW, signal }),
    () => {
      draw();
      if (!eager || records.of !== typedNow()) return;
      eager = false;
      if (options[on]) pick(options[on].row);
    });
  const look = () => {
    clearTimeout(timer);
    timer = null;
    records.stop();
    eager = false;
    const typed = typedNow();
    if (isEnough(typed) && searched.size > 0) timer = setTimeout(() => { timer = null; records.look(typed, [...searched.keys()], openApp); }, PAUSE_MS);
    else records.clear();
  };
  const busy = () => timer !== null || records.left.size > 0;
  /** The found records under the name of their app, each as something to pick, and what is said between them. */
  const recordRows = () => records.groups.flatMap(({ app, hits, more, whole }) => {
    const title = titled(forge, app);
    // What a record is, where the name of its app does not say it.
    const kindOf = (hit) => (title.toLowerCase().startsWith(hit.record.toLowerCase()) ? null : typeWords(hit.record));
    return [
      { heading: title, key: `heading ${app}` },
      ...hits.map((hit) => ({ hit, to: pageAt(forge, app, searched.get(app), hit.id), kind: [kindOf(hit), hit.status && worded(hit.status), since(hit.updated)].filter(Boolean).join(" · ") })),
      more && (whole ? { said: `There are more in ${title}. Another word finds fewer.`, key: `whole ${app}` } : { more: app, title: `More in ${title}`, kind: records.left.has(app) ? "Looking…" : "" }),
    ].filter(Boolean);
  });
  /** What is said under all of it, where nothing that comes later moves what somebody is about to pick. */
  const lastly = (some) => {
    const names = (apps) => new Intl.ListFormat("en").format([...apps].map((app) => titled(forge, app)));
    if (records.failed.size > 0) return { said: `${names(records.failed)} could not be searched just now.`, key: "failed", last: true };
    if (records.settled && records.left.size > 0 && !records.groups.some((group) => records.left.has(group.app))) return { said: `Looking in ${records.left.size > 3 ? `${records.left.size} more apps` : names(records.left)}…`, key: "looking", last: true };
    return some ? null : { said: busy() ? "Looking…" : "Nothing here has that in it.", key: "none" };
  };
  const stand = (text) => marked(text, records.of).map(([part, typed]) => (typed ? h("b", null, part) : part));
  const pick = (place) => {
    // What was found for the words before is not what is looked for now.
    if ((place.more || place.hit) && records.of !== typedNow()) { eager = true; return; }
    if (place.more) {
      input.focus();
      if (!records.left.has(place.more)) records.whole(place.more);
      return;
    }
    if (place.hit) host.bring(`${forge.id}/${place.hit.app}`, { record: place.hit.record, id: place.hit.id });
    if (place.type) { const [app, record] = place.type.split("/"); host.bring(`${forge.id}/${app}`, { record }); }
    launcher.back = null;
    shutLauncher();
    // A theme is put on where the person is. Going to where one already is changes nothing, and the list is
    // closed all the same.
    if (place.act) place.act();
    else go(place.to);
  };
  const choose = (i, { bring = true } = {}) => {
    on = i;
    options.forEach(({ li }, n) => li.setAttribute("aria-selected", String(n === on)));
    const li = options[on]?.li;
    input.setAttribute("aria-activedescendant", li?.id ?? "");
    if (!li || !bring) return;
    // The first of an app's records has the app's name over it.
    if (on > 0 && li.previousElementSibling?.matches(".heading")) li.previousElementSibling.scrollIntoView({ block: "nearest" });
    li.scrollIntoView({ block: "nearest" });
  };
  const keyOf = ({ key, hit, more, type, does, act, theme, to }) => key ?? (hit ? `hit ${hit.app}/${hit.record}/${hit.id}` : more ? `more ${more}` : type ? `type ${type}` : does ? `does ${does}` : act ? `theme ${theme}` : `to ${to}`);
  let lines = 0;
  const lineOf = (row) => {
    if (row.heading || row.said) return h("li", { role: "presentation", class: row.heading ? "heading" : row.last ? "quiet none last" : "quiet none" }, row.heading ?? row.said);
    const { hit } = row;
    const li = h("li", { role: "option", id: `launcher-${lines++}`, "data-place": hit || row.type || row.does ? null : row.to ?? null, "data-theme-place": row.act && !row.does ? row.theme : null, "data-does": row.does ?? null, "data-type": row.type ?? null, "data-found": hit ? `${hit.app}/${hit.record}/${hit.id}` : null, "data-more": row.more ?? null,
      onclick: () => pick(options.find((one) => one.li === li).row),
      onpointermove: () => { const i = options.findIndex((one) => one.li === li); if (on !== i) { chosen = true; choose(i); } } },
      hit ? h("span", { class: "grow" }, h("span", { class: "title" }, hit.title ? stand(hit.title) : "Untitled"), hit.words && h("span", { class: "words" }, stand(hit.words))) : h("span", { class: "grow" }, row.title),
      row.waits > 0 && h("span", { class: "count", "aria-label": `${row.waits} waiting` }, String(row.waits)), h("span", { class: "quiet" }, row.kind));
    return li;
  };
  /**
   * What is known without asking comes first: places, things to do, themes and types of record. Then the records, which
   * come later and go below. A line that is there already is left alone, so that a press on it is not lost.
   */
  const draw = () => {
    const asked = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (place) => asked.every((word) => `${place.title} ${place.kind}`.toLowerCase().includes(word));
    const now = forgeOf(forge.id) ?? forge;
    const rows = [...placesIn(now).filter(matches), ...(asked.length > 0 ? [...actionsIn(now).filter((action) => asked.every((word) => startsIn(action.title, word))), ...themesIn(now).filter(matches), ...typesIn(now, searched, asked)] : []), ...recordRows()];
    const last = lastly(rows.length > 0);
    if (last) rows.push(last);
    const line = options[on]?.li;
    const picked = chosen && options[on] ? keyOf(options[on].row) : null;
    const before = new Map(shown);
    shown.clear();
    let next = list.firstChild;
    options = [];
    for (const row of rows) {
      const key = keyOf(row);
      const said = JSON.stringify([row.title, row.kind, row.waits, row.heading, row.said, row.hit, row.hit && records.of]);
      const was = before.get(key);
      const li = was?.said === said ? was.li : lineOf(row);
      shown.set(key, { li, said });
      if (li === next) next = next.nextSibling;
      else list.insertBefore(li, next);
      if (!row.heading && !row.said) options.push({ li, row });
    }
    while (next) { const gone = next; next = next.nextSibling; gone.remove(); }
    list.setAttribute("aria-busy", String(busy()));
    // What they went to stays picked, wherever it is now.
    const still = picked ? options.findIndex(({ row }) => keyOf(row) === picked) : -1;
    const to = still >= 0 ? still : Math.min(on, Math.max(options.length - 1, 0));
    choose(to, { bring: options[to]?.li !== line });
  };
  const input = h("input", { type: "text", role: "combobox", "aria-expanded": "true", "aria-controls": "launcher-list", "aria-autocomplete": "list", "aria-label": "Go to an app, a page or a record", placeholder: "Find anything, or go to it…", autocomplete: "off", autocapitalize: "none", spellcheck: "false", enterkeyhint: "go",
    oninput: () => { chosen = false; look(); draw(); choose(0); },
    onkeydown: (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        chosen = true;
        if (options.length > 0) choose((on + (event.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
      } else if (event.key === "Enter") {
        event.preventDefault();
        if (options[on]) pick(options[on].row);
        else if (busy()) eager = true;
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        shutLauncher();
      }
    } });
  launcher.el = h("div", { class: "launcher-away", "data-launcher-open": true, onpointerdown: (event) => { if (event.target === launcher.el) shutLauncher(); } },
    h("div", { class: "launcher", role: "dialog", "aria-modal": "true", "aria-label": `Find something in ${forge.fields.title}` }, input, list,
      h("p", { class: "hint keys" }, "↑ ↓ to move, Enter to go, Esc to close")));
  document.body.append(launcher.el);
  launcher.draw = draw;
  launcher.stop = () => { clearTimeout(timer); records.stop(); };
  draw();
  input.focus();
  pickThemes();
}

/** The button on every bar that opens the list to find things and places in. Ctrl or Cmd with K does the same. */
function launcherButton() {
  const keys = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K";
  return h("button", { type: "button", class: "plain icon-button", "data-launcher": true, "aria-label": "Find or go to an app, a page or a record", "aria-haspopup": "dialog", "aria-keyshortcuts": "Control+K Meta+K", title: `Find anything (${keys})`, onclick: openLauncher }, icon("search"));
}

addEventListener("keydown", (event) => {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "k") return;
  if (!state.loaded || !currentForge(route())) return;
  event.preventDefault();
  if (launcher.el) shutLauncher(); else openLauncher();
});
// The same keys pressed inside an app's page, which its bridge passes on.
addEventListener("quicksilver-go-to", () => {
  if (!state.loaded || !currentForge(route())) return;
  if (launcher.el) shutLauncher(); else openLauncher();
});
addEventListener("hashchange", () => { launcher.back = null; shutLauncher(); shutSwitch(); });
// With Shift they are for going to another forge, here and in an app's page.
addEventListener("keydown", (event) => {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || !event.shiftKey || event.key.toLowerCase() !== "k" || !state.loaded) return;
  event.preventDefault();
  openSwitch();
});
addEventListener("quicksilver-switch", () => { if (state.loaded) openSwitch(); });

// ---- What an agent was not allowed, put to the people who are

const doors = new Map();
/** The way to one app of a forge as this person, the same one its own pages have. */
const door = (forge, app) => {
  const name = `${forge.id}/${app}`;
  return doors.get(name) ?? doors.set(name, host.serve({ app, forge: () => forgeOf(forge.id) ?? forge })).get(name);
};
const waiting = (forge) => Object.entries(forge.fields.requests ?? {}).filter(([, request]) => request.state === "Waiting" && forge.fields.apps.includes(request.app));
const inputOf = (request) => { try { return JSON.parse(request.input); } catch { return {}; } };

/** Find out which waiting requests this person could do themselves. The node says, for their own role. */
async function lookAtRequests() {
  const forge = currentForge(route());
  if (!forge) return;
  const unknown = waiting(forge).filter(([id]) => !state.mayDo.has(id));
  if (unknown.length === 0) return;
  await Promise.all(unknown.map(async ([id, request]) => {
    const [said] = await door(forge, request.app).call("can", { moves: [{ record: request.thing, id: request.record || undefined, move: request.move_name, input: inputOf(request) }] }).catch(() => [{ allowed: false }]);
    state.mayDo.set(id, said.allowed);
  }));
  render();
}

/** Say yes by making the move as oneself, and then say that it was made. The request's id makes it at most once. */
async function approve(forge, id, request) {
  await door(forge, request.app).call("move", { record: request.thing, id: request.record || id, name: request.move_name, input: inputOf(request), key: id });
  await sys.move("Forge", forge.id, "answer", { id, approve: true });
}

/** Whether a request is for something that runs on somebody's machine: a job of the app that the forge uses for machines, which a person's own move starts. */
const runs = (forge, request) => request.app === providerOf(forge.fields, "machines") && request.thing === "Job" && ["exec", "read", "write", "again"].includes(request.move_name);

function requestsSection(forge) {
  const mine = waiting(forge).filter(([id]) => state.mayDo.get(id) && (isAdmin(forge) || (forge.fields.put_to?.[id] ?? []).includes(me())));
  if (mine.length === 0) return null;
  return h("section", { "data-requests": true }, h("h2", null, "Waiting for a yes"),
    h("ul", { class: "requests" }, mine.map(([id, request]) => h("li", { "data-request": id },
      h("div", { class: "grow" },
        h("p", null, `${forge.fields.names[request.by] ?? "Somebody"}'s agent was not allowed to: ${request.thing} ${request.move_name} in ${titled(forge, request.app)}`),
        h("p", { class: "quiet" }, [request.record && `on ${request.record}`, ...Object.entries(inputOf(request)).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)].filter(Boolean).join(" · ")),
        h("p", null, runs(forge, request) ? "If you say yes, this runs on the machine at once, as you. Nobody is asked again." : "If you say yes, it is done at once, as you.")),
      h("button", { class: "primary", onclick: (e) => attempt(() => approve(forge, id, request), e.target) }, runs(forge, request) ? "Run it" : "Do it"),
      h("button", { class: "plain", onclick: (e) => attempt(() => sys.move("Forge", forge.id, "answer", { id, approve: false }), e.target) }, "No")))));
}

// ---- Feedback

/**
 * What is on the screen, for feedback to say. `from` is the frame of a page that opened the box by itself, and
 * `near` one that the keys for it were pressed in, which counts where no app is open.
 */
function whereNow({ from, near } = {}) {
  const r = route();
  const forge = state.loaded ? currentForge(r) : null;
  const shown = forge && !(r.screen === "join" && !forgeOf(r.forge));
  const screen = !shown ? (r.screen === "claim" || r.screen === "join" ? r.screen : "nowhere") : r.screen === "manage" ? `manage/${r.section || "all"}` : r.screen === "share" ? `share/${r.app}` : r.screen;
  const it = !shown ? null : from ?? (r.screen === "app" ? { app: r.app, page: r.page, here: () => true } : near) ?? null;
  const known = it && shows(forge, it.app);
  const page = it?.page ? known?.pages.find((p) => p.name === it.page) : null;
  const wears = lookOf(shown ? forge : null);
  return {
    forge: shown ? forge : null, screen,
    app: it?.app ?? "", app_title: it ? titled(forge, it.app).slice(0, 120) : "", page: it?.page ?? "", page_title: it?.page ? page?.title || worded(it.page) : "",
    at: it?.here?.() ? r.at ?? "" : "",
    page_version: (it?.page ? page?.version : known?.main) ?? 0,
    theme: wears.ref, mode: wears.mode === "system" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : wears.mode,
  };
}
/** The box, its button and the list (feedback.js). */
const saying = feedback({
  h, form, attempt, state, me, words, worded, forgeOf, at, pageAt, where: whereNow, render: () => render(), get sys() { return sys; },
  clear: () => { shutLauncher(); document.querySelector(".menu[open]")?.removeAttribute("open"); },
});

// ---- Slots: the parts of the shell that an app of the forge fills

/** What fills a slot here, as `{ app, page }`, if that app is in the forge and has that page. */
function slotOf(forge, slot) {
  const [app, page] = (forge.fields.slots?.[slot] ?? "").split("/");
  if (!app || !forge.fields.apps.includes(app)) return null;
  const known = shows(forge, app);
  if (!known || known.coming) return null;
  if (page && !known.pages.some((p) => p.name === page)) return null;
  if (!page && !known.main) return null;
  return { app, page: page || undefined, version: page ? known.pages.find((p) => p.name === page).version : known.main };
}

/** Where the person is, for the page in the chat slot to tell its agent. */
let lookingAt = { app: null, page: null, screen: "", section: "" };

/**
 * The chat slot: on every screen of a forge, whatever the forge's admins put there to chat with an agent. Nothing
 * of an agent is the shell's own: what is written and what is answered are that page's, through `quicksilver.agent`.
 */
function chatSlot(forge) {
  const filled = slotOf(forge, "chat");
  // A frame that is taken out of the page loads again when it is put back, so one that is not wanted is let go.
  if (!filled) return syncFrames(`chat:${forge.id}`, []);
  const [frame] = syncFrames(`chat:${forge.id}`, [{
    key: `${filled.app}|${filled.page ?? ""}|${filled.version}|${forge.fields.members[me()]}`,
    make: () => h("footer", { class: "agent", "data-slot-chat": filled.app }),
    mount: (el) => mountFrame(el, host, frameContext(forge, filled.app, "chat", filled.page), {
      page: filled.page, title: "Chat", mayVanish: true,
      // A page that asks for no height takes no room at all: no edge, no padding, and nothing to tab into. It
      // goes on running, and is back as soon as it asks for some.
      onResize: (height) => {
        el.querySelector("iframe").style.height = `${height}px`;
        el.dataset.sized = "";
        el.toggleAttribute("data-empty", height === 0);
        el.inert = height === 0;
        // What a key goes to on the screen comes to rest above it, however tall it is (shell.css).
        document.documentElement.style.setProperty("--chat-height", `${height}px`);
      },
    }),
  }]);
  return [frame];
}

/**
 * The inbox slot: a page of one of the forge's apps that lists what waits for the person, behind a button on the
 * bar. The page runs while it is closed, so that the count it says (`quicksilver.badge`) is on the button.
 */
function inboxSlot(forge) {
  const filled = slotOf(forge, "inbox");
  if (!filled) return syncFrames(`inbox:${forge.id}`, []);
  const key = `${filled.app}|${filled.page ?? ""}|${filled.version}|${forge.fields.members[me()]}`;
  const [frame] = syncFrames(`inbox:${forge.id}`, [{
    key,
    make: () => h("aside", { class: "inbox", "data-slot-inbox": filled.app, "aria-label": "Inbox" },
      h("header", null, h("h3", null, "Inbox"), h("a", { href: at(forge, `/${filled.app}`) }, titled(forge, filled.app), " →"))),
    mount: (el) => mountFrame(el, host, frameContext(forge, filled.app, "inbox", filled.page), {
      page: filled.page, title: "Inbox", mayVanish: true,
      onResize: (height) => { el.querySelector("iframe").style.height = `${Math.max(height, 60)}px`; },
    }),
  }]);
  const el = mounted.get(`inbox:${forge.id}|${key}`).el;
  el.toggleAttribute("data-open", !!state.shown.inbox);
  el.inert = !state.shown.inbox;
  // A press anywhere else closes it. A press in another page's frame is not the shell's to hear, so a sheet of
  // nothing lies over the rest while it is open.
  return [state.shown.inbox && h("div", { class: "inbox-away", onclick: () => { state.shown.inbox = false; render(); } }), frame];
}

/** The button on the bar that opens what fills the inbox slot, with the count its app says. */
function inboxButton(forge) {
  const filled = slotOf(forge, "inbox");
  if (!filled) return null;
  const waits = state.badges.get(`${forge.id}/${filled.app}`) ?? 0;
  return h("button", { type: "button", class: "plain icon-button inbox-button", "data-inbox": waits, title: "Inbox", "aria-expanded": String(!!state.shown.inbox), "aria-label": waits > 0 ? `Inbox, ${waits} waiting` : "Inbox",
    onclick: () => { state.shown.inbox = !state.shown.inbox; render(); } },
    icon("inbox"), waits > 0 && h("span", { class: "count" }, String(waits)));
}

// ---- Drawing

/** What the browser's tab and its history call this screen. */
const entitle = (...parts) => { document.title = [...parts.filter(Boolean), "Quicksilver"].join(" · "); };
/** How many things the apps of a forge say wait for this person, for a tab that is not being looked at. */
const waitsIn = (forge) => {
  const n = forge.fields.apps.reduce((sum, app) => sum + (state.badges.get(`${forge.id}/${app}`) ?? 0), 0);
  return n > 0 ? `(${n})` : "";
};

let astray = null;

/**
 * The address names a forge that this person is not in: a link from somebody else, or a forge they left. The
 * forge they are shown instead is said to be another one, and the address follows. A forge that was only just
 * made is given a moment to arrive.
 */
function strayed(r) {
  if (r.forge && !forgeOf(r.forge)) shares.follow();
  if (!r.forge || forgeOf(r.forge) || state.forges.length === 0) return clearTimeout(astray), void (astray = null);
  astray ??= setTimeout(() => {
    astray = null;
    const now = route();
    const shown = currentForge({});
    if (!now.forge || forgeOf(now.forge) || !shown) return;
    history.replaceState(history.state, "", at(shown));
    state.notice = `That address is of a forge you are not in. This is ${shown.fields.title}.`;
    render();
  }, 2500);
}

/** Draw the screen as things are now, and not under a press, which would be lost with what it began on. */
function render() {
  QuicksilverBridge.calmly(drawScreen);
}

function drawScreen() {
  const r = route();
  if (r.screen === "claim" && state.loaded) return entitle("Set up"), wear(lookOf(null)), show(null, state.forges.length > 0 && !state.arriving ? claimedScreen(r) : claimScreen(r));
  if (r.screen === "join" && state.loaded && (state.arriving || !forgeOf(r.forge))) return entitle("You are invited"), wear(lookOf(null)), show(null, joinScreen(r));
  if (!state.loaded) return;
  if (r.screen === "join") return go(`#/f/${r.forge}`);
  // Whoever is in the forge needs no link to an app of it, and whoever used theirs has the app.
  if (r.screen === "share-in") {
    shares.follow();
    if (!state.sharesKnown) return;
    if (!state.arriving && (forgeOf(r.forge) || shares.at({ ...r, screen: "app" }))) return history.replaceState(history.state, "", pageAt({ id: r.forge }, r.app)), render();
    return entitle("Shared with you"), wear(lookOf(null)), show(null, shares.arrival(r));
  }
  const forge = currentForge(r);
  const shared = shares.at(r);
  // The app lists the forges of every server, and hears of this one's here. An older app does not ask.
  window.quicksilverApp?.forges?.(state.forges.map((f) => ({ id: f.id, title: f.fields.title })), forge?.id);
  if (r.screen === "app-in") return entitle("The app"), wear(lookOf(null)), show(null, appInScreen(r));
  if (r.screen === "allow") return entitle("Let it in?"), wear(lookOf(null)), show(null, allowScreen(r));
  if (r.screen === "new") return entitle("Add a forge"), wear(lookOf(null)), show(null, newScreen());
  if (shared) return clearTimeout(astray), void (astray = null), attend(null), entitle(shares.titled(shared)), wear(lookOf(null)), show(`shared:${shared.forge}`, shares.appScreen(shared, r, shows({ id: shared.forge }, shared.app))), tellFrames();
  if (!forge) {
    // Somebody in no forge may have an app that is shared with them, which is known in a moment.
    shares.follow();
    if (!state.sharesKnown) return;
    if (shares.mine().length > 0) return entitle(), wear(lookOf(null)), show(null, state.passkey ? forPasskeyScreen() : shares.home());
    return entitle(), wear(lookOf(null)), show(null, shares.wasOut() ?? nowhereScreen());
  }
  if (state.passkey) return entitle("Add a passkey"), wear(lookOf(null)), show(null, forPasskeyScreen());
  strayed(r);
  localStorage.setItem("quicksilver.forge", forge.id);
  noteForge(forge);
  showLook(forge);
  attend(forge.id);
  lookingAt = { app: r.screen === "app" ? r.app : null, page: r.page ?? null, screen: r.screen === "app" ? "" : ["manage", "share"].includes(r.screen) && !isAdmin(forge) ? "home" : r.screen, section: (r.screen === "manage" && isAdmin(forge) && r.section) || "" };
  // Managing is an admin's. Anyone else who comes by its address is at home, and the address says so.
  if (["manage", "share"].includes(r.screen) && !isAdmin(forge)) history.replaceState(history.state, "", at(forge));
  if (r.screen === "app") entitle(`${waitsIn(forge)} ${titled(forge, r.app)}`.trim(), forge.fields.title), show(`app:${forge.id}`, appScreen(forge, r));
  else if (r.screen === "settings") entitle("Settings", forge.fields.title), show(`settings:${forge.id}`, settingsScreen(forge));
  else if (r.screen === "feedback") entitle("Feedback", forge.fields.title), show(`feedback:${forge.id}`, [barOf(forge, "Feedback"), saying.screenOf(forge), chatSlot(forge), toast()]);
  else if (r.screen === "share" && isAdmin(forge)) entitle("Share", forge.fields.title), show(`share:${forge.id}`, shares.screen(forge, r.app));
  else if (r.screen === "manage" && isAdmin(forge)) entitle("Manage", forge.fields.title), show(`manage:${forge.id}`, manageScreen(forge, r));
  else entitle(`${waitsIn(forge)} ${forge.fields.title}`.trim()), show(`home:${forge.id}`, homeScreen(forge));
  tellFrames();
}

/** Put a screen up. The frames of `scope` stay as they are, and all others go. */
function show(scope, nodes) {
  dropFrames(scope);
  if (!scope) attend(null);
  // What somebody has typed or picked and not sent yet, and the menu they have open, outlive a redraw that
  // another person's move set off.
  const part = (el) => el.closest("[data-keep]")?.dataset.keep ?? "";
  const untouched = (el) => (el.tagName === "SELECT" ? [...el.options].every((o) => o.selected === o.defaultSelected) : el.type === "checkbox" ? el.checked === el.defaultChecked : el.value === el.defaultValue);
  // A field that is sent as it is changed has no form and no name, and is told by what it is labelled.
  const FIELDS = "form [name], input[aria-label]:not([type=checkbox]):not([readonly])";
  const called = (el) => el.name || el.getAttribute("aria-label");
  const typed = [...$app.querySelectorAll(FIELDS)].filter((el) => !untouched(el)).map((el) => ({ part: part(el), name: called(el), value: el.value, checked: el.checked }));
  // What was folded open stays open.
  const fold = (d) => `${part(d)}|${d.dataset.decide ?? d.dataset.fold ?? ""}|${d.querySelector("summary")?.textContent}`;
  const unfolded = new Set([...$app.querySelectorAll("details.more[open]")].map(fold));
  const selected = (el) => { try { return [el.selectionStart, el.selectionEnd]; } catch { return null; } };
  const focused = document.activeElement?.matches?.(FIELDS) && { part: part(document.activeElement), name: called(document.activeElement), selected: selected(document.activeElement) };
  const menuOpen = document.querySelector(".menu")?.open;
  const before = [...$app.querySelectorAll("form")].map((f) => [f, formed(f)]);
  patch($app, nodes.flat(Infinity).filter(Boolean));
  const after = new Map([...$app.querySelectorAll("form")].map((f) => [formed(f), f]));
  for (const [f, was] of before) if (!f.isConnected && after.has(was)) heirs.set(f, after.get(was));
  if (menuOpen && document.querySelector(".menu")) document.querySelector(".menu").open = true;
  for (const d of $app.querySelectorAll("details.more")) if (unfolded.has(fold(d))) d.open = true;
  for (const f of $app.querySelectorAll("form")) if (sending.has(formed(f))) for (const b of f.querySelectorAll("button:not([type=button])")) b.disabled = true;
  if (busy.size > 0) for (const b of $app.querySelectorAll("button")) if (!b.form && busy.has(pressed(b))) b.disabled = true;
  const again = (was) => [...$app.querySelectorAll(FIELDS)].find((el) => called(el) === was.name && part(el) === was.part);
  for (const was of typed) {
    const el = again(was);
    if (el?.type === "checkbox") el.checked = was.checked;
    else if (el) el.value = was.value;
  }
  if (focused && (!document.activeElement || called(document.activeElement) !== focused.name)) {
    const el = again(focused);
    el?.focus();
    // What was selected stays selected, so that what is typed next lands where it would have.
    if (el && focused.selected?.[0] != null) try { el.setSelectionRange(...focused.selected); } catch { /* not a field with a selection */ }
  }
}

/** Ask before a browser that somebody uses becomes somebody else's. */
function mayBecome(name, mine) {
  const now = mine ? `This browser is signed in as ${mine}.` : "This browser is signed in already.";
  return confirm(`${now} This link signs it in ${name ? `as ${name}` : "as somebody else"} instead. Go on?`);
}

/** Whether a forge is one that this person is or was in, and not one that an owner of the server reads the people of. */
const isOwn = (forge) => !forge.fields?.members || !!forge.fields.members[me()];

/** Say that the server does not answer, and come back after `wait` ms, or once there is a reason to try again. */
function cannotReach(wait) {
  show(null, [
    h("header", { class: "bar" }, mark(), h("span", { class: "grow" }), window.quicksilverApp && switchButton("Forges")),
    h("main", { class: "card-screen panel", "data-unreached": true }, h("h2", null, `Can't reach ${location.host}`),
      h("p", { class: "quiet", role: "status" }, navigator.onLine ? "It opens here by itself as soon as it answers. If it is on a private network, connect to that first." : "This device is offline. It opens here by itself once you are back."),
      h("button", { type: "button", "data-now": true }, "Try now")),
  ]);
  return new Promise((done) => {
    const timer = setTimeout(over, wait);
    const seen = () => { if (!document.hidden) over(); };
    function over() {
      clearTimeout(timer);
      removeEventListener("online", over);
      document.removeEventListener("visibilitychange", seen);
      done();
    }
    addEventListener("online", over);
    document.addEventListener("visibilitychange", seen);
    document.querySelector("[data-now]").onclick = over;
  });
}

/** The server has a newer shell than this one, which somebody was in the middle of using. */
function sayOld() {
  if (document.querySelector("[data-old]")) return;
  document.body.append(h("aside", { class: "offer", "data-old": true, role: "status" }, h("span", { class: "grow" }, "Quicksilver was updated."), h("button", { type: "button", onclick: () => location.reload() }, "Reload")));
}

async function boot() {
  early.over = true;
  wearKept();
  await early.styled;
  for (let wait = 1000; ; wait = Math.min(wait * 2, 15_000)) {
    const error = await session.start().then(() => null, (failed) => failed);
    if (!error) break;
    // Whoever answered and refused said why. Nobody answering, or something in front of a server that is down, passes.
    if (error.status && error.status < 500) throw error;
    await cannotReach(wait);
  }
  const first = route();
  const mine = () => host.request("", SYSTEM, "GET", "tdata/Forge?$top=500").then((said) => said.rows.filter(isOwn), () => []);
  // A link that works once is not used by a page that is about to be loaded anew.
  if (first.screen === "device") await early.looked;
  if (first.screen === "device" && (first.forPasskey || !(await forTheApp("Sign in", "This link signs one place in, once: this browser, or the Quicksilver app.", "Sign this browser in")))) {
    // A browser that somebody uses already is not made somebody else's by one click on a link.
    const here = await mine();
    const go_on = here.length === 0 || mayBecome(first.name, here.map((forge) => forge.fields.names?.[session.subject]).find(Boolean));
    const failed = go_on ? await session.useDeviceLink(first.id, first.code).then(() => null, words) : null;
    history.replaceState(null, "", location.pathname + ((go_on && !failed && sessionStorage.getItem(AFTER)) || ""));
    sessionStorage.removeItem(AFTER);
    // This browser is then a second device of whoever made the link, which the first things to do in a forge ask for.
    if (go_on && !failed) localStorage.setItem("quicksilver.linked", session.subject);
    if (go_on && !failed && first.forPasskey) state.passkey = "wanted";
    if (failed) state.notice = "This link does not sign anyone in. It may have been used, or have run out.";
  }
  // Somebody who uses the app on this phone is known there, and not in its browser.
  if (first.screen === "claim" && !(await mine()).length) await forTheApp("An owner's link", `It makes one person the owner of ${location.host}, once. If you use the Quicksilver app on this phone, open it there, where you are signed in.`, "Go on in this browser");
  sys = QuicksilverBridge.create(host.serve({ app: SYSTEM, hello: async () => ({ app: SYSTEM, viewer: { id: me() } }) }));
  // Whether this person owns the server, which is what lets them make forges. It is asked again when their
  // forges change, since claiming the server is what makes the first one. Two may be asked at once, and the one that
  // was asked last is right, whichever is answered last.
  let asks = 0, heard = 0;
  const askOwner = (n = ++asks) => sys.can([
    { record: "Forge", move: "found", input: { title: "x", name: "x" } },
    { record: "Install", id: "main", move: "sign_up", input: { forge: "x", title: "x", name: "x", way: "x" } },
  ]).then(([found_, signUp]) => {
    if (n < heard) return;
    heard = n;
    if (state.mayFound === found_.allowed && state.maySignUp === signUp.allowed) return;
    state.maySignUp = signUp.allowed;
    state.mayFound = found_.allowed;
    // An owner reads more of Quicksilver's own records than was read for them before they were one.
    host.refresh("");
    render();
  }).catch(() => {});
  let andThen;
  const appsAsked = new Promise((done) => {
    andThen = () => {
      const forge = currentForge(route());
      return Promise.all((forge?.fields.apps ?? []).map((app) => session.tokenFor(forge.id, app).catch(() => null))).then(() => done());
    };
    setTimeout(done, 5000);
    // Something that does not answer does not keep the home screen away.
    setTimeout(() => { state.heard.add("late"); homeDrawn.resolve(); render(); }, 8000);
  });
  // Who owns the server is for its owners' Settings, so nothing on the first screen waits for it.
  let follows = false;
  const followOwners = () => {
    if (follows) return;
    follows = true;
    sys.watch("Install", (rows) => {
      state.install = rows.find((row) => row.id === "main")?.fields ?? null;
      // Asked at every change, and not only when the owners are others than they were here: somebody who was taken off and
      // put back between two readings is listed as before, and may have been told no in between.
      askOwner();
      render();
    });
  };
  sys.watch("Forge", (rows) => {
    askOwner();
    // The node reads a person's role from this list at every request. When it changes, so may what they read
    // in the forge's apps and what they may say yes to, so those are looked at again.
    for (const now of rows) {
      const was = forgeOf(now.id);
      if (was && was.fields.members[me()] !== now.fields.members?.[me()]) {
        host.refresh(was.id);
        state.mayDo.clear();
      }
    }
    state.everyForge = rows.filter((p) => !p.pending);
    state.forges = rows.filter((p) => !p.pending && p.fields.members?.[me()]).sort((a, b) => a.fields.title.localeCompare(b.fields.title));
    // Whoever was in a forge and is in none now did not just arrive.
    state.wasIn = state.wasIn || rows.some(isOwn);
    state.loaded = true;
    render();
    // What is followed from here on waits until the first screen is drawn with its apps, and what was asked for ahead of time
    // is good for that screen alone.
    const isHome = route().screen === "home" && currentForge(route());
    Promise.allSettled([lookAtApps(), isHome && homeDrawn.promise]).then(() => { setTimeout(host.settle, 100); early.gets.clear(); early.tokens.clear(); saying.follow(); followOwners(); shares.follow(); });
    lookAtRequests();
    lookAtManage();
    andThen();
  });
  // Over HTTP/1.1 a browser has six connections to an address, and what is asked first has them. What each app shows is
  // what the first screen waits for, so the rest is asked for right after that.
  appsAsked.then(() => {
    sys.watch("Connection", (rows) => {
      state.connections = rows.filter((c) => !c.pending);
      state.heard.add("Connection");
      render();
    });
    sys.watch("Service", (rows) => {
      state.service = rows.find((s) => s.id === "runner") ?? null;
      render();
    });
    sys.watch("Template", (rows) => {
      state.templates = rows.filter((t) => !t.pending);
      render();
    });
    ways.follow();
    sys.watch("AgentKey", (rows) => {
      state.keys = rows.filter((k) => !k.pending).sort((a, b) => a.fields.created - b.fields.created);
      render();
    });
    // An app that an agent built or changed is in the forge before its run says so. The runs there were at the start
    // say nothing of that.
    let started = false;
    sys.watch("Run", (rows) => {
      if (started) lookAtApps();
      started = true;
      // Whether this person has sent the agent anything yet is one of the first things to do in a forge.
      const own = rows.filter((run) => !run.pending && run.fields?.user === me());
      if (own.length === state.runs.length && state.heard.has("Run")) return;
      state.heard.add("Run");
      state.runs = own;
      render();
    });
  });
  // Each step in the browser's history is marked with where it was made from, so that a page which says the place
  // before it (`quicksilver.setAt`) is taken back there and makes no step.
  history.replaceState({ quicksilver: true, from: history.state?.from ?? null }, "");
  addEventListener("hashchange", (event) => {
    // A link that signs this browser in, opened in a tab that is already here, is used as it is on arriving.
    if (route().screen === "device") return location.reload();
    if (!history.state?.quicksilver) history.replaceState({ quicksilver: true, from: new URL(event.oldURL).hash }, "");
    state.notice = null;
    // Going somewhere closes the menu that led there, and the inbox.
    document.querySelector(".menu")?.removeAttribute("open");
    state.shown.inbox = false;
    scrollTo(0, 0);
    render();
    lookAtApps();
    lookAtRequests();
    lookAtThemes(route().screen === "manage");
    lookAtManage();
  });
  document.addEventListener("visibilitychange", lookAtApps);
  // An app on a phone's home screen stays open for days.
  let looked = Date.now();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || Date.now() - looked < 30 * 60_000) return;
    looked = Date.now();
    early.look();
  });
  if (early.isOld) sayOld();
  addEventListener("quicksilver-old", sayOld);
  if (!["app-in", "allow"].includes(route().screen)) offerApp();
  const shutMenu = () => document.querySelector(".menu[open]")?.removeAttribute("open");
  addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (document.querySelector(".menu[open]")) return shutMenu(), document.querySelector(".menu > summary")?.focus();
    if (!state.shown.inbox) return;
    state.shown.inbox = false;
    render();
  });
  // A press anywhere else closes the menu behind your name. A press in a page's frame is not the shell's to
  // hear, but it takes the focus there, which is.
  document.addEventListener("pointerdown", (event) => { if (!event.target.closest?.(".menu")) shutMenu(); });
  addEventListener("blur", () => setTimeout(() => { if (document.activeElement?.tagName === "IFRAME") shutMenu(); }));
  setInterval(lookAtApps, 5_000);
  render();
}

boot().catch((error) => {
  $app.replaceChildren(h("p", { class: "center error" }, `Quicksilver could not start: ${words(error)}`));
});
