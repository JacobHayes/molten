// Frames: an app's page or widget, shown by the shell and kept apart from it.
//
// The shell reads the page from the gateway with the viewer's token for that app, so a private app's page is there
// for the people of its forge alone, and puts it in a frame that is sandboxed without `allow-same-origin`. Such a
// page has an origin of its own: it cannot read the shell's memory, storage or cookies, cannot reach the gateway
// with anyone's sign-in, and cannot move the window it sits in. It can load from the internet and send there, as any
// page can: no policy holds it back. To Quicksilver, all it can do is send messages up. The shell
// answers a message only from a window it made itself, for the app it made that window for, and only with the
// pass it gave that window's first page when it came in. A page that the frame went on to afterwards has the
// window but not the pass. A frame that loads a second time is therefore taken away and the app's page is put up
// afresh, in a new frame with a new pass: Back does that to a frame whose page made a step of its own in the
// browser's history. The page finds where the person was in `me.at` and `quicksilver.kept()`.
//
// What the forge looks like goes down to every frame the same way: the names and values of the theme, which the
// bridge puts on the page, and the bytes of its fonts, Quicksilver's or the theme's own, which a frame may not fetch
// from here itself.
import { BRIDGE, CHAT_BOX, CUT, early } from "./built.js";
import { heightInside } from "./sizes.js";
import { bundledFont } from "./theme.js";

const frames = new Set(); // { iframe, transport, pass, entered }
const leaving = new Map(); // the pass of a frame that was just taken away, to its transport
let look = null; // what `theme.js` calls a message: { contract, title, mode, vars, fonts, files }
let ownFont = null; // what reads one of its `files`

function dress(frame) {
  const to = frame.iframe.contentWindow;
  if (!look || !to) return;
  const { files, ...theme } = look;
  to.postMessage({ quicksilver: 1, theme }, "*");
  const give = (fonts) => { if (fonts.length > 0) frame.iframe.contentWindow?.postMessage({ quicksilver: 1, fonts }, "*"); };
  const sent = (frame.fonts ??= new Set());
  for (const family of look.fonts.filter((f) => !sent.has(f))) {
    sent.add(family);
    bundledFont(family).then(give);
  }
  for (const font of ownFont ? files : []) {
    const name = `${font.family} ${font.weight}`;
    if (sent.has(name)) continue;
    sent.add(name);
    ownFont(font).then((read) => give([read]), () => sent.delete(name));
  }
}

// How much of the screen is seen, which a page in a frame cannot tell: its own height is that of its frame, and a
// phone's keyboard lies over it unannounced. A page has it as `--visible-height`.
const seen = globalThis.visualViewport;
const visibleHeight = () => Math.round(seen ? seen.height * seen.scale : globalThis.innerHeight ?? 0);
const measure = (frame) => {
  frame.sized = frame.size?.();
  frame.iframe.contentWindow?.postMessage({ quicksilver: 1, visible: visibleHeight(), size: frame.sized }, "*");
};
/** Tell each widget that has another size than it was told. */
export function tellSizes() {
  for (const frame of frames) if (frame.entered && frame.size && frame.size() !== frame.sized) measure(frame);
}
seen?.addEventListener("resize", () => { for (const frame of frames) if (frame.entered) measure(frame); });

/**
 * Say what every frame looks like from now on, those that are open included. `reads` is asked for each font file that
 * the theme brings, and answers with `{ family, weight, data }`.
 */
export function setLook(said, reads = null) {
  look = said;
  ownFont = reads;
  for (const frame of frames) if (frame.entered) dress(frame);
}

// A sandboxed frame shares no cache with the shell or with another frame, so each would fetch `page.css` and
// `bridge.js` again, and `chat-box.js` where it has that. The shell has them already, and puts them into the page in
// place of the tags for them. The first part of the shell's own styles is `page.css`, which comes out of the browser's cache here.
const pageCss = Promise.resolve(early.styled).then(async () => {
  const answer = await fetch(document.querySelector("link[data-shell]").href);
  const [page, rest] = (await answer.text()).split(CUT);
  return answer.ok && rest !== undefined ? page : null;
}).catch(() => null);
const CSS_TAG = /<link rel="stylesheet" href="\/apps\/quicksilver\/ui\/page\.css"\s*\/?>/;
const BRIDGE_TAG = /<script src="\/apps\/quicksilver\/ui\/bridge\.js"><\/script>/;
const CHAT_BOX_TAG = /<script src="\/apps\/quicksilver\/ui\/chat-box\.js"><\/script>/;

