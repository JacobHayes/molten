// What the client adds to a server's page, in the page itself and in no frame inside it: a way to the list of forges,
// and a way for the shell to say which it has. The page can call nothing of the client's. These go to addresses that
// the client's navigation handler takes.
(() => {
  if (window !== window.top || location.protocol === "tauri:" || location.hostname === "tauri.localhost") return;
  // Something in front of the server that asks who this is has no forges to say, and may still be left.
  const isOwn = !"{{origin}}" || location.origin === "{{origin}}";
  let own = false;
  let button = null;
  let said = "";
  const files = new Map();
  const servers = () => { location.href = "qs://servers?{{key}}"; };
  // A server is shown from what is kept here of it before it has proved that it is who it was. Until then its page asks
  // nobody anything, if it knows to wait for this. The client says when, to every page it loads (`frame.rs`).
  let waits = false;
  const sure = "{{early}}" ? new Promise((done) => addEventListener("quicksilver-sure", done, { once: true })) : Promise.resolve();
  if (isOwn) Object.defineProperty(window, "quicksilverApp", { value: Object.freeze({
    version: "{{version}}",
    servers,
    get sure() { waits = true; return sure; },
    /** Whether passkeys of this server can be made and used in this window. Where not, the browser does that (`signIn`). */
    passkeys: "{{passkeys}}",
    /** Follow a link out of the app, or into another server that it has. */
    open: (url) => { location.href = `qs://out?{{key}}#${btoa(String.fromCharCode(...new TextEncoder().encode(url)))}`; },
    /** Have this device's own browser sign the app in here, where somebody is signed in already. */
    signIn: () => { location.href = "qs://sign-in?{{key}}"; },
    /** On a phone: read a sign-in code off another screen with the camera, which the client's own screen does. */
    ...("{{phone}}" && { scan: () => { location.href = "qs://scan?{{key}}"; } }),
    /** For the client: what a file is that is to be saved, a part of it in base64, or (with null) that it is done with. */
    file(id, from, most) {
      const file = files.get(id);
      if (from === null) return files.delete(id);
      if (!file || from === undefined) return file && { name: file.name, size: file.bytes.length };
      let text = "";
      const part = file.bytes.subarray(from, from + most);
      for (let at = 0; at < part.length; at += 0x8000) text += String.fromCharCode(...part.subarray(at, at + 0x8000));
      return btoa(text);
    },
    /** The shell says that it has a button for `servers` on the screen, so the one below is not needed. */
    placed() { own = true; button?.remove(); },
    /** The forges that this person is in here, as `[{ id, title }]`, and the id of the one that is open. */
    forges(list, at = null) {
      const now = JSON.stringify({ forges: Array.from(list, ({ id, title }) => ({ id: String(id), title: String(title) })), at, waits });
      if (now === said) return;
      said = now;
      location.href = `qs://forges?{{key}}#${btoa(String.fromCharCode(...new TextEncoder().encode(now)))}`;
    },
  }) });
  // A webview on Android downloads nothing that a page made, so the client fetches it from here.
  if ("{{android}}") addEventListener("click", (event) => {
    const link = event.composedPath().find((node) => node instanceof HTMLAnchorElement && node.hasAttribute("download") && node.protocol === "blob:");
    if (!link) return;
    event.preventDefault();
    const [id, name] = [String(files.size + Date.now()), link.download || "file"];
    fetch(link.href).then((answer) => answer.arrayBuffer()).then((bytes) => {
      files.set(id, { name, bytes: new Uint8Array(bytes) });
      location.href = `qs://save?{{key}}#${id}`;
    });
  }, true);
  // A computer has the menu. On a phone, a page that shows no way back (an older server, or something in front of it) gets one.
  if (!"{{phone}}") return;
  addEventListener("DOMContentLoaded", () => setTimeout(() => {
    if (own) return;
    button = Object.assign(document.createElement("button"), { type: "button", textContent: "Forges", onclick: servers });
    button.style.cssText = "all:unset;position:fixed;z-index:2147483647;left:calc(8px + env(safe-area-inset-left));bottom:calc(8px + env(safe-area-inset-bottom));padding:12px 16px;border-radius:22px;background:#14110e;color:#fff;font:600 14px system-ui;box-shadow:0 1px 6px #0006";
    document.body.append(button);
  }, 3000));
})();
