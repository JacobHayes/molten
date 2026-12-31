// The client's own screen, and the only page that may call its commands (`lib.rs`): the forges of every server this person
// uses, to go to them from. What is on it is made of the shell's own parts and styles (`shell/js/parts.js`,
// `shell/shell.css`), which `ui.mjs` builds in here. This file is what only the app has: the servers, which come from
// its commands, and what is done about one. No server's page hears of any of it.
import { canScan, scan } from "./scan.js";
import { bar, card, forgeList, h, linkForm } from "../../shell/js/parts.js";

if (window !== window.top) throw new Error("this page is not for a frame");
const call = (name, input) => window.__TAURI_INTERNALS__.invoke(name, input);
/* global OFFERED_SERVER -- the server for whoever has none yet, or null (`ui.mjs`) */
const hostOf = (origin) => origin.replace(/^https:\/\//, "");
const isMac = /Mac/.test(navigator.platform);
const isTouch = matchMedia("(pointer: coarse)").matches;
const button = (words, onclick, props) => h("button", { type: "button", onclick, ...props }, words);

let now = { servers: [], last: null, ask: null, is_over: false, unreached: [] };
let doing = null; // what is being done, in words
let wrong = null; // what stood in the way of it
let opened = null; // the server that is being looked after
let isRemoving = false;
let isScanning = false;
let adding = null; // null, "where", "here" or "there"

/** Do one thing at a time, and say what stood in its way. */
async function attempt(words, work) {
  if (doing !== null) return;
  [doing, wrong] = [words, null];
  draw();
  await work().catch((error) => { wrong = String(error?.message ?? error); });
  doing = null;
  await look();
}

async function look() {
  now = await call("list");
  wrong = now.trouble ?? wrong;
  draw();
  if (now.scans) readCode(true);
}

/** Go where a code on another screen leads. Whoever came from a server's page for it goes back there if nothing comes of it. */
async function readCode(isAsked = false) {
  if (isScanning) return;
  isScanning = true;
  const said = await scan().catch((error) => { wrong = error.message; return null; });
  isScanning = false;
  if (said) return add(said);
  if (isAsked && now.is_over && !wrong) return call("leave");
  draw();
}

const change = (say) => () => { say(); draw(); };
const make = (server) => attempt(`Opening ${server.title}…`, async () => { await call("make", { id: server.id }); adding = null; });
const add = (typed) => attempt("Looking for it…", async () => { await call("add", { typed }); adding = null; });
const answer = (yes, words = "") => () => attempt(words, () => call("answer", { yes }));

function draw() {
  // What is typed, and where, outlives a list that is drawn again.
  const typed = Object.fromEntries([...document.querySelectorAll("input")].map((field) => [field.name || "find", field.value]));
  const at = document.activeElement?.matches("input") ? document.activeElement.name || "find" : null;
  const isNew = now.servers.length === 0;
  document.getElementById("app").replaceChildren(
    bar(h("h1", null, "Forges"), now.is_over && button("Close", () => call("leave"), { class: "plain" })),
    h("main", { class: "all-forges" },
      doing && h("p", { class: "quiet", role: "status" }, doing),
      wrong && h("p", { class: "error", role: "alert" }, wrong),
      now.ask && asked(now.ask),
      !isNew && forgeList(listed(), typed.find),
      ways(isNew ? "there" : adding, typed.link)));
  document.body.inert = doing !== null;
  if (at) document.querySelector(at === "find" ? ".forge-list > input" : `input[name="${at}"]`)?.focus();
}

/** The servers as the list has them. Each forge has the number that the keys and the menu count it by. */
function listed() {
  let n = 0;
  return now.servers.map((server) => {
    const isOpen = opened === server.id;
    // One that has said no forges has nobody signed in, or is of a version that does not say.
    const forges = server.forges.length > 0 ? server.forges : [{ id: null, title: "Open this server" }];
    return {
      id: server.origin,
      title: server.title,
      tools: button(isOpen ? "Done" : "Manage", change(() => { opened = isOpen ? null : server.id; isRemoving = false; }), { class: "plain", "aria-label": isOpen ? "Done" : `Manage ${server.title}`, "aria-expanded": String(isOpen) }),
      under: [now.unreached.includes(server.id) && away(server), isOpen && managing(server)],
      forges: forges.map(({ id, title }) => ({
        id, title, href: "#",
        isHere: server.id === now.last && (id === null || id === server.at),
        hint: ++n < 10 && !isTouch && `${isMac ? "⌘" : "Ctrl "}${n}`,
        onclick(event) {
          event.preventDefault();
          open(server, id, title, event);
        },
      })),
    };
  });
}

function open(server, forge, title, event) {
  const beside = !isTouch && (isMac ? event.metaKey : event.ctrlKey);
  return attempt(`Opening ${forge ? title : server.title}…`, () => call("open", { id: server.id, forge, beside }));
}

/** A server that did not answer: its forges are on the list all the same. */
const away = (server) => h("div", { class: "under", "data-unreached": true }, h("p", { class: "error" }, `Can't reach ${server.title}.`),
  h("div", { class: "row" }, button("Try again", (event) => open(server, server.forges.find((forge) => forge.id === server.at)?.id ?? null, server.title, event))));

function managing(server) {
  if (isRemoving) return h("div", { class: "under" },
    h("p", null, `Remove ${server.title}? This device is signed out of it, and there is no password: to come back you need a sign-in link from a device that is still in, or a new invite.`),
    h("div", { class: "row" },
      button("Remove", () => attempt("", async () => { opened = null; isRemoving = false; await call("remove", { id: server.id }); }), { class: "primary" }),
      button("Keep it", change(() => { isRemoving = false; }))));
  return h("div", { class: "under" },
    h("strong", null, hostOf(server.origin)),
    h("p", { class: "quiet" }, server.key ? "It proved that it is the server you added, by its key." : server.doors?.length > 0 ? "It asks who you are before it says who it is." : "It is of a version that has no key to know it by."),
    h("div", { class: "row" }, button("Remove this server", change(() => { isRemoving = true; }))));
}

/** What is to be said before the server that was found, or that a link leads to, is opened. */
function asked(ask) {
  if (ask.what === "link") return linked(ask);
  const { title, was, now: at } = ask;
  return ask.what === "same"
    ? card("section", `This is ${title}`, `The server at ${hostOf(at)} holds the same key as the one you have at ${hostOf(was)}, so it is that one at another address. You sign in once more at the new address.`, null,
      h("div", { class: "row" }, button("Use the new address", answer(true, "Opening it…"), { class: "primary" }), button("Keep both", answer(false))))
    : card("section", `${hostOf(was)} is not the server it was`, null, "It holds another key than before, or none. Either it was set up anew, or somebody else answers at its address. If you do not know why, ask whoever runs it first, and give this one no sign-in link.",
      h("div", { class: "row" }, button("Do not open it", answer(false), { class: "primary" }), button("It was set up anew", answer(true, "Opening it…"))));
}

/** What a link says that it does. Nobody has checked yet whether it does: only its server can. */
function linked({ title, now: at, does, who, is_known }) {
  const [words, said] = {
    "sign-in": ["Sign this device in", `This link signs this device in to ${hostOf(at)} as ${who || "whoever made the link"}. Go on if you made the link yourself, on another device of yours.`],
    invite: ["Open the invite", `This link is an invite to a forge on ${hostOf(at)}.`],
    own: ["Go on", `This link is for whoever runs ${hostOf(at)}, to be its first owner.`],
  }[does] ?? ["Add it", `This link leads to ${hostOf(at)}.`];
  return card("section", `Open ${title}?`, `${said}${is_known ? "" : " That server is not on your list yet."}`, null,
    h("div", { class: "row" }, button(words, answer(true, "Opening it…"), { class: "primary" }), button("Not now", answer(false))));
}

/** Adding a forge: on which server, and if on one that is not here, where that is. */
function ways(where, typed) {
  const isNew = now.servers.length === 0;
  const back = !isNew && button("Cancel", change(() => { adding = null; }), { class: "plain" });
  if (where === "where") return card("section", "Add a forge", null, null,
    button("On a server I already use", () => { if (now.servers.length === 1) return make(now.servers[0]); adding = "here"; draw(); }),
    button("On another server", () => { adding = "there"; draw(); document.querySelector('input[name="link"]').focus(); }), back);
  if (where === "here") return card("section", "On which server?", null, null, now.servers.map((server) => button(server.title, () => make(server))), back);
  if (where === "there") return [isNew && OFFERED_SERVER && card("section", "New to Quicksilver?", `Start on ${hostOf(OFFERED_SERVER)}.`, null,
    button("Open", () => add(OFFERED_SERVER), { class: "primary" })), card("section", "Add a forge", "Give the address of its server, or an invite or sign-in link you were given.", null,
    linkForm(isNew ? "Where is your forge?" : "Where is it?", "Add", add, { value: typed ?? "", placeholder: "quicksilver.example.com" }),
    isTouch && canScan() && button("Scan a code", () => { wrong = null; readCode(); }), back)];
  return button("Add a forge", change(() => { adding = "where"; }));
}

addEventListener("keydown", (event) => {
  if (doing !== null || event.key !== "Escape") return;
  event.preventDefault();
  if (adding || opened) change(() => { adding = opened = null; })(); else if (now.is_over) call("leave");
});
// What is open elsewhere may have changed the list, or have something to say.
for (const name of ["focus", "quicksilver-changed"]) addEventListener(name, () => { if (doing === null) look(); });

await look();
const again = now.servers.find((server) => server.id === now.last);
if (!now.is_over) await attempt(again ? `Opening ${again.title}…` : "", () => call("start"));
if (!isTouch) document.querySelector("input")?.focus();
