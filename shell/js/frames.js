// Frames: an app's page or widget, shown by the shell and kept apart from it.
//
// The shell reads the page from the gateway with the viewer's token for that app, so a private app's page is there
// for the people of its forge alone, and puts it in a frame that is sandboxed without `allow-same-origin`. Such a
// page has an origin of its own: it cannot read the shell's memory, storage or cookies, cannot reach the gateway
// with anyone's sign-in, and cannot move the window it sits in. All it can do is send messages up. The shell
// answers a message only from a window it made itself, for the app it made that window for, and only with the
// pass it gave that window's first page when it came in. A page that the frame went on to afterwards has the
// window but not the pass. A frame that loads a second time is therefore taken away and the app's page is put up
// afresh, in a new frame with a new pass: Back does that to a frame whose page made a step of its own in the
// browser's history. The page finds where the person was in `me.at` and `molten.kept()`.
//
// What the forge looks like goes down to every frame the same way: the names and values of the theme, which the
// bridge puts on the page, and the bytes of Molten's own fonts, which a frame may not fetch from here itself.
import { bundledFont } from "./theme.js";

const frames = new Set(); // { iframe, transport, pass, entered }
let look = null; // what `theme.js` calls a message: { contract, title, mode, vars, fonts }

function dress(frame) {
  const to = frame.iframe.contentWindow;
  if (!look || !to) return;
  to.postMessage({ molten: 1, theme: look }, "*");
  const sent = (frame.fonts ??= new Set());
  for (const family of look.fonts.filter((f) => !sent.has(f))) {
    sent.add(family);
    bundledFont(family).then((fonts) => { if (fonts.length > 0) frame.iframe.contentWindow?.postMessage({ molten: 1, fonts }, "*"); });
  }
}

/** Say what every frame looks like from now on, those that are open included. */
export function setLook(said) {
  look = said;
  for (const frame of frames) if (frame.entered) dress(frame);
}

/**
 * A page with the theme in it from its first paint, so that it does not start in the default and change. The
 * values were read by `theme.js`, so nothing but names and plain values is written here.
 */
function dressed(html) {
  if (!look) return html;
  const scheme = look.mode === "system" ? "light dark" : look.mode;
  const css = `:root:root{${Object.entries(look.vars).map(([name, value]) => `${name}:${value}`).join(";")};color-scheme:${scheme}}`;
  const at = /<head[^>]*>/i.exec(html);
  return at ? `${html.slice(0, at.index + at[0].length)}<style data-molten-theme>${css}</style>${html.slice(at.index + at[0].length)}` : html;
}

addEventListener("message", async (event) => {
  // A frame has its window only while it is in the page, so the window is looked up when a message comes.
  let frame = null;
  for (const one of frames) if (one.iframe.contentWindow === event.source) frame = one;
  const m = event.data;
  if (!frame || !m || m.molten !== 1) return;
  if (m.enter === true) {
    // A sandboxed frame's origin is opaque, so `*` is the only target there is. The window is the one made here.
    if (!frame.entered) event.source.postMessage({ molten: 1, pass: frame.pass }, "*");
    frame.entered = true;
    dress(frame);
    return;
  }
  if (m.pass !== frame.pass || typeof m.op !== "string") return;
  const reply = (rest) => event.source.postMessage({ molten: 1, id: m.id, ...rest }, "*");
  try {
    reply({ ok: true, value: await frame.transport.call(m.op, m.args) });
  } catch (error) {
    const { status = 500, code = "failed", why = String(error?.message ?? error) } = error ?? {};
    reply({ ok: false, error: { status, code, why } });
  }
});

/**
 * How tall a page that asked for `height` is made: at least a line of controls and at most 640. Where `mayVanish`
 * (a slot), a page may be one quiet line, and one that asks for 0 gets none and is off the screen.
 */
export function heightOf(height, mayVanish = false) {
  const asked = Number(height) || 0;
  return mayVanish && asked <= 0 ? 0 : Math.max(mayVanish ? 28 : 60, Math.min(asked, 640));
}