/** A page that says itself what may run in it, or that names them in another way, is left as it is. */
function whole(html, css) {
  const tag = BRIDGE_TAG.exec(html);
  if (/http-equiv=["']?content-security-policy/i.test(tag ? html.slice(0, tag.index) : html)) return html;
  const with_ = html.replace(BRIDGE_TAG, () => `<script>${BRIDGE}</script>`).replace(CHAT_BOX_TAG, () => `<script>${CHAT_BOX}</script>`);
  return css === null ? with_ : with_.replace(CSS_TAG, () => `<style>${css}</style>`);
}

/**
 * A page with the theme in it from its first paint, so that it does not start in the default and change. The
 * values were read by `theme.js`, so nothing but names and plain values is written here. A widget also has its size, as
 * `data-size` on its root.
 */
function dressed(html, size) {
  if (size) html = html.replace(/<html\b/i, (tag) => `${tag} data-size="${size}"`);
  if (!look) return html;
  const scheme = look.mode === "system" ? "light dark" : look.mode;
  const css = `:root:root{${Object.entries(look.vars).map(([name, value]) => `${name}:${value}`).join(";")};color-scheme:${scheme};--visible-height:${visibleHeight()}px}`;
  const at = /<head[^>]*>/i.exec(html);
  return at ? `${html.slice(0, at.index + at[0].length)}<style data-quicksilver-theme>${css}</style>${html.slice(at.index + at[0].length)}` : html;
}

addEventListener("message", async (event) => {
  // A frame has its window only while it is in the page, so the window is looked up when a message comes.
  let frame = null;
  for (const one of frames) if (one.iframe.contentWindow === event.source) frame = one;
  const m = event.data;
  if (!m || m.quicksilver !== 1) return;
  // What a page sends as it is taken away (`pagehide`: a text not saved yet, an answer held for a moment) comes when
  // its window is gone. A move is still made, and there is nobody left to answer.
  if (!frame) return m.op === "move" && leaving.get(m.pass)?.call(m.op, m.args).catch(() => {});
  if (m.enter === true) {
    // A sandboxed frame's origin is opaque, so `*` is the only target there is. The window is the one made here.
    if (!frame.entered) event.source.postMessage({ quicksilver: 1, pass: frame.pass, tabs: !window.quicksilverApp }, "*");
    frame.entered = true;
    dress(frame);
    measure(frame);
    return;
  }
  if (m.pass !== frame.pass || typeof m.op !== "string") return;
  const reply = (rest) => event.source.postMessage({ quicksilver: 1, id: m.id, ...rest }, "*");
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

// ---- Files and folders dropped over a page
//
// A frame takes the drag events over it, and a page in a sandboxed frame cannot read a folder that is dropped on
// it. So while files are dragged over the window, the shell lays a sheet of nothing over the frame of each page
// that asked for drops (`quicksilver.onDrop`), takes the drop there itself, reads the folders through, and hands the
// page the files with the folders each was in. A drag that comes in over a frame is the frame's to hear, so its
// bridge says so (`drop.near`). The sheets go when the drag leaves the window or ends.

/** The most files that one drop hands a page. */
const DROP_MOST = 500;
const drops = new Set(); // { iframe, container, say, sheet }: the frames whose pages take drops
let over = 0; // how many things of the shell's own page the drag is inside of

const withFiles = (event) => [...(event.dataTransfer?.types ?? [])].includes("Files");

function uncover() {
  over = 0;
  for (const one of drops) {
    if (!one.sheet) continue;
    one.sheet.remove();
    one.sheet = null;
    one.say({ over: false });
  }
}

/**
 * What was dropped, read through: `{ items: [{ file, path }], folders: [path], cut }`. The entries are taken
 * before anything is waited for, since the drop's data is gone after that.
 */
function dropped(transfer) {
  const tops = [...(transfer?.items ?? [])].filter((item) => item.kind === "file").map((item) => item.webkitGetAsEntry?.() ?? item.getAsFile());
  const items = [];
  const folders = [];
  let cut = false;
  const named = (name) => String(name).slice(0, 255);
  const walk = async (entry, path) => {
    if (cut || !entry) return;
    if (entry instanceof File || entry.isFile) {
      if (items.length >= DROP_MOST) return void (cut = true);
      const file = entry instanceof File ? entry : await new Promise((found, failed) => entry.file(found, failed)).catch(() => null);
      if (file) items.push({ file, path });
      return;
    }
    if (!entry.isDirectory || path.length >= 32) return;
    const inner = [...path, named(entry.name)];
    if (folders.length < DROP_MOST) folders.push(inner);
    // A folder is read a part at a time, until a part comes back empty.
    const reader = entry.createReader();
    for (;;) {
      const part = await new Promise((found, failed) => reader.readEntries(found, failed)).catch(() => []);
      if (part.length === 0 || cut) break;
      for (const one of part.sort((a, b) => a.name.localeCompare(b.name))) await walk(one, inner);
    }
  };
  return tops.reduce((before, top) => before.then(() => walk(top, [])), Promise.resolve()).then(() => ({ items, folders, cut }));
}

/** Lay a sheet over every frame that takes drops and is on the screen. */
function cover() {
  for (const one of drops) {
    const { iframe, container } = one;
    if (one.sheet || !iframe.isConnected || iframe.closest("[inert]") || iframe.getClientRects().length === 0) continue;
    const sheet = document.createElement("div");
    sheet.dataset.dropSheet = "";
    if (getComputedStyle(container).position === "static") container.style.position = "relative";
    const px = (n) => `${n}px`;
    Object.assign(sheet.style, { position: "absolute", zIndex: "40", left: px(iframe.offsetLeft), top: px(iframe.offsetTop), width: px(iframe.offsetWidth), height: px(iframe.offsetHeight) });
    sheet.addEventListener("dragenter", (event) => { event.preventDefault(); one.say({ over: true }); });
    sheet.addEventListener("dragover", (event) => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; });
    sheet.addEventListener("dragleave", () => one.say({ over: false }));
    sheet.addEventListener("drop", (event) => {
      event.preventDefault();
      const reading = dropped(event.dataTransfer);
      uncover();
      reading.then((said) => { if (drops.has(one) && said.items.length + said.folders.length > 0) one.say(said); });
    });
    container.append(sheet);
    one.sheet = sheet;
  }
}

if (typeof addEventListener === "function") {
  addEventListener("dragenter", (event) => {
    if (drops.size === 0 || !withFiles(event)) return;
    over++;
    cover();
  }, true);
  // Leaving the last thing the drag was inside of is leaving the window, or going into a frame that has no sheet.
  addEventListener("dragleave", (event) => { if (withFiles(event) && --over <= 0) setTimeout(() => { if (over <= 0) uncover(); }, 80); }, true);
  // A file that is dropped beside a page's frame is not opened in place of Quicksilver.
  addEventListener("dragover", (event) => { if (drops.size > 0 && withFiles(event) && !event.defaultPrevented && !event.target.closest?.("[data-drop-sheet]")) { event.preventDefault(); event.dataTransfer.dropEffect = "none"; } });
  addEventListener("drop", (event) => { if (drops.size > 0 && withFiles(event)) { if (!event.target.closest?.("[data-drop-sheet]")) event.preventDefault(); setTimeout(uncover); } });
  // No mouse moves while something is dragged, so one that does says the drag is over, however it ended.
  for (const sign of ["mousemove", "pointerdown", "keydown"]) addEventListener(sign, () => { if (over > 0 || [...drops].some((one) => one.sheet)) uncover(); }, true);
}

// ---- A page of one app shown inside a page of another
//
// A page must not pass another app's calls on, or it could act in that app. So the page leaves room and asks the
// shell (`quicksilver.embed`), and the shell shows the other app's page itself: in a frame of its own, with that app's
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
 * What the page in `iframe` may have shown inside it. `find({ app, page, main })` is the shell's word on what that
 * names: `{ ctx, page, kind, title, size }`, or it throws. Answers with the calls of the bridge and a way to end it all.
 */
function embedsOf(iframe, container, host, find) {
  const open = new Map(); // id -> { box, inner, unmount }
  let layer = null;
  let sized = null;
  const tell = (id, more) => iframe.contentWindow?.postMessage({ quicksilver: 1, event: { sub: id, ...more } }, "*");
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
    "embed.open": ({ id, app, page, main }) => {
      if (typeof id !== "string" || !EMBED_ID.test(id) || open.has(id)) throw { status: 400, code: "bad_name", why: "an embed needs an id of its own" };
      if (open.size >= EMBEDS) throw { status: 429, code: "too_many_embeds", why: `a page shows ${EMBEDS} pages of other apps at most` };
      const found = find({ app, page: page ?? undefined, main: main === true });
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
        size: found.size ? () => found.size : null,
        onResize: found.size ? null : (height) => tell(id, { height }),
        onGone: (why) => { drop(id); tell(id, { gone: why }); },
      });
      open.set(id, { box, inner, unmount });
      return { page: found.page ?? null, kind: found.kind, ...(found.size && { height: heightInside(found.size) }) };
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
 * `size` answers the size that a widget has now. Answers with a way to take it away again. A frame that went somewhere else is put up afresh, a few times.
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

function mountOnce(container, host, ctx, { page, title, size = null, onResize, onGone, onLeft, mayVanish = false }) {
  const iframe = document.createElement("iframe");
  // A link in a page opens in a tab of its own, which is an ordinary one: the page has no hold on it.
  iframe.setAttribute("sandbox", "allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox");
  iframe.setAttribute("referrerpolicy", "no-referrer");
  // `quicksilver.copy` puts a text on the clipboard from a press in the page. Nothing lets a page read it.
  iframe.setAttribute("allow", "clipboard-write");
  iframe.title = title;

  // A page may have the shell show pages of other apps of its forge inside its own box. One that is shown that way
  // has none of its own.
  const embeds = ctx.embed ? embedsOf(iframe, container, host, ctx.embed) : null;
  // A page that asks for drops (`quicksilver.onDrop`) is told of them for as long as it listens.
  const drop = (say) => {
    const one = { iframe, container, say, sheet: null };
    drops.add(one);
    return () => {
      drops.delete(one);
      one.sheet?.remove();
    };
  };
  const near = () => { if ([...drops].some((one) => one.iframe === iframe)) cover(); };
  // What is beside a page moves with its height, and not from under a press.
  let asked;
  const sized = () => onResize?.(heightOf(asked, mayVanish));
  const transport = host.serve({ ...ctx, page, follow: { ...ctx.follow, drop }, extra: { ...ctx.extra, ...embeds?.calls, "drop.near": near, "drop.done": () => uncover(), "go-to": () => { dispatchEvent(new CustomEvent("quicksilver-go-to")); }, switch: () => { dispatchEvent(new CustomEvent("quicksilver-switch")); }, resize: ({ height }) => { asked = height; QuicksilverBridge.calmly(sized); } } });
  transport.onEvent((event) => iframe.contentWindow?.postMessage({ quicksilver: 1, event }, "*"));

  const frame = { iframe, transport, size, pass: QuicksilverBridge.randomId(), entered: false };
  let gone = false;
  const unmount = () => {
    gone = true;
    embeds?.close();
    transport.close();
    frames.delete(frame);
    leaving.set(frame.pass, transport);
    setTimeout(() => leaving.delete(frame.pass), 2000);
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
  iframe.addEventListener("load", () => { if (++loads > 1 && !gone && !onLeft?.()) say("This page left Quicksilver. Open it again to carry on."); });

  Promise.all([host.page(ctx.forge().id, ctx.app, page), pageCss]).then(([html, css]) => {
    if (gone) return;
    iframe.srcdoc = dressed(whole(html, css), size?.());
    frames.add(frame);
    container.append(iframe);
  }, () => { if (!gone) say("This page could not be opened."); });
  return unmount;
}
