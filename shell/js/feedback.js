// Saying what is wrong or missing, from wherever one notices it (docs/feedback.md): the button on every bar, the box
// it opens over the screen, and the list of what was said. The box is the shell's own and lies over an app's page, so
// it works when the page does not. What goes with the words is where the person was and what they saw it on, as the
// shell knows it by itself. A page can open the box (`quicksilver.feedback.open`) and say what it is about, and learns
// nothing of what is written.

import { icon } from "./icons.js";

const MOST = 8000;
/** How many things one piece of feedback can point at. */
const THINGS = 20;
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
  const kept = () => `quicksilver.feedback.${me()}`;
  const draft = () => { try { return JSON.parse(localStorage.getItem(kept())) ?? {}; } catch { return {}; } };
  const keep = (now) => { try { if (now) localStorage.setItem(kept(), JSON.stringify(now)); else localStorage.removeItem(kept()); } catch { /* it is only lost with the box */ } };

  function shut() {
    if (!box.el) return;
    box.unpoint?.();
    box.el.remove();
    box.el = null;
    box.back?.isConnected ? box.back.focus() : document.querySelector("[data-feedback]")?.focus();
    box.back = null;
  }

  /** What was pointed at without the selector, which is for whoever looks for it in the code. */
  const inShort = (element) => (element.includes(" (") ? element.slice(0, element.lastIndexOf(" (")) : element);

  /** All that a piece of feedback points at. What was written before there could be several has one in `seen`. */
  const pointedAt = (f) => (f.pointed?.length > 0 ? f.pointed : f.seen.element ? [f.seen.element] : []);

  /** Where it is about, in a few words. */
  const placed = (seen) => (seen.app ? `${seen.app_title}${seen.page_title ? `: ${seen.page_title}` : ""}` : { home: "the home screen", settings: "Settings", feedback: "this list", join: "the invite", claim: "setting up", nowhere: "this screen" }[seen.screen] ?? (seen.screen.startsWith("manage") ? "Manage" : "this screen"));

  function sent(forge) {
    document.querySelector("[data-feedback-sent]")?.remove();
    clearTimeout(gone);
    const said = h("p", { class: "feedback-sent", role: "status", "data-feedback-sent": true }, forge ? "Sent." : "Sent to whoever runs this Quicksilver.", forge && [" ", h("a", { href: ui.at(forge, "/-/feedback"), onclick: () => said.remove() }, "See it")]);
    document.body.append(said);
    gone = setTimeout(() => said.remove(), 5000);
  }

  function write(asked = {}) {
    if (box.el || !ui.sys) return;
    ui.clear();
    // Where the person is now, whatever changes behind the box while they write.
    const was_at = ui.where(asked);
    const { forge } = was_at;
    // What they pointed at, each as `{ element, rect, from }`. All of it in one app's page or widget, it is that app
    // they mean. Where it is in several, each says which it is in.
    let picked = [];
    const appOf = (one) => (one.from ? `${one.from.app}/${one.from.page ?? ""}` : "");
    const seenNow = () => {
      const one = picked[0]?.from && picked.every((other) => appOf(other) === appOf(picked[0])) ? picked[0].from : null;
      const { forge: _, page_title, ...seen } = one ? ui.where({ from: one }) : was_at;
      return { seen, page_title, within: (what) => (what.from && !one && what.from.app !== was_at.app ? `${ui.where({ from: what.from }).app_title}: ${what.element}` : what.element) };
    };
    const about = text(asked.about, 200);
    const was = draft();
    let id = was.id ?? ui.sys.newId();
    let tried = false; // sent once without an answer, so it may have arrived as it was then
    box.back = document.activeElement?.matches?.("[data-feedback]") ? document.activeElement : null;
    const wrong = h("p", { class: "error", role: "alert", hidden: true });
    const words = h("textarea", { rows: 4, maxlength: MOST, required: true, "aria-label": "Your feedback", placeholder: "What is off, missing or good here?",
      oninput: () => {
        if (tried) [id, tried] = [ui.sys.newId(), false];
        keep(words.value.trim() ? { id, text: words.value } : null);
      },
      onkeydown: (event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); paper.requestSubmit(); } } });
    words.value = was.text ?? "";
    const send = h("button", { class: "primary" }, "Send");
    const place = h("span", { "data-feedback-place": true });
    const chosen = h("div", { class: "feedback-picked" });
    const outlines = h("div");
    const choose = (what) => {
      picked = what;
      const { seen, page_title, within } = seenNow();
      place.textContent = placed({ ...seen, page_title });
      outlines.replaceChildren(...outlined(picked));
      chosen.replaceChildren(
        ...picked.map((one) => h("span", { class: "feedback-chip", "data-feedback-element": true }, h("span", null, inShort(within(one))),
          h("button", { type: "button", class: "plain", "aria-label": `Do not point at ${inShort(one.element)}`, onclick: () => { choose(picked.filter((other) => other !== one)); words.focus(); } }, "×"))),
        h("button", { type: "button", class: "plain feedback-pick", "data-feedback-pointing": true, onclick: async () => {
          const mine = box.el;
          mine.hidden = true;
          const what = await point(picked);
          if (box.el !== mine) return;
          mine.hidden = false;
          if (what) choose(what);
          words.focus();
        } }, picked.length > 0 ? "Change" : "Point at something"));
    };
    choose([]);
    const paper = h("form", { onsubmit: async (event) => {
      event.preventDefault();
      if (!words.value.trim() || send.disabled) return;
      send.disabled = true;
      wrong.hidden = true;
      const mine = box.el;
      try {
        await ui.sys.move("Feedback", id, "send", {
          forge: forge?.id ?? "", name: forge?.fields.names[me()] ?? "", text: words.value.trim(),
          pointed: picked.map((one) => seenNow().within(one).slice(0, 600)),
          seen: { ...seenNow().seen, forge_title: forge?.fields.title ?? "", about, element: "", browser: navigator.userAgent.slice(0, 300), shell: BUILD, width: innerWidth, height: innerHeight, device: device() },
        }).catch((error) => { if (error?.code !== "record_exists") throw error; /* the first try arrived, and its answer did not */ });
        keep(null);
        if (box.el === mine) shut();
        sent(forge);
      } catch (error) {
        tried = true;
        wrong.textContent = `${error?.code === "offline" ? "There is no connection to Quicksilver just now." : ui.words(error)} What you wrote is kept.`;
        wrong.hidden = false;
        send.disabled = false;
      }
    } },
      h("header", null, h("h2", null, "Feedback on ", place), h("button", { type: "button", class: "plain", "aria-label": "Close", title: "Close", onclick: shut }, icon("close"))),
      about && h("p", { class: "quiet", "data-feedback-about": true }, about),
      words, chosen, wrong,
      h("footer", null, h("p", { class: "hint grow" }, forge ? "The admins here and whoever runs this Quicksilver read it, with where you are and what you see it on." : "Whoever runs this Quicksilver reads it, with where you are and what you see it on."), send));
    box.el = h("div", { class: "feedback-away", "data-feedback-open": true,
      onpointerdown: (event) => { if (event.target === box.el) shut(); },
      onkeydown: (event) => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); shut(); }
        // Tab stays in the box for as long as it is open.
        if (event.key !== "Tab") return;
        const stops = [...box.el.querySelectorAll("button:not([disabled]), textarea")];
        const [from, to] = event.shiftKey ? [stops[0], stops.at(-1)] : [stops.at(-1), stops[0]];
        if (document.activeElement === from) { event.preventDefault(); to.focus(); }
      } }, outlines, h("div", { class: "feedback-box", role: "dialog", "aria-modal": "true", "aria-label": "Send feedback" }, paper));
    document.body.append(box.el);
    words.focus();
    words.setSelectionRange(words.value.length, words.value.length);
  }

  // ---- Pointing at what it is about
  //
  // A sheet lies over the whole screen, so a press reaches neither the shell nor a page: a menu does not open, and
  // nothing is done. What is under the press the shell finds itself, and in an app's frame, which it cannot see into,
  // it asks the page's bridge.

  const OURS = ".feedback-point, .feedback-away";
  const questions = new Map(); // number -> what to do with the answer
  let asked = 0;
  const frameOn = (el, rect) => {
    el.hidden = !rect;
    if (rect) Object.assign(el.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  };

  /** An outline around each of some things. */
  const outlined = (things) => things.filter((one) => one.rect).map((one) => { const el = h("div", { class: "feedback-outline picked" }); frameOn(el, one.rect); return el; });

  /** What is at a point of the screen, as `{ element, rect, from }`, or null. */
  async function lookAt(x, y) {
    const el = document.elementsFromPoint(x, y).find((one) => !one.closest(OURS));
    if (el?.tagName !== "IFRAME") return QuicksilverBridge.pointed(x, y, OURS);
    const box = el.getBoundingClientRect();
    return inFrame(el, { x: x - box.left - el.clientLeft, y: y - box.top - el.clientTop });
  }
  /** Something that was pointed at, with where it is by now. */
  async function lookAgain(one) {
    const now = !one.frame ? QuicksilverBridge.pointedAgain(one.element) : one.frame.isConnected ? await inFrame(one.frame, { again: one.element }) : null;
    return { ...one, rect: now?.rect ?? null };
  }
  /** Ask the page in a frame, which the shell cannot see into, about a point of it or something that it said before. */
  async function inFrame(el, what) {
    const n = ++asked;
    const said = await new Promise((done) => {
      questions.set(n, done);
      setTimeout(done, 1000, null);
      el.contentWindow?.postMessage({ quicksilver: 1, point: { n, ...what } }, "*");
    });
    questions.delete(n);
    if (!said) return null;
    const { found, from } = said;
    const box = el.getBoundingClientRect();
    const [left, top] = [box.left + el.clientLeft, box.top + el.clientTop];
    const [rx, ry, width, height] = ["x", "y", "width", "height"].map((k) => Number(found?.rect?.[k]) || 0);
    // Only what shows of it through the frame is outlined, so a page draws on nothing but itself.
    const [l, t] = [Math.max(left + rx, box.left), Math.max(top + ry, box.top)];
    const seen = { x: l, y: t, width: Math.min(left + rx + width, box.right) - l, height: Math.min(top + ry + height, box.bottom) - t };
    const rect = seen.width > 0 && seen.height > 0 ? seen : null;
    return found ? { element: text(found.element, 400), rect, from, frame: el } : { element: "", rect: null, from, frame: el };
  }
  /** A page's answer to what is at a point of it. */
  const pointed = (n, found, from) => questions.get(n)?.({ found, from });

  /**
   * Have the person press what it is about, one thing after another, and answer with all of it, or null if they let it
   * be. `were` is what they had pressed before. Pressing something again lets go of it.
   */
  function point(were) {
    return new Promise((done) => {
      let now = [...were];
      const picks = h("div");
      const outline = h("div", { class: "feedback-outline", hidden: true });
      let looking = false;
      let finger = null;
      // The sheet takes a wheel or a finger that was meant for the app's page under it, so that page is told. The
      // shell's own screens scroll under the sheet by themselves.
      const scroll = ({ clientX: x, clientY: y }, dx, dy) => {
        outline.hidden = true;
        if (document.scrollingElement.scrollHeight > innerHeight + 1) return;
        const el = document.elementsFromPoint(x, y).find((one) => !one.closest(OURS));
        if (el?.tagName !== "IFRAME") return;
        const box = el.getBoundingClientRect();
        moved();
        el.contentWindow?.postMessage({ quicksilver: 1, drag: { x: x - box.left - el.clientLeft, y: y - box.top - el.clientTop, dx, dy } }, "*");
      };
      // What was pressed is elsewhere on the screen after a scroll, and is looked for again once that rests.
      let resting = 0;
      const moved = () => {
        picks.hidden = true;
        clearTimeout(resting);
        resting = setTimeout(async () => {
          const again = await Promise.all(now.map(lookAgain));
          now = now.map((one) => again.find((other) => other.element === one.element && other.frame === one.frame) ?? one);
          picks.hidden = false;
          draw();
        }, 150);
      };
      const end = (what) => { box.unpoint = null; clearTimeout(resting); sheet.remove(); removeEventListener("keydown", keys, true); removeEventListener("scroll", moved, true); done(what); };
      const stop = h("button", { type: "button", class: "plain", onclick: (event) => { event.stopPropagation(); end(null); } }, "Cancel");
      const ready = h("button", { type: "button", class: "primary", onclick: (event) => { event.stopPropagation(); end(now); } }, "Done");
      const keys = (event) => {
        const what = event.key === "Escape" ? null : event.key === "Enter" && document.activeElement !== stop ? now : undefined;
        if (what === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        end(what);
      };
      const line = h("span", { role: "status" });
      const draw = () => {
        picks.replaceChildren(...outlined(now));
        line.textContent = now.length === 0 ? "Press what it is about" : now.length === THINGS ? `${THINGS} picked, and no more fit` : `${now.length} picked`;
        ready.disabled = now.length === 0 && were.length === 0;
      };
      const sheet = h("div", { class: "feedback-point", "data-feedback-point": true, tabindex: "-1",
        onwheel: (event) => scroll(event, -event.deltaX, -event.deltaY),
        ontouchstart: (event) => { finger = event.touches.length === 1 ? event.touches[0] : null; },
        ontouchmove: (event) => {
          const now = event.touches[0];
          if (!finger || event.touches.length > 1) return;
          scroll(finger, now.clientX - finger.clientX, now.clientY - finger.clientY);
          finger = now;
        },
        onclick: async (event) => {
          const what = await lookAt(event.clientX, event.clientY);
          if (!sheet.isConnected || !what?.element) return;
          const same = (one) => one.element === what.element && one.from?.app === what.from?.app && one.from?.page === what.from?.page;
          if (now.some(same)) now = now.filter((one) => !same(one));
          else if (now.length < THINGS) now = [...now, what];
          draw();
        },
        onpointermove: async (event) => {
          if (event.pointerType !== "mouse" || looking) return;
          looking = true;
          const what = await lookAt(event.clientX, event.clientY);
          looking = false;
          frameOn(outline, what?.rect);
        },
      }, picks, outline, h("p", null, line, stop, ready));
      box.unpoint = () => end(null);
      addEventListener("keydown", keys, true);
      addEventListener("scroll", moved, true);
      document.body.append(sheet);
      draw();
      (ready.disabled ? sheet : ready).focus();
    });
  }

  /** The button on every bar, with how much is open for whoever may say that it is done. */
  function button() {
    const open = waiting();
    const el = h("button", { type: "button", class: "plain icon-button feedback-button", "data-feedback": true, "aria-label": open > 0 ? `Send feedback, ${open} open` : "Send feedback", "aria-haspopup": "dialog", title: `Send feedback (${KEYS})`, onclick: () => write() });
    el.append(icon("feedback"));
    if (open > 0) el.append(h("span", { class: "feedback-open", "aria-hidden": "true" }, open > 99 ? "99+" : String(open)));
    return el;
  }

  addEventListener("keydown", (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key !== "/" || event.defaultPrevented) return;
    event.preventDefault();
    if (box.el) shut(); else write();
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
    if (!ui.sys) return;
    followed = true;
    ui.sys.watch("Feedback", (rows) => { list.rows = rows.filter((r) => !r.pending); ui.render(); });
  }

  const mayAct = (f) => f.readers.includes(me()) || state.mayFound;
  /** How much is open that this person may say is done. */
  const waiting = () => (list.rows ?? []).filter((r) => r.fields.status === "Open" && mayAct(r.fields)).length;

  /** The address of where it was written, for somebody who is in that forge, or null. */
  function placeOf({ forge: id, seen }) {
    const forge = ui.forgeOf(id);
    if (!forge) return null;
    if (seen.screen === "app") return ui.pageAt(forge, seen.app, seen.page, seen.at);
    return ["claim", "join", "nowhere"].includes(seen.screen) ? null : ui.at(forge, seen.screen === "home" ? "" : `/-/${seen.screen}`);
  }
  /** What an agent is called, after "agent": one with a key is `claude-code@<key>`, and the forge's own is `<app>-agent`. */
  const agentCalled = (name) => {
    const own = name.split("@")[0].replace(/(^|-)agent$/, "");
    return !own || own.includes("_") ? "" : ` ${own.split("-").map((word) => word.replace(/^./, (c) => c.toUpperCase())).join(" ")}`;
  };
  const when = (ms) => new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  function item(here, { id, fields: f }) {
    const { seen } = f;
    const names = ui.forgeOf(f.forge)?.fields.names ?? {};
    const may = mayAct(f);
    const to = placeOf(f);
    const place = placed({ ...seen, page_title: seen.page && ui.worded(seen.page) });
    const by = (n) => (names[n.by] ? `${names[n.by]}${n.agent ? `'s agent${agentCalled(n.agent)}` : ""}` : n.agent.split("@")[0] || (n.by === f.author ? f.name : "Whoever runs this Quicksilver"));
    const written = (el) => el.closest("li").querySelector("[name=note]").value.trim();
    return h("li", { class: "stack", "data-feedback-id": id, "data-state": f.status, "data-keep": `feedback-${id}` },
      h("p", { class: "words" }, f.text),
      h("p", { class: "quiet" }, `${names[f.author] ?? (f.name || "Somebody in no forge")}, ${when(f.created)}, on `, to ? h("a", { href: to, "data-feedback-way": true }, place) : place, f.forge !== here.id && seen.forge_title && ` in ${seen.forge_title}`),
      seen.about && h("p", { class: "quiet" }, "About: ", seen.about),
      pointedAt(f).length > 0 && h("p", { class: "quiet" }, "Pointing at: ", pointedAt(f).map((one) => h("span", { class: "feedback-chip", "data-feedback-at": true }, inShort(one)))),
      f.notes.length > 0 && h("ul", { class: "notes" }, f.notes.map((n) => h("li", null, h("p", { class: "words" }, n.text), h("p", { class: "quiet" }, `${by(n)}, ${when(n.at)}`)))),
      h("details", { class: "more" }, h("summary", null, "Seen on"),
        h("p", { class: "quiet" }, [`${seen.device}, ${seen.width} × ${seen.height}`, `${seen.mode} (${seen.theme || "default"})`, seen.at && `at ${seen.at}`, ...pointedAt(f), seen.app && `${seen.app}, page version ${seen.page_version}`, f.quicksilver && `Quicksilver ${f.quicksilver.slice(0, 8)}`, seen.shell && `shell ${seen.shell}`, f.kernel && `kernel ${f.kernel.slice(0, 8)}`, seen.browser].filter(Boolean).join(" · "))),
      (may || f.author === me()) && ui.form(({ note }) => note.trim() && ui.sys.move("Feedback", id, "note", { note: note.trim() }),
        h("div", { class: "row" }, h("input", { name: "note", class: "grow", maxlength: 4000, "aria-label": "A note", placeholder: f.status === "Open" && may ? "What came of it, if you like" : "A note" }),
          h("button", null, "Add note"),
          may && (f.status === "Open"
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
        h("button", { type: "button", onclick: () => write() }, "Give feedback")),
      list.rows === null ? h("p", { class: "quiet" }, "Reading…")
        : rows.length === 0 ? h("p", { class: "empty" }, list.tab === "Open" ? "Nothing is open. The button at the top of every screen is where to say something." : "Nothing is done yet.")
          : h("ul", { class: "feedback-list" }, rows.map((row) => item(forge, row))));
  }

  return { write, pointed, follow, waiting, shut, button, screenOf };
}