// ---- A page of one app shown inside a page of another
//
// A page must not pass another app's calls on, or it could act in that app. So the page leaves room and asks the
// shell (`molten.embed`), and the shell shows the other app's page itself: in a frame of its own, with that app's
// own context and pass, exactly as it shows a widget. The frame lies over the room the page left, in a layer that
// is cut to the box of the page's own frame, so it is never drawn outside that frame or over the shell. The page
// says where the room is, in its own viewport, whenever that changes, and hears how tall the other page wants to
// be. It hears nothing else of it.

/** How many pages one frame may have shown inside it at a time. */
const EMBEDS = 8;
const EMBED_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A rectangle that a page said, as `{ x, y, width, height }` in CSS pixels, or null if it is none. */
function boxOf(said) {
  const n = [said?.x, said?.y, said?.width, said?.height].map(Number);
  if (!n.every(Number.isFinite) || n[2] < 0 || n[3] < 0) return null;
  const within = (v) => Math.max(-100_000, Math.min(v, 100_000));
  return { x: within(n[0]), y: within(n[1]), width: Math.min(n[2], 8000), height: Math.min(n[3], 8000) };
}

/**
 * What the page in `iframe` may have shown inside it. `find({ app, page })` is the shell's word on what that
 * names: `{ ctx, page, kind, title }`, or it throws. Answers with the calls of the bridge and a way to end it all.
 */
function embedsOf(iframe, container, host, find) {
  const open = new Map(); // id -> { box, inner, unmount }
  let layer = null;
  let sized = null;
  const tell = (id, more) => iframe.contentWindow?.postMessage({ molten: 1, event: { sub: id, ...more } }, "*");
  const px = (n) => `${n}px`;
  /** The layer lies exactly over what the page's frame shows. */
  const fit = () => {
    if (layer) Object.assign(layer.style, { left: px(iframe.offsetLeft + iframe.clientLeft), top: px(iframe.offsetTop + iframe.clientTop), width: px(iframe.clientWidth), height: px(iframe.clientHeight) });
  };
  const drop = (id) => {
    const one = open.get(id);
    if (!one) return;
    open.delete(id);
    one.unmount();
    one.box.remove();
    if (open.size > 0) return;
    sized?.disconnect();
    layer?.remove();
    layer = sized = null;
  };
  const calls = {
    "embed.open": ({ id, app, page }) => {
      if (typeof id !== "string" || !EMBED_ID.test(id) || open.has(id)) throw { status: 400, code: "bad_name", why: "an embed needs an id of its own" };
      if (open.size >= EMBEDS) throw { status: 429, code: "too_many_embeds", why: `a page shows ${EMBEDS} pages of other apps at most` };
      const found = find({ app, page: page ?? undefined });
      if (!layer) {
        layer = Object.assign(document.createElement("div"), { className: "embeds" });
        // The layer is placed against the box that holds the frame.
        if (getComputedStyle(container).position === "static") container.style.position = "relative";
        container.append(layer);
        sized = new ResizeObserver(fit);
        sized.observe(iframe);
        sized.observe(container);
        fit();
      }
      const inner = Object.assign(document.createElement("div"), { className: "embed-page" });
      const box = Object.assign(document.createElement("div"), { className: "embed" });
      box.dataset.embed = `${found.ctx.app}/${found.page ?? ""}`;
      box.append(inner);
      layer.append(box);
      // A wheel or a finger over the page shown here would move nothing: this frame takes it, and what it lies
      // over is another frame. So its bridge says how far, and the page that left the room scrolls by that.
      const scrolled = ({ dy }) => { if (Number.isFinite(Number(dy))) tell(id, { scroll: Math.max(-4000, Math.min(Number(dy), 4000)) }); };
      const unmount = mountFrame(inner, host, { ...found.ctx, embed: null, extra: { ...found.ctx.extra, scrolled } }, {
        page: found.page, title: found.title,
        onResize: (height) => tell(id, { height }),
        onGone: (why) => { drop(id); tell(id, { gone: why }); },
      });
      open.set(id, { box, inner, unmount });
      return { page: found.page ?? null, kind: found.kind };
    },
    // Where the room is: `rect` is the room, `clip` the part of the page's viewport it may be seen in (what the
    // page scrolls it under is outside that), and `shown` is false while the room is not on the page's screen.
    "embed.place": ({ id, rect, clip, shown }) => {
      const one = open.get(id);
      if (!one) return;
      fit();
      const room = boxOf(rect);
      const frame = { x: 0, y: 0, width: iframe.clientWidth, height: iframe.clientHeight };
      const cut = boxOf(clip) ?? frame;
      const x = Math.max(room?.x ?? 0, cut.x, 0);
      const y = Math.max(room?.y ?? 0, cut.y, 0);
      const right = Math.min((room?.x ?? 0) + (room?.width ?? 0), cut.x + cut.width, frame.width);
      const bottom = Math.min((room?.y ?? 0) + (room?.height ?? 0), cut.y + cut.height, frame.height);
      const seen = shown !== false && room !== null && right - x >= 1 && bottom - y >= 1;
      one.box.toggleAttribute("data-shown", seen);
      // A page that is out of sight stays as wide and tall as it was, so that it does not lay itself out anew.
      if (room && room.width >= 1 && room.height >= 1) Object.assign(one.inner.style, { width: px(room.width), height: px(room.height) });
      if (!seen) return;
      Object.assign(one.box.style, { left: px(x), top: px(y), width: px(right - x), height: px(bottom - y) });
      Object.assign(one.inner.style, { left: px(room.x - x), top: px(room.y - y) });
    },
    "embed.close": ({ id }) => drop(id),
  };
  return { calls, close: () => { for (const id of [...open.keys()]) drop(id); } };
}

