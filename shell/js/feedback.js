// Saying what is wrong or missing, from wherever one notices it (docs/feedback.md): the button on every bar, the box
// it opens over the screen, and the list of what was said. The box is the shell's own and lies over an app's page, so
// it works when the page does not. What goes with the words is where the person was and what they saw it on, as the
// shell knows it by itself. A page can open the box (`molten.feedback.open`) and say what it is about, and learns
// nothing of what is written.

const MOST = 8000;
const KEYS = `${/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl "}/`;
/** The name of this very build of the shell, which is in the name of its script. */
const BUILD = /shell-([0-9a-f]+)\.js/.exec(import.meta.url)?.[1] ?? "";

const device = () => (!matchMedia("(pointer: coarse)").matches ? "computer" : Math.min(screen.width, screen.height) < 600 ? "phone" : "tablet");
const text = (value, most) => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, most);

/**
 * `ui` is what the shell draws and moves with. `ui.where(asked)` says what is on the screen, or what `asked` (a
 * page's frame) is, as `{ forge, screen, app, app_title, page, page_title, at, page_version, theme, mode }`.
 */
export function feedback(ui) {
  const { h, state, me } = ui;
  const box = { el: null, back: null };
  let gone = null; // the timer of the line that says it was sent

  // What was written and not sent is kept in this browser, under the id it will be sent as.
  const kept = () => `molten.feedback.${me()}`;
  const draft = () => { try { return JSON.parse(localStorage.getItem(kept())) ?? {}; } catch { return {}; } };
  const keep = (now) => { try { if (now) localStorage.setItem(kept(), JSON.stringify(now)); else localStorage.removeItem(kept()); } catch { /* it is only lost with the box */ } };

  function shut() {
    if (!box.el) return;
    box.el.remove();
    box.el = null;
    box.back?.isConnected ? box.back.focus() : document.querySelector("[data-feedback]")?.focus();
    box.back = null;
  }

  /** Where it is about, in a few words. */
  const placed = (seen) => (seen.app ? `${seen.app_title}${seen.page_title ? `: ${seen.page_title}` : ""}` : { home: "the home screen", settings: "Settings", feedback: "this list", join: "the invite", claim: "setting up", nowhere: "this screen" }[seen.screen] ?? (seen.screen.startsWith("manage") ? "Manage" : "this screen"));

  function sent(forge) {
    document.querySelector("[data-feedback-sent]")?.remove();
    clearTimeout(gone);
    const said = h("p", { class: "feedback-sent", role: "status", "data-feedback-sent": true }, "Sent.", forge && [" ", h("a", { href: ui.at(forge, "/-/feedback"), onclick: () => said.remove() }, "See it")]);
    document.body.append(said);
    gone = setTimeout(() => said.remove(), 5000);
  }

  function open(asked = {}) {
    if (box.el || !ui.sys) return;
    ui.clear();
    // Where the person is now, whatever changes behind the box while they write.
    const { forge, page_title, ...seen } = ui.where(asked);
    const about = text(asked.about, 200);
    const was = draft();
    const id = was.id ?? ui.sys.newId();
    box.back = document.activeElement?.matches?.("[data-feedback]") ? document.activeElement : null;
    const wrong = h("p", { class: "error", role: "alert", hidden: true });
    const words = h("textarea", { rows: 4, maxlength: MOST, required: true, "aria-label": "Your feedback", placeholder: "What is off, missing or good here?",
      oninput: () => keep(words.value.trim() ? { id, text: words.value } : null),
      onkeydown: (event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); write.requestSubmit(); } } });
    words.value = was.text ?? "";
    const send = h("button", { class: "primary" }, "Send");
    const write = h("form", { onsubmit: async (event) => {
      event.preventDefault();
      if (!words.value.trim() || send.disabled) return;
      send.disabled = true;
      wrong.hidden = true;
      const mine = box.el;
      try {
        await ui.sys.move("Feedback", id, "send", {
          forge: forge?.id ?? "", name: forge?.fields.names[me()] ?? "", text: words.value.trim(),
          seen: { ...seen, forge_title: forge?.fields.title ?? "", about, element: "", browser: navigator.userAgent.slice(0, 300), shell: BUILD, width: innerWidth, height: innerHeight, device: device() },
        }).catch((error) => { if (error?.code !== "record_exists") throw error; /* the first try arrived, and its answer did not */ });
        keep(null);
        if (box.el === mine) shut();
        sent(forge);
      } catch (error) {
        wrong.textContent = `${ui.words(error)} What you wrote is kept.`;
        wrong.hidden = false;
        send.disabled = false;
      }
    } },
      h("header", null, h("h2", null, "Feedback on ", h("span", { "data-feedback-place": true }, placed({ ...seen, page_title }))), h("button", { type: "button", class: "plain", "aria-label": "Close", onclick: shut }, "×")),
      about && h("p", { class: "quiet", "data-feedback-about": true }, about),
      words, wrong,
      h("footer", null, h("p", { class: "hint grow" }, forge ? "The admins here and whoever runs this Molten read it, with where you are and what you see it on." : "Whoever runs this Molten reads it, with where you are and what you see it on."), send));
    box.el = h("div", { class: "feedback-away", "data-feedback-open": true,
      onpointerdown: (event) => { if (event.target === box.el) shut(); },
      onkeydown: (event) => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); shut(); }
        // Tab stays in the box for as long as it is open.
        if (event.key !== "Tab") return;
        const stops = [...box.el.querySelectorAll("button:not([disabled]), textarea")];
        const [from, to] = event.shiftKey ? [stops[0], stops.at(-1)] : [stops.at(-1), stops[0]];
        if (document.activeElement === from) { event.preventDefault(); to.focus(); }
      } }, h("div", { class: "feedback-box", role: "dialog", "aria-modal": "true", "aria-label": "Send feedback" }, write));
    document.body.append(box.el);
    words.focus();
    words.setSelectionRange(words.value.length, words.value.length);
  }

  /** The button on every bar. */
  function button() {
    const el = h("button", { type: "button", class: "plain feedback-button", "data-feedback": true, "aria-label": "Send feedback", "aria-haspopup": "dialog", title: `Send feedback (${KEYS})`, onclick: () => open() });
    el.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" d="M2 2.5h12v8.500H7.500L4 14v-3H2z"/></svg>';
    return el;
  }

  addEventListener("keydown", (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key !== "/" || event.defaultPrevented) return;
    event.preventDefault();
    if (box.el) shut(); else open();
  });
  addEventListener("hashchange", () => {
    shut();
    if (location.hash.endsWith("/-/feedback")) document.querySelector("[data-feedback-sent]")?.remove();
  });

  // ---- What was said

  let followed = false;
  const list = { rows: null, tab: "Open" };
  function follow() {
    if (followed) return;
    followed = true;
    ui.sys.watch("Feedback", (rows) => { list.rows = rows.filter((r) => !r.pending); ui.render(); });
  }

  /** The address of where it was written, for somebody who is in that forge, or null. */
  function placeOf({ forge: id, seen }) {
    const forge = ui.forgeOf(id);
    if (!forge) return null;
    if (seen.screen === "app") return ui.pageAt(forge, seen.app, seen.page, seen.at);
    return ["claim", "join", "nowhere"].includes(seen.screen) ? null : ui.at(forge, seen.screen === "home" ? "" : `/-/${seen.screen}`);
  }
  const when = (ms) => new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  function item(here, { id, fields: f }) {
    const { seen } = f;
    const names = ui.forgeOf(f.forge)?.fields.names ?? {};
    const mayAct = f.readers.includes(me()) || state.mayFound;
    const to = placeOf(f);
    const place = placed({ ...seen, page_title: seen.page && ui.worded(seen.page) });
    const by = (n) => (names[n.by] ? `${names[n.by]}${n.agent ? `'s agent ${n.agent}` : ""}` : n.agent || (n.by === f.author ? f.name : "Whoever runs this Molten"));
    const written = (el) => el.closest("li").querySelector("[name=note]").value.trim();
    return h("li", { class: "stack", "data-feedback-id": id, "data-state": f.status, "data-keep": `feedback-${id}` },
      h("p", { class: "words" }, f.text),
      h("p", { class: "quiet" }, `${names[f.author] ?? (f.name || "Somebody in no forge")}, ${when(f.created)}, on `, to ? h("a", { href: to, "data-feedback-way": true }, place) : place, f.forge !== here.id && seen.forge_title && ` in ${seen.forge_title}`),
      seen.about && h("p", { class: "quiet" }, "About: ", seen.about),
      seen.element && h("p", { class: "quiet" }, "Picked: ", seen.element),
      f.notes.length > 0 && h("ul", { class: "notes" }, f.notes.map((n) => h("li", null, h("p", { class: "words" }, n.text), h("p", { class: "quiet" }, `${by(n)}, ${when(n.at)}`)))),
      h("details", { class: "more" }, h("summary", null, "Seen on"),
        h("p", { class: "quiet" }, [`${seen.device}, ${seen.width} × ${seen.height}`, `${seen.mode} (${seen.theme || "default"})`, seen.at && `at ${seen.at}`, seen.app && `${seen.app}, page version ${seen.page_version}`, f.molten && `Molten ${f.molten.slice(0, 8)}`, seen.shell && `shell ${seen.shell}`, f.kernel && `kernel ${f.kernel.slice(0, 8)}`, seen.browser].filter(Boolean).join(" · "))),
      (mayAct || f.author === me()) && ui.form(({ note }) => note.trim() && ui.sys.move("Feedback", id, "note", { text: note.trim() }),
        h("div", { class: "row" }, h("input", { name: "note", class: "grow", maxlength: 4000, "aria-label": "A note", placeholder: f.status === "Open" && mayAct ? "What came of it, if you like" : "A note" }),
          h("button", null, "Add note"),
          mayAct && (f.status === "Open"
            ? h("button", { type: "button", class: "primary", "aria-label": `Done: ${f.text.slice(0, 60)}`, onclick: (e) => { const note = written(e.target); const typed = e.target.form; ui.attempt(async () => { await ui.sys.move("Feedback", id, "done", note ? { note } : {}); typed.reset(); }, e.target); } }, "Done")
            : h("button", { type: "button", onclick: (e) => ui.attempt(() => ui.sys.move("Feedback", id, "reopen"), e.target) }, "Reopen")))));
  }

  /** Everything this person may read of what was said, from every forge: their own, and more for an admin or the owner. */
  function screenOf(forge) {
    follow();
    // A record that may be read no more is not news here for some minutes, so who is no admin any more is asked first.
    const all = (list.rows ?? []).filter(({ fields: f }) => f.author === me() || state.mayFound || ui.forgeOf(f.forge)?.fields.members[me()] === "admin");
    const of = (status) => all.filter((r) => r.fields.status === status).sort((a, b) => (status === "Open" ? b.fields.created - a.fields.created : b.fields.updated - a.fields.updated));
    const rows = of(list.tab);
    return h("main", { class: "home", "data-screen": "feedback" },
      h("div", { class: "row feedback-head" },
        h("div", { class: "segments", role: "group", "aria-label": "Which feedback" }, ["Open", "Done"].map((tab) => h("button", { type: "button", "aria-pressed": String(list.tab === tab), onclick: () => { list.tab = tab; ui.render(); } }, `${tab} (${of(tab).length})`))),
        h("button", { type: "button", onclick: () => open() }, "Write some")),
      list.rows === null ? h("p", { class: "quiet" }, "Reading…")
        : rows.length === 0 ? h("p", { class: "empty" }, list.tab === "Open" ? "Nothing is open. The button at the top of every screen is where to say something." : "Nothing is done yet.")
          : h("ul", { class: "feedback-list" }, rows.map((row) => item(forge, row))));
  }

  return { open, shut, button, screenOf };
}
