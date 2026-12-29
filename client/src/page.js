// What the client adds to a server's page, in the page itself and in no frame inside it: a way back to the servers.
// The page can call nothing of the client's. `servers` goes to an address that the client's navigation handler takes.
(() => {
  if (window !== window.top || location.protocol === "tauri:" || location.hostname === "tauri.localhost") return;
  let own = false;
  let button = null;
  const servers = () => { location.href = "molten://servers?{{key}}"; };
  Object.defineProperty(window, "moltenApp", { value: Object.freeze({
    version: "{{version}}",
    servers,
    /** The shell says that it has a button for `servers` on the screen, so the one below is not needed. */
    placed() { own = true; button?.remove(); },
  }) });
  // A computer has the menu. On a phone, a page that shows no way back (an older server, or something in front of it) gets one.
  if (!"{{phone}}") return;
  addEventListener("DOMContentLoaded", () => setTimeout(() => {
    if (own) return;
    button = Object.assign(document.createElement("button"), { type: "button", textContent: "Servers", onclick: servers });
    button.style.cssText = "all:unset;position:fixed;z-index:2147483647;left:calc(8px + env(safe-area-inset-left));bottom:calc(8px + env(safe-area-inset-bottom));padding:12px 16px;border-radius:22px;background:#14110e;color:#fff;font:600 14px system-ui;box-shadow:0 1px 6px #0006";
    document.body.append(button);
  }, 3000));
})();
