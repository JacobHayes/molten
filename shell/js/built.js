// What `scripts/shell.mjs` puts into the shell as it builds it, and nothing where a module is loaded by itself, as a
// test does.

/** The text of `bridge.js`. */
export const BRIDGE = typeof __BRIDGE__ === "undefined" ? "" : __BRIDGE__;
/** The text of `chat-box.js`. */
export const CHAT_BOX = typeof __CHAT_BOX__ === "undefined" ? "" : __CHAT_BOX__;
/** The mark of Quicksilver, as an `<svg>` (`shell/mark.svg`). */
export const MARK = typeof __MARK__ === "undefined" ? "" : __MARK__;
/** The fonts' files by their names without an ending, which are in the folder that this script is in. */
export const FONT_FILES = typeof __FONTS__ === "undefined" ? {} : __FONTS__;
/** What is between the rules that app pages have too (`page.css`) and the shell's own, in the shell's styles. */
export const CUT = typeof __CUT__ === "undefined" ? "" : __CUT__;

/**
 * What was asked for before this script came (`early.js`), each to be taken once: `{ session, tokens, gets }`. It is
 * only good for starting with, so whoever starts empties it when that is done.
 */
export const early = globalThis.quicksilverEarly ?? { session: null, styled: null, tokens: new Map(), gets: new Map(), isOld: false, looked: null, look: async () => {} };
export function take(kind, name) {
  const one = early[kind].get(name) ?? null;
  early[kind].delete(name);
  return one;
}
