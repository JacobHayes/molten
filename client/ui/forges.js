// The one screen that is the client's own, and the only page that may call its commands (`src/lib.rs`): every forge this
// person is in, on every server they use, in one list to go to them from. Servers are looked after in the same place.
if (window !== window.top) throw new Error("this page is not for a frame");
const call = (name, input) => window.__TAURI_INTERNALS__.invoke(name, input);
const $ = (id) => document.getElementById(id);
const el = (tag, props, ...kids) => {
  const made = Object.assign(document.createElement(tag), props);
  for (const name of ["aria-current", "aria-expanded", "data-forge", "data-server"]) if (props?.[name] !== undefined) made.setAttribute(name, props[name]);
  made.append(...kids.flat().filter((kid) => kid !== null && kid !== undefined && kid !== false));
  return made;
};
const button = (words, onclick, props) => el("button", { type: "button", onclick, ...props }, words);
const hostOf = (origin) => origin.replace(/^https:\/\//, "");
const isMac = /Mac/.test(navigator.platform);
const isTouch = matchMedia("(pointer: coarse)").matches;

let now = { servers: [], last: null, ask: null, is_over: false };
let opened = null; // the server that is being looked after
let isRemoving = false;
let adding = null; // null, "where", "here" or "there"

function say(words, isTrouble = false) {
  $("said").textContent = words ?? "";
  $("said").hidden = !words;
  $("said").classList.toggle("trouble", isTrouble);
}

/** Do one thing at a time, and say what stood in its way. */
async function attempt(words, work) {
  if (document.body.inert) return;
  document.body.inert = true;
  say(words);
  try {
    await work();
    say("");
  } catch (error) {
    say(String(error?.message ?? error), true);
  } finally {
    document.body.inert = false;
    await look();
  }
}

async function look() {
  now = await call("list");
  if (now.trouble) say(now.trouble, true);
  draw();
}

/** Every forge as something to go to, in the order that the keys count them in. A server that has said none is one too:
 * nobody is signed in there, or it is of a version that does not say. */
function places() {
  return now.servers.flatMap((server) => (server.forges.length > 0 ? server.forges : [null]).map((forge) => ({ server, forge, title: forge?.title ?? "Open this server" })));
}

function go({ server, forge, title }, event) {
  const beside = !isTouch && (isMac ? event.metaKey : event.ctrlKey);
  attempt(`Opening ${forge ? title : server.title}…`, () => call("open", { id: server.id, forge: forge?.id ?? null, beside }));
}

function draw() {
  const words = $("find").value.toLowerCase().split(/\s+/).filter(Boolean);
  const all = places();
  $("leave").hidden = !now.is_over;
  $("find").hidden = all.length < 2;
  drawAsk();
  const kept = $("find").hidden ? all : all.filter(({ server, title }) => words.every((word) => `${title} ${server.title}`.toLowerCase().includes(word)));
  $("servers").replaceChildren(...now.servers.map((server) => {
    const rows = kept.filter((place) => place.server === server);
    if (words.length > 0 && rows.length === 0) return null;
    const isOpen = opened === server.id;
    const name = el("h2", { id: `of-${server.id}` }, server.title);
    return el("section", { className: "server", "data-server": server.origin, ariaLabel: server.title },
      el("header", {}, name, button(isOpen ? "Done" : "Manage", () => { opened = isOpen ? null : server.id; isRemoving = false; draw(); }, { className: "plain", ariaLabel: isOpen ? "Done" : `Manage ${server.title}`, "aria-expanded": String(isOpen) })),
      isOpen && managing(server),
      el("ul", {}, rows.map((place) => {
        const n = all.indexOf(place) + 1;
        const isHere = server.id === now.last && (place.forge === null || place.forge.id === server.at);
        return el("li", {}, el("button", { type: "button", className: "go", "data-forge": place.forge?.id ?? "", ...(isHere ? { "aria-current": "true" } : {}), onclick: (event) => go(place, event) },
          el("span", {}, place.title), !isTouch && n < 10 && el("small", { ariaHidden: "true" }, `${isMac ? "⌘" : "Ctrl "}${n}`)));
      })));
  }).filter(Boolean));
  if (now.servers.length > 0 && kept.length === 0) $("servers").replaceChildren(el("p", { className: "quiet" }, "No forge has that in its name."));
  drawMore();
}

function managing(server) {
  if (isRemoving) return el("div", { className: "card warns" },
    el("p", {}, `Remove ${server.title}? This device is signed out of it, and there is no password: to come back you need a sign-in link from a device that is still in, or a new invite.`),
    el("div", { className: "row" },
      button("Remove", () => attempt("", async () => { opened = null; isRemoving = false; await call("remove", { id: server.id }); })),
      button("Keep it", () => { isRemoving = false; draw(); }, { className: "second" })));
  return el("div", { className: "card" },
    el("p", {}, el("strong", {}, hostOf(server.origin))),
    el("p", { className: "quiet" }, server.key ? "It proved that it is the server you added, by its key." : server.doors.length > 0 ? "It asks who you are before it says who it is." : "It is of a version that has no key to know it by."),
    el("div", { className: "row" }, button("Remove this server", () => { isRemoving = true; draw(); }, { className: "second" })));
}

/** What is to be said before a server that was found is opened. */
function drawAsk() {
  const { ask } = now;
  $("ask").hidden = !ask;
  $("ask").className = ask && !ask.is_same ? "card warns" : "card";
  if (!ask) return $("ask").replaceChildren();
  const yes = (words, props) => button(words, () => attempt("Opening it…", () => call("answer", { yes: true })), props);
  const no = (words, props) => button(words, () => attempt("", () => call("answer", { yes: false })), props);
  const [title, said, ...ways] = ask.is_same
    ? [`This is ${ask.title}`, `The server at ${hostOf(ask.now)} holds the same key as the one you have at ${hostOf(ask.was)}, so it is that one at another address. You sign in once more at the new address.`, yes("Use the new address"), no("Keep both", { className: "second" })]
    : [`${hostOf(ask.was)} is not the server it was`, "It holds another key than before, or none. Either it was set up anew, or somebody else answers at its address. If you do not know why, ask whoever runs it first, and give this one no sign-in link.", no("Do not open it"), yes("It was set up anew", { className: "second" })];
  $("ask").replaceChildren(el("h2", { id: "ask-title" }, title), el("p", { id: "ask-words" }, said), el("div", { className: "row" }, ways));
}

function drawMore() {
  const typed = $("typed")?.value ?? "";
  const hadFocus = document.activeElement?.id === "typed";
  const where = now.servers.length === 0 ? "there" : adding;
  const back = now.servers.length > 0 && button("Cancel", () => { adding = null; draw(); }, { className: "plain" });
  const parts = {
    where: () => el("div", { className: "card" }, el("h2", {}, "Add a forge"),
      button("On a server I already use", () => { if (now.servers.length === 1) return make(now.servers[0]); adding = "here"; draw(); }, { className: "second" }),
      button("On another server", () => { adding = "there"; draw(); $("typed").focus(); }, { className: "second" }), back),
    here: () => el("div", { className: "card" }, el("h2", {}, "On which server?"), now.servers.map((server) => button(server.title, () => make(server), { className: "second" })), back),
    there: () => el("form", { id: "add", onsubmit: add },
      el("label", { htmlFor: "typed" }, now.servers.length === 0 ? "Where is your forge?" : "Where is it?"),
      el("p", { id: "how", className: "quiet" }, "The address of its server, or an invite or sign-in link you were given."),
      el("div", { className: "row" }, el("input", { id: "typed", name: "typed", required: true, value: typed, autocomplete: "off", autocapitalize: "off", spellcheck: false, placeholder: "molten.example.com" }), el("button", {}, "Add")), back),
  };
  $("more").replaceChildren(where ? parts[where]() : button("Add a forge", () => { adding = "where"; draw(); }, { className: "second" }));
  if (hadFocus) $("typed")?.focus();
}

const make = (server) => attempt(`Opening ${server.title}…`, async () => { await call("make", { id: server.id }); adding = null; });

function add(event) {
  event.preventDefault();
  const typed = $("typed").value;
  attempt("Looking for it…", async () => {
    await call("add", { typed });
    $("typed").value = "";
    adding = null;
  });
}

$("leave").addEventListener("click", () => call("leave"));
$("find").addEventListener("input", draw);
addEventListener("keydown", (event) => {
  if (document.body.inert) return;
  const rows = [...document.querySelectorAll("button.go")];
  const at = rows.indexOf(document.activeElement);
  if (event.key === "Escape") {
    event.preventDefault();
    if (adding || opened) { adding = opened = null; draw(); } else if (now.is_over) call("leave");
  } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && rows.length > 0) {
    event.preventDefault();
    const to = at + (event.key === "ArrowDown" ? 1 : -1);
    if (to < 0 && !$("find").hidden) $("find").focus(); else rows[Math.max(0, Math.min(to, rows.length - 1))].focus();
  } else if (event.key === "Enter" && document.activeElement === $("find") && rows[0]) {
    event.preventDefault();
    rows[0].click();
  }
});
// What is open elsewhere may have changed the list, or have something to say.
for (const name of ["focus", "molten-changed"]) addEventListener(name, () => { if (!document.body.inert) look(); });

await look();
const again = now.servers.find((server) => server.id === now.last);
if (!now.is_over) await attempt(again ? `Opening ${again.title}…` : "", () => call("start"));
if (!isTouch) ($("find").hidden ? $("typed") : $("find"))?.focus();
