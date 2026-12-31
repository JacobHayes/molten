// The box that a message to an agent is written in, for any page that has one:
//
//   <script src="/apps/quicksilver/ui/chat-box.js"></script>
//   chatBox(document.querySelector("form textarea"));
//
// The textarea stays what it is: its `value`, its events and its place in the form are as before, and what is sent is
// the Markdown that was typed. Around it comes a box that
//
//   - is one line, grows with the text and, at a height it does not go over, scrolls. That is `--chat-box-lines` lines
//     (8, and 6 for a finger), and never more than 40% of what is seen of the screen (`--visible-height`);
//   - draws Markdown as it is written, with its marks still there and faint: code, bold, italics, what is struck out,
//     links, headings, lists, quotes and closed fences;
//   - sends its form on Ctrl or Command with Enter. Enter alone is a new line.
//
// `chatBox(textarea)` answers with the box, a `<div class="chat-box">`: it is where the textarea was, and is to be put
// into the page where that was in none yet. It fills the row or the grid it is in. A textarea that is in one already
// is left alone.
//
// How it draws: the textarea's own letters are see-through, and the same text lies over them with its looks. So the
// caret, selecting, undoing, pasting, dictating and a phone's keyboard are the browser's own, which they are not in an
// element whose content is changed under it. The price is that no look may change how wide a letter is: bold is a
// thicker stroke, code keeps the letters of the text, and a heading its size. Whether the two wrap alike is looked at
// each time, and where they do not, the textarea shows its own plain text.
(() => {
  "use strict";
  const LOOKS = `
    :host { display: grid; flex: 1 1 auto; min-width: 0; position: relative; --lines: var(--chat-box-lines, 8); --size: var(--type-text-size);
      --above: max(4px, (var(--control-h) - 1lh) / 2 - var(--border-width)); --least: var(--control-h); }
    @media (pointer: coarse) { :host { --lines: var(--chat-box-lines, 6); --size: max(16px, var(--type-text-size)); --least: var(--touch-target); --above: max(4px, (var(--touch-target) - 1lh) / 2 - var(--border-width)); } }
    ::slotted(textarea), .sizer, .drawn {
      box-sizing: border-box !important; width: 100% !important; margin: 0 !important; padding: var(--above) var(--space-2) !important; border-width: var(--border-width) !important;
      font: 400 var(--size) / 1.4 var(--font-body) !important; letter-spacing: var(--type-letter-spacing) !important; text-transform: none !important; text-align: start !important;
      font-kerning: none !important; font-variant-ligatures: none !important; white-space: pre-wrap !important; overflow-wrap: break-word !important; word-break: normal !important;
    }
    ::slotted(textarea) {
      resize: none !important; overflow-x: hidden !important; overscroll-behavior: contain; min-height: var(--least) !important;
      max-height: max(var(--least), min(var(--lines) * 1lh + 2 * var(--above) + 2 * var(--border-width), var(--visible-height, 100dvh) * 0.4)) !important;
    }
    :host([data-drawn]) ::slotted(textarea) { -webkit-text-fill-color: transparent !important; caret-color: var(--color-text); }
    .sizer, .drawn { position: absolute; top: 0; left: 0; border-style: solid; border-color: transparent; background: none; pointer-events: none; }
    .sizer { height: 0; min-height: 0; overflow: hidden; visibility: hidden; }
    .drawn { bottom: 0; overflow: hidden; color: var(--color-text); }
    :host(:not([data-drawn])) .drawn { visibility: hidden; }
    .probe { position: absolute; visibility: hidden; white-space: pre; }
    .line { position: relative; }
    .b, .h { -webkit-text-stroke: 0.045em; }
    .i, .probe.slanted { font-style: italic; }
    :host([data-upright]) .i { font-style: normal; text-decoration: underline; text-decoration-style: dotted; text-underline-offset: 3px; }
    .s { text-decoration: line-through; }
    .a { color: var(--color-brand); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 3px; }
    .code { background: color-mix(in srgb, var(--color-text) 11%, transparent); border-radius: 3px; box-decoration-break: clone; -webkit-box-decoration-break: clone; }
    .h { color: var(--color-brand); }
    .bullet { color: var(--color-brand); -webkit-text-stroke: 0.045em; }
    .mark { color: color-mix(in srgb, var(--color-muted) 72%, transparent); -webkit-text-stroke: 0; text-decoration: none; }
    .quote::before, .fence::before { content: ""; position: absolute; top: 0; bottom: 0; left: calc(-1 * var(--space-2) + 3px); }
    .quote::before { width: 2px; background: var(--color-edge); }
    .fence::before { right: calc(-1 * var(--space-2) + 3px); background: color-mix(in srgb, var(--color-text) 7%, transparent); }
    .composed { text-decoration: underline; text-underline-offset: 3px; }
    @media (forced-colors: active) { .drawn { display: none; } :host([data-drawn]) ::slotted(textarea) { -webkit-text-fill-color: currentColor !important; } }`;

  // ---- What the marks are. They are the ones that the Agent app draws in an answer.
  const FENCE = /^ {0,3}(`{3,}|~{3,})[^`]*$/;
  const HEADING = /^( {0,3}#{1,6}\s+)(.*)$/;
  const QUOTE = /^( {0,3}(?:>\s?)+)(.*)$/;
  const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(.*)$/;
  // Each with the parts of what it matched: `[text, look]`, and `true` after them where marks inside count as well.
  const INLINE = [
    [/^\\[!-/:-@[-`{-~]/, (m) => [["\\", "mark"], [m[0][1]]]],
    [/^(`+)(?!`)([\s\S]*?[^`])\1(?!`)/, (m) => [[m[1], "code mark"], [m[2], "code"], [m[1], "code mark"]]],
    [/^\[((?:[^[\]\\]|\\.)+)\](\([^\s()]+(?:\([^\s()]*\)[^\s()]*)*\))/, (m) => [["[", "mark"], [m[1], "a", true], [`]${m[2]}`, "mark"]]],
    [/^https?:\/\/[^\s<>]*[^\s<>.,;:!?'")\]}*_~]/, (m) => [[m[0], "a"]]],
    [/^\*\*(?=\S)([\s\S]*?\S)\*\*/, (m) => [["**", "mark"], [m[1], "b", true], ["**", "mark"]]],
    [/^__(?=\S)([\s\S]*?\S)__(?![A-Za-z0-9])/, (m) => [["__", "mark"], [m[1], "b", true], ["__", "mark"]], true],
    [/^\*(?=[^\s*])([\s\S]*?[^\s*])\*(?!\*)/, (m) => [["*", "mark"], [m[1], "i", true], ["*", "mark"]]],
    [/^_(?=[^\s_])([\s\S]*?[^\s_])_(?![A-Za-z0-9_])/, (m) => [["_", "mark"], [m[1], "i", true], ["_", "mark"]], true],
    [/^~~(?=\S)([\s\S]*?\S)~~/, (m) => [["~~", "mark"], [m[1], "s", true], ["~~", "mark"]]],
  ];

  /** A run of text as parts, `{ text, look }`, which are the text again when they are put together. */
  function inline(text, look = "", out = []) {
    let plain = "";
    const flush = () => { if (plain) out.push({ text: plain, look }); plain = ""; };
    for (let at = 0; at < text.length;) {
      let found = null;
      if (/[\\`[h*_~]/.test(text[at])) {
        const rest = text.slice(at);
        for (const [pattern, parts, startsWord] of INLINE) {
          const m = startsWord && /[A-Za-z0-9]/.test(text[at - 1] ?? "") ? null : pattern.exec(rest);
          if (m) { found = { size: m[0].length, parts: parts(m) }; break; }
        }
      }
      if (!found) { plain += text[at++]; continue; }
      flush();
      for (const [part, own = "", more] of found.parts) {
        const both = `${look} ${own}`.trim();
        if (more) inline(part, both, out);
        else out.push({ text: part, look: both });
      }
      at += found.size;
    }
    flush();
    return out;
  }

  /** What was written, as the lines of it: `{ kind, parts }`. */
  function linesOf(text) {
    const from = text.split("\n");
    const out = [];
    const line = (kind, parts) => out.push({ kind, parts: parts.filter((part) => part.text) });
    let i = 0;
    while (i < from.length) {
      let m;
      if ((m = FENCE.exec(from[i]))) {
        const end = from.findIndex((other, n) => n > i && new RegExp(`^ {0,3}${m[1][0]}{${m[1].length},}\\s*$`).test(other));
        // One that is not closed yet has all that follows in it, which is not Markdown.
        const last = end < 0 ? from.length - 1 : end;
        for (let n = i; n <= last; n++) line(end < 0 ? "" : "fence", [{ text: from[n], look: end >= 0 && (n === i || n === end) ? "mark" : "" }]);
        i = last + 1;
      } else if ((m = HEADING.exec(from[i]))) {
        line("", [{ text: m[1], look: "mark" }, ...inline(m[2], "h")]);
        i++;
      } else if ((m = QUOTE.exec(from[i]))) {
        line("quote", [{ text: m[1], look: "mark" }, ...inline(m[2])]);
        i++;
      } else if ((m = ITEM.exec(from[i]))) {
        line("", [{ text: m[1], look: "" }, { text: m[2], look: "bullet" }, { text: m[3], look: "" }, ...inline(m[4])]);
        i++;
      } else {
        // A paragraph: what is bold in it may go on over the end of a line.
        const start = i;
        do i++; while (i < from.length && from[start].trim() && from[i].trim() && ![FENCE, HEADING, QUOTE, ITEM].some((one) => one.test(from[i])));
        let parts = [];
        for (const part of inline(from.slice(start, i).join("\n"))) {
          part.text.split("\n").forEach((words, n) => {
            if (n > 0) { line("", parts); parts = []; }
            parts.push({ text: words, look: part.look });
          });
        }
        line("", parts);
      }
    }
    return out;
  }

  const make = (tag, props, ...kids) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...kids);
    return node;
  };
  const VALUE = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
  const boxes = new WeakMap(); // textarea -> { box, draw }
  let inset = null; // what a browser leaves empty inside a textarea, left and right: Safari on a phone does

  function chatBox(textarea) {
    if (boxes.has(textarea)) return boxes.get(textarea).box;
    const box = make("div", { className: "chat-box" });
    const shadow = box.attachShadow({ mode: "closed" });
    const sizer = make("textarea", { className: "sizer", rows: 1, tabIndex: -1, disabled: true });
    const lines = make("div");
    // The same words upright and slanted. Where a family has italics of its own they are not as wide.
    const probes = ["probe", "probe slanted"].map((className) => make("span", { className }, "The quick brown fox jumps"));
    const drawn = make("div", { className: "drawn" }, lines, ...probes);
    for (const one of [sizer, drawn]) one.setAttribute("aria-hidden", "true");
    shadow.append(make("style", { textContent: LOOKS }), make("slot"), sizer, drawn);

    let composed = null; // what a keyboard is still putting together: where it begins, and how long it is

    const follow = () => { lines.style.transform = `translateY(${-textarea.scrollTop}px)`; };

    function findInset() {
      const { width } = probes[0].getBoundingClientRect();
      const around = drawn.offsetWidth - lines.offsetWidth;
      sizer.value = probes[0].textContent.replaceAll(" ", "\u00a0");
      sizer.style.setProperty("width", "10000px", "important");
      const one = sizer.scrollHeight;
      for (inset = 0; inset < 8; inset++) {
        sizer.style.setProperty("width", `${Math.ceil(width) + around + 2 * inset + 1}px`, "important");
        if (sizer.scrollHeight <= one) break;
      }
      sizer.style.removeProperty("width");
    }

    /** Make the box as tall as what is in it, and see whether what is drawn lies on what was typed. */
    function fit() {
      if (!textarea.clientWidth) return;
      if (inset === null) findInset();
      lines.style.margin = `0 ${inset}px`;
      drawn.style.right = "0";
      const value = VALUE.get.call(textarea);
      sizer.value = value;
      const { offsetHeight, clientHeight } = sizer;
      const around = offsetHeight - clientHeight;
      let tall = sizer.scrollHeight;
      textarea.style.height = `${tall + around}px`;
      const full = tall > textarea.clientHeight + 1;
      textarea.style.overflowY = full ? "auto" : "hidden";
      if (full) {
        const bar = textarea.offsetWidth - textarea.clientWidth - around;
        drawn.style.setProperty("width", `calc(100% - ${bar > 2 ? bar : 0}px)`, "important");
        tall = textarea.scrollHeight;
      } else drawn.style.removeProperty("width");
      const [upright, slanted] = probes.map((one) => one.getBoundingClientRect().width);
      box.toggleAttribute("data-upright", Math.abs(upright - slanted) > 0.3);
      const padding = drawn.clientHeight && parseFloat(getComputedStyle(drawn).paddingTop) * 2;
      box.toggleAttribute("data-drawn", value !== "" && Math.abs(lines.getBoundingClientRect().height + padding - tall) <= 2);
      follow();
    }

    function draw() {
      let at = 0;
      lines.replaceChildren(...linesOf(VALUE.get.call(textarea)).map(({ kind, parts }) => {
        const line = make("div", { className: `line ${kind}` });
        for (const { text, look } of parts) {
          // What is being composed has a line under it, as the browser draws it where the letters are its own.
          const cuts = composed ? [composed.from - at, composed.from + composed.size - at].map((n) => Math.max(0, Math.min(n, text.length))) : [0, 0];
          for (const [words, more] of [[text.slice(0, cuts[0]), ""], [text.slice(...cuts), " composed"], [text.slice(cuts[1]), ""]]) if (words) line.append(make("span", { className: look + more }, words));
          at += text.length;
        }
        if (parts.length === 0) line.append(make("br"));
        at += 1;
        return line;
      }));
      fit();
    }

    // What a page puts into it by itself says nothing, so it is heard here.
    Object.defineProperty(textarea, "value", { configurable: true, enumerable: true, get() { return VALUE.get.call(this); }, set(to) { VALUE.set.call(this, to); draw(); } });
    textarea.setRangeText = function (...how) { HTMLTextAreaElement.prototype.setRangeText.apply(this, how); draw(); };
    textarea.addEventListener("input", draw);
    textarea.addEventListener("scroll", follow, { passive: true });
    textarea.addEventListener("compositionstart", () => { composed = { from: textarea.selectionStart, size: 0 }; });
    textarea.addEventListener("compositionupdate", (event) => { if (composed) composed.size = event.data.length; });
    textarea.addEventListener("compositionend", () => { composed = null; draw(); });
    textarea.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.isComposing || event.repeat) return;
      event.preventDefault();
      textarea.form?.requestSubmit();
    });
    textarea.rows = 1;
    textarea.enterKeyHint = "enter";

    // Its width, a font that came and another theme's size each change where lines end.
    const sized = new ResizeObserver(fit);
    for (const one of [box, ...probes]) sized.observe(one);
    const isWritten = document.activeElement === textarea;
    textarea.replaceWith(box);
    box.append(textarea);
    if (isWritten) textarea.focus({ preventScroll: true });
    boxes.set(textarea, { box, draw });
    draw();
    return box;
  }

  addEventListener("reset", (event) => setTimeout(() => { for (const one of event.target.elements ?? []) boxes.get(one)?.draw(); }));
  globalThis.chatBox = chatBox;
})();
