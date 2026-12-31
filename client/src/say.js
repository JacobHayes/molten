// A line at the foot of the page for a few seconds, for what the client did there: a page does not hear of its
// downloads.
(() => {
  document.getElementById("quicksilver-app-says")?.remove();
  const line = Object.assign(document.createElement("div"), { id: "quicksilver-app-says", textContent: "{{words}}" });
  line.setAttribute("role", "status");
  line.style.cssText = "position:fixed;z-index:2147483647;left:50%;transform:translateX(-50%);bottom:calc(16px + env(safe-area-inset-bottom));padding:10px 16px;border-radius:8px;background:#14110e;color:#fff;font:14px system-ui;box-shadow:0 1px 6px #0006";
  document.body.append(line);
  setTimeout(() => line.remove(), 4000);
})();
