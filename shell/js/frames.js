// Frames: an app's page or widget, shown by the shell and kept apart from it.
//
// The shell reads the page from the gateway with the viewer's token for that app, so a private app's page is there
// for the people of its forge alone, and puts it in a frame that is sandboxed without `allow-same-origin`. Such a
// page has an origin of its own: it cannot read the shell's memory, storage or cookies, cannot reach the gateway
// with anyone's sign-in, and cannot move the window it sits in. All it can do is send messages up. The shell
// answers a message only from a window it made itself, for the app it made that window for, and only with the
// pass it gave that window's first page when it came in. A page that the frame went on to afterwards has the
// window but not the pass.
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
 * How tall a page that asked for `height` is made: at least a line of controls and at most 640. Where `mayVanish`,
 * a page that asks for 0 gets none, so that what fills a slot can take itself off the screen.
 */
export function heightOf(height, mayVanish = false) {
  const asked = Number(height) || 0;
  return mayVanish && asked <= 0 ? 0 : Math.max(60, Math.min(asked, 640));
}

/**
 * Show a page of `ctx.app` in a sandboxed frame inside `container`: its main page, or the named page `page`.
 * Answers with a way to take it away again.
 */
export function mountFrame(container, host, ctx, { page, title, onResize, mayVanish = false }) {
  const iframe = document.createElement("iframe");
  // A link in a page opens in a tab of its own, which is an ordinary one: the page has no hold on it.
  iframe.setAttribute("sandbox", "allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox");
  iframe.setAttribute("referrerpolicy", "no-referrer");
  iframe.title = title;

  const transport = host.serve({ ...ctx, page, extra: { ...ctx.extra, resize: ({ height }) => onResize?.(heightOf(height, mayVanish)) } });
  transport.onEvent((event) => iframe.contentWindow?.postMessage({ molten: 1, event }, "*"));

  const frame = { iframe, transport, pass: MoltenBridge.randomId(), entered: false };
  let gone = false;
  const unmount = () => {
    gone = true;
    transport.close();
    frames.delete(frame);
    iframe.remove();
  };
  const say = (text) => {
    unmount();
    const p = document.createElement("p");
    p.className = "frame-gone";
    p.textContent = text;
    container.append(p);
  };
  let loads = 0;
  // A second load means the page went somewhere else. Whatever is in the frame now is not the app's page, and gets
  // none of its records.
  iframe.addEventListener("load", () => { if (++loads > 1) say("This page left Molten. Open it again to carry on."); });

  host.page(ctx.app, page).then((html) => {
    if (gone) return;
    iframe.srcdoc = dressed(html);
    frames.add(frame);
    container.append(iframe);
  }, () => { if (!gone) say("This page could not be opened."); });
  return unmount;
}
