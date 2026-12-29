// The one screen that is the client's own, and the only page that may call its commands (`src/lib.rs`).
if (window !== window.top) throw new Error("this page is not for a frame");
const call = (name, input) => window.__TAURI_INTERNALS__.invoke(name, input);
const $ = (id) => document.getElementById(id);
const el = (tag, props, ...kids) => { const made = Object.assign(document.createElement(tag), props); made.append(...kids); return made; };

let asking = null; // the server that is about to be removed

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
    await draw();
  }
}

async function draw() {
  const { servers, last, trouble } = await call("servers");
  if (trouble) say(trouble, true);
  $("servers").replaceChildren(...servers.map((server) => {
    const host = server.origin.replace(/^https:\/\//, "");
    if (asking === server.id) return el("li", { className: "asking" },
      el("p", {}, `Remove ${server.title}? This device is signed out of it, and there is no password: to come back you need a sign-in link from a device that is still in, or a new invite.`),
      el("div", { className: "row" },
        el("button", { type: "button", onclick: () => attempt("", async () => { asking = null; await call("remove", { id: server.id }); }) }, "Remove"),
        el("button", { type: "button", className: "plain", onclick: () => { asking = null; draw(); } }, "Keep it")));
    const open = el("button", { type: "button", className: "server", onclick: () => attempt(`Opening ${server.title}…`, () => call("open", { id: server.id })) },
      el("strong", {}, server.title), server.title === host ? "" : el("span", { className: "quiet" }, host));
    if (server.id === last) open.setAttribute("aria-current", "true");
    return el("li", {}, open, el("button", { type: "button", className: "plain", ariaLabel: `Remove ${server.title}`, onclick: () => { asking = server.id; draw(); } }, "Remove"));
  }));
  return { servers, last };
}

$("add").addEventListener("submit", (event) => {
  event.preventDefault();
  const typed = $("typed").value;
  attempt("Looking for it…", async () => {
    await call("add", { typed });
    $("typed").value = "";
  });
});
// The menu may have changed the list, or have something to say.
addEventListener("focus", () => { if (!document.body.inert) draw(); });

const { servers, last } = await draw();
const again = servers.find((s) => s.id === last);
await attempt(again ? `Opening ${again.title}…` : "", () => call("start"));
if (servers.length === 0) $("typed").focus();
