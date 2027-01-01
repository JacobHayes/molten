// The parts of a screen that the shell in a browser and the list of forges in the Quicksilver app have in common
// (`client/src/list.js`, docs/client.md). So nothing here knows of a session, of a server, or of whose screen it is on:
// whoever uses a part says what is in it and what comes of a press.
import { icon } from "./icons.js";

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === false || value === null || value === undefined) continue;
    if (name.startsWith("on")) el.addEventListener(name.slice(2), value);
    else if (name === "class") el.className = value;
    // What a field starts with is also what it is when nobody has typed in it (`show` tells the two apart).
    else if (name === "value") { el.value = value; if ("defaultValue" in el) el.defaultValue = value; }
    else el.setAttribute(name, value === true ? "" : value);
  }
  el.append(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false));
  return el;
}

/** The bar at the top: `first` (Quicksilver's mark or a title), and what is at its other end. */
export const bar = (first, ...kids) => h("header", { class: "bar" }, first, h("span", { class: "grow" }), kids);

/** A card for one thing: what it is, a line on it, what went wrong, and what there is to do. */
export const card = (tag, title, lead, wrong, ...kids) => h(tag, { class: "card-screen panel" },
  h("h2", null, title), lead && h("p", { class: "quiet" }, lead), wrong && h("p", { class: "error", role: "alert" }, wrong), kids);

let passing = 0;
/** Say that something was done, for as long as it takes to read. */
export function sayDone(...kids) {
  document.querySelector("[data-said]")?.remove();
  clearTimeout(passing);
  const said = h("p", { class: "said", role: "status", "data-said": true, onclick: (e) => { if (e.target.closest("a")) said.remove(); } }, kids);
  document.body.append(said);
  passing = setTimeout(() => said.remove(), 5000);
}

/** A field for an address or a link that somebody was given, for where there is no address bar. `onlink` gets what is in it. */
export const linkForm = (label, action, onlink, props) => h("form", { "data-ways-in": true, onsubmit: (e) => {
  e.preventDefault();
  onlink(new FormData(e.target).get("link"));
} }, h("div", { class: "row" }, h("label", { class: "grow" }, label, h("input", { name: "link", required: true, autocomplete: "off", autocapitalize: "none", autocorrect: "off", spellcheck: "false", ...props })), h("button", null, action)));

/** A button that opens the list of forges, with what it is to say beside the icon. */
export const switchButton = (said, props) => h("button", { type: "button", class: "switch", "data-switch": true, "aria-haspopup": "dialog", ...props }, icon("forges"), said && h("span", null, said));

/**
 * The forges there are to go to, by server: `[{ id, title, forges: [{ id, title, href, isHere, hint, onclick }], tools, under }]`.
 * A browser is at one server, which needs no `title`. The app has several, each with its `tools` beside its name and
 * what is open of it `under` that. `words` is what is being looked for, for a list that is drawn again.
 */
export function forgeList(servers, words = "") {
  const isLong = servers.length > 1 || servers.some((server) => server.forges.length > 7);
  const groups = h("div");
  const find = isLong && h("input", { type: "search", value: words, "aria-label": "Find a forge", placeholder: "Find a forge…", autocomplete: "off", autocapitalize: "none", autocorrect: "off", spellcheck: "false", oninput: draw });
  function draw() {
    const looked = (find ? find.value : "").toLowerCase().split(/\s+/).filter(Boolean);
    const found = servers.map((server) => [server, server.forges.filter((forge) => looked.every((word) => `${forge.title} ${server.title ?? ""}`.toLowerCase().includes(word)))])
      .filter(([, forges]) => looked.length === 0 || forges.length > 0);
    groups.replaceChildren(...found.map(([server, forges]) => h("section", { class: server.title && "panel", "data-server": server.id, "aria-label": server.title },
      server.title && h("header", null, h("h3", { class: "grow" }, server.title), server.tools),
      server.under,
      h("ul", null, forges.map(({ id, title, href, isHere, hint, onclick }) => h("li", null, h("a", { href, onclick, "data-forge": id ?? "", "aria-current": isHere && "true" }, h("span", { class: "grow" }, title), hint && h("kbd", { "aria-hidden": "true" }, hint))))))));
    if (found.length === 0 && servers.length > 0) groups.replaceChildren(h("p", { class: "quiet none" }, "No forge has that in its name."));
  }
  draw();
  return h("div", { class: "forge-list", onkeydown: (event) => {
    const rows = [...groups.querySelectorAll("[data-forge]")];
    const at = rows.indexOf(document.activeElement);
    if (event.key === "Enter" && document.activeElement === find) rows[0]?.click();
    else if (event.key === "ArrowUp" && at === 0 && find) find.focus();
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") rows[Math.max(0, Math.min(at + (event.key === "ArrowDown" ? 1 : -1), rows.length - 1))]?.focus();
    else return;
    event.preventDefault();
  } }, find, groups);
}
