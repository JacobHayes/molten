// What the client adds to a server's page, in the page itself and in no frame inside it: a way to the list of forges,
// and a way for the shell to say which it has. The page can call nothing of the client's. These go to addresses that the
// client's navigation handler takes.
(() => {
  if (window !== window.top || location.protocol === "tauri:" || location.hostname === "tauri.localhost") return;
  // Something in front of the server that asks who this is has no forges to say, and may still be left.
  const isOwn = !"{{origin}}" || location.origin === "{{origin}}";
  let own = false;
  let button = null;
  let said = "";
  const servers = () => { location.href = "molten://servers?{{key}}"; };
  if (isOwn) Object.defineProperty(window, "moltenApp", { value: Object.freeze({
    version: "{{version}}",
    servers,
    /** The shell says that it has a button for `servers` on the screen, so the one below is not needed. */
    placed() { own = true; button?.remove(); },
    /** The forges that this person is in here, as `[{ id, title }]`, and the id of the one that is open. */
    forges(list, at = null) {
      const now = JSON.stringify({ forges: Array.from(list, ({ id, title }) => ({ id: String(id), title: String(title) })), at });
      if (now === said) return;
      said = now;
      location.href = `molten://forges?{{key}}#${btoa(String.fromCharCode(...new TextEncoder().encode(now)))}`;
    },
  }) });
  // A computer has the menu. On a phone, a page that shows no way back (an older server, or something in front of it) gets one.
  if (!"{{phone}}") return;
  addEventListener("DOMContentLoaded", () => setTimeout(() => {
    if (own) return;
    button = Object.assign(document.createElement("button"), { type: "button", textContent: "Forges", onclick: servers });
    button.style.cssText = "all:unset;position:fixed;z-index:2147483647;left:calc(8px + env(safe-area-inset-left));bottom:calc(8px + env(safe-area-inset-bottom));padding:12px 16px;border-radius:22px;background:#14110e;color:#fff;font:600 14px system-ui;box-shadow:0 1px 6px #0006";
    document.body.append(button);
  }, 3000));
})();