/**
 * Show a page of `ctx.app` in a sandboxed frame inside `container`: its main page, or the named page `page`.
 * Answers with a way to take it away again. A frame that went somewhere else is put up afresh, a few times.
 */
export function mountFrame(container, host, ctx, options) {
  let afresh = []; // when the page was last put up again
  let unmount;
  const up = () => {
    unmount = mountOnce(container, host, ctx, { ...options, onLeft: () => {
      afresh = afresh.filter((when) => Date.now() - when < 30_000);
      // A page that leaves again and again is not chased.
      if (afresh.length >= 3) return false;
      afresh.push(Date.now());
      unmount();
      up();
      return true;
    } });
  };
  up();
  return () => unmount();
}

function mountOnce(container, host, ctx, { page, title, onResize, onGone, onLeft, mayVanish = false }) {
  const iframe = document.createElement("iframe");
  // A link in a page opens in a tab of its own, which is an ordinary one: the page has no hold on it.
  iframe.setAttribute("sandbox", "allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox");
  iframe.setAttribute("referrerpolicy", "no-referrer");
  // `molten.copy` puts a text on the clipboard from a press in the page. Nothing lets a page read it.
  iframe.setAttribute("allow", "clipboard-write");
  iframe.title = title;

  // A page may have the shell show pages of other apps of its forge inside its own box. One that is shown that way
  // has none of its own.
  const embeds = ctx.embed ? embedsOf(iframe, container, host, ctx.embed) : null;
  const transport = host.serve({ ...ctx, page, extra: { ...ctx.extra, ...embeds?.calls, resize: ({ height }) => onResize?.(heightOf(height, mayVanish)) } });
  transport.onEvent((event) => iframe.contentWindow?.postMessage({ molten: 1, event }, "*"));

  const frame = { iframe, transport, pass: MoltenBridge.randomId(), entered: false };
  let gone = false;
  const unmount = () => {
    gone = true;
    embeds?.close();
    transport.close();
    frames.delete(frame);
    iframe.remove();
  };
  const say = (text) => {
    unmount();
    if (onGone) return onGone(text);
    const p = document.createElement("p");
    p.className = "frame-gone";
    p.textContent = text;
    container.append(p);
  };
  let loads = 0;
  // A second load means the page went somewhere else, or Back took the frame to where it started. Whatever is in
  // the frame now gets none of the app's records: the app's own page is put up again in a frame of its own.
  iframe.addEventListener("load", () => { if (++loads > 1 && !gone && !onLeft?.()) say("This page left Molten. Open it again to carry on."); });

  host.page(ctx.app, page).then((html) => {
    if (gone) return;
    iframe.srcdoc = dressed(html);
    frames.add(frame);
    container.append(iframe);
  }, () => { if (!gone) say("This page could not be opened."); });
  return unmount;
}
