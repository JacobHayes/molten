// The list that somebody picks files of the forge from, for a page that asked for some (`quicksilver.files.pick`).
//
// The shell draws it over the screen, and no page does: what an app may read of the Files app is decided by which
// files are pressed here, and the page gets those and hears nothing of the others.

/** The record that a file is, in the app that a forge uses for files (`providerOf(fields, "files")`). */
export const FILE = "File";
/** The most rows that are drawn at once. The words that are typed narrow it down from there. */
const SHOWN = 200;

const sized = (n) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const byName = (a, b) => a.fields.name.localeCompare(b.fields.name, undefined, { numeric: true, sensitivity: "base" });

/**
 * Ask for up to `most` files of a forge. `ui.h` makes an element, `follow(record, fn)` follows a type of record of the
 * Files app and answers with a way to stop, and `asks` is the title of the app that wants them. Resolves with the
 * records that were picked, or with none if the person closed it.
 */
export function pickFiles({ h, follow, asks, most }) {
  return new Promise((resolve) => {
    const before = document.activeElement;
    const kept = { File: null, Folder: null }; // record -> Map<id, row>, once they are read
    const picked = new Map();
    let at = "";
    const search = h("input", { type: "search", placeholder: "Find a file", "aria-label": "Find a file", autocomplete: "off", spellcheck: "false", enterkeyhint: "search", oninput: () => draw() });
    const crumbs = h("nav", { class: "crumbs", "aria-label": "Folder" });
    const list = h("ul", { "aria-label": "Files and folders" });
    const add = h("button", { type: "button", class: "primary", onclick: () => end([...picked.values()]) }, "Add");
    const hint = h("p", { class: "hint grow", role: "status" });

    const folder = (id) => kept.Folder.get(id);
    /** Where something is: in the top, if its folder is gone. */
    const placed = (id) => (id && folder(id) ? id : "");
    const trail = (id) => {
      const out = [];
      for (let one = folder(id); one && !out.includes(one); one = folder(one.fields.parent)) out.unshift(one);
      return out;
    };
    const go = (id) => { at = id; search.value = ""; draw(); list.scrollTop = 0; (list.querySelector("button, input") ?? search).focus(); };

    function fileRow(file) {
      const { name, size, bytes, folder: inside, small } = file.fields;
      const box = h("input", { type: "checkbox", checked: picked.has(file.id), disabled: !picked.has(file.id) && picked.size >= most, onchange: () => {
        if (box.checked) picked.set(file.id, file); else picked.delete(file.id);
        const { scrollTop } = list;
        draw();
        list.scrollTop = scrollTop;
        list.querySelector(`[data-pick="${CSS.escape(file.id)}"] input`)?.focus();
      } });
      const about = [search.value.trim() && ["Files", ...trail(placed(inside)).map((one) => one.fields.name)].join(" / "), sized(Number(bytes?.size ?? size) || 0)].filter(Boolean).join(" · ");
      return h("li", { "data-pick": file.id }, h("label", null, box,
        /^data:image\//.test(small ?? "") ? h("img", { src: small, alt: "" }) : null,
        h("span", { class: "grow" }, h("span", { class: "title" }, name), h("span", { class: "words" }, about))));
    }

    function draw() {
      add.disabled = picked.size === 0;
      add.textContent = picked.size > 1 ? `Add ${picked.size} files` : "Add";
      hint.textContent = picked.size >= most ? `${most === 1 ? "One file fits" : `${most} files fit`} here.` : "";
      if (!kept.File || !kept.Folder) return void list.replaceChildren(h("li", { class: "none" }, "Looking…"));
      if (at && !folder(at)) at = "";
      const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      crumbs.hidden = words.length > 0 || at === "";
      crumbs.replaceChildren(h("button", { type: "button", class: "plain", onclick: () => go("") }, "Files"),
        ...trail(at).flatMap((one) => [h("span", { "aria-hidden": "true" }, "/"), one.id === at ? h("span", { "aria-current": "true" }, one.fields.name) : h("button", { type: "button", class: "plain", onclick: () => go(one.id) }, one.fields.name)]));
      const folders = words.length > 0 ? [] : [...kept.Folder.values()].filter((one) => placed(one.fields.parent) === at).sort(byName);
      const files = [...kept.File.values()].filter((one) => (words.length > 0 ? words.every((word) => one.fields.name.toLowerCase().includes(word)) : placed(one.fields.folder) === at)).sort(byName);
      const all = [
        ...folders.map((one) => h("li", { "data-folder": one.id }, h("button", { type: "button", class: "plain", onclick: () => go(one.id) }, h("span", { class: "grow title" }, one.fields.name), h("span", { "aria-hidden": "true" }, "›")))),
        ...files.slice(0, SHOWN).map(fileRow),
      ];
      if (files.length > SHOWN) all.push(h("li", { class: "none" }, `${files.length - SHOWN} more. Type a part of the name.`));
      if (all.length === 0) all.push(h("li", { class: "none" }, words.length > 0 ? "No file has that in its name." : at ? "This folder is empty." : "Files has no file yet."));
      list.replaceChildren(...all);
    }

    const stops = ["File", "Folder"].map((record) => follow(record, (now, gone = []) => {
      const rows = kept[record] ??= new Map();
      for (const one of now) if (one.fields?.status === "Kept") rows.set(one.id, one); else rows.delete(one.id);
      for (const id of gone) rows.delete(id);
      for (const id of picked.keys()) if (record === "File" && !rows.has(id)) picked.delete(id);
      draw();
    }));
    const el = h("div", { class: "launcher-away", "data-pick-files": true,
      onpointerdown: (event) => { if (event.target === el) end([]); },
      onkeydown: (event) => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); end([]); }
        if (event.key === "Enter" && event.target === search) { event.preventDefault(); list.querySelector("input:not([disabled]), button")?.focus(); }
        // Tab stays in the box for as long as it is open.
        if (event.key !== "Tab") return;
        const reached = [...el.querySelectorAll("button:not([disabled]), input:not([disabled])")].filter((one) => one.offsetParent);
        const [from, to] = event.shiftKey ? [reached[0], reached.at(-1)] : [reached.at(-1), reached[0]];
        if (document.activeElement === from) { event.preventDefault(); to.focus(); }
      } },
      h("div", { class: "launcher files", tabindex: "-1", role: "dialog", "aria-modal": "true", "aria-label": `Pick files for ${asks}` }, search, crumbs, list,
        h("footer", null, hint, h("button", { type: "button", class: "plain", onclick: () => end([]) }, "Cancel"), add)));
    const left = () => end([]);
    addEventListener("hashchange", left);
    function end(files) {
      removeEventListener("hashchange", left);
      for (const stop of stops) stop();
      el.remove();
      if (before?.isConnected) before.focus();
      resolve(files);
    }
    document.body.append(el);
    draw();
    // On a phone the keyboard would cover half of the list that somebody came to look through.
    (matchMedia("(pointer: coarse)").matches ? el.firstChild : search).focus();
  });
}
