// The records of a forge, for the list that goes anywhere: which of them hold the words that somebody typed. The node
// finds them, by what the viewer may read (docs/shell.md, "Going anywhere").

/** The words that were typed, as the node looks for them: each has to be the start of a word in the record. */
const wordsOf = (typed) => typed.toLowerCase().split(/\s+/).map((word) => word.replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")).filter(Boolean);

/** Whether what was typed is enough to look for: two letters, or one where a sign is a word by itself. */
export const isEnough = (typed) => wordsOf(typed).some((word) => [...word].length > 1 || word >= "\u2000");

/** Whether a word of `text` starts with `word`, which is in small letters. */
export const startsIn = (text, word) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((one) => one.startsWith(word));

/** How many apps are asked at once: the browser has a few connections, and pages need them too. */
const AT_ONCE = 4;
/** How long the answers are waited for before the first of them are shown, so that the best of the quick ones is on top. */
const SETTLE_MS = 40;
/** And how long at most for the app that is open, whose records go on top. */
const OPEN_MS = 300;

/** Which of two apps' hits go first: those of the app that is open, then those with the words in a title, then the last changed. */
const better = (first) => (a, b) => Number(b.app === first) - Number(a.app === first) || Number(b.hits[0].in_title) - Number(a.hits[0].in_title) || b.hits[0].updated - a.hits[0].updated;

/**
 * The records with what is typed, app by app. Each app is asked by itself, so that a big one does not hold up the others,
 * and what is on the screen stays where it is: an app that answers later goes below those that are there.
 *
 * `ask(app, typed, many, signal)` answers `{ hits, more }` of one app, and `changed()` hears that there is something else to show.
 */
export class Finder {
  /** What is shown, as `[{ app, hits, more, whole }]`, and what was typed for it. */
  groups = [];
  of = "";
  /** The apps that have not answered yet, those that could not, and whether the first answers are out. */
  left = new Set();
  failed = new Set();
  settled = false;
  #asking = null;
  #settling = null;
  #ask;
  #changed;

  constructor(ask, changed) {
    this.#ask = ask;
    this.#changed = changed;
  }

  /** Look for something else, in these apps, `first` before the others. What was found before stays until the first of it comes. */
  async look(typed, apps, first) {
    this.stop();
    const { signal } = this.#asking = new AbortController();
    this.left = new Set(apps);
    const came = [];
    const show = () => {
      if (this.of !== typed) Object.assign(this, { of: typed, groups: [] });
      this.groups.push(...came.splice(0).sort(better(first)));
    };
    const news = () => {
      // With nothing to show yet, what was found before is better than an empty list.
      if (this.left.size === 0 || (this.settled && came.length > 0)) show();
      this.#changed();
    };
    const began = Date.now();
    const settle = () => {
      if (this.left.has(first) && Date.now() - began < OPEN_MS) this.#settling = setTimeout(settle, 10);
      else { this.settled = true; news(); }
    };
    this.#settling = setTimeout(settle, SETTLE_MS);
    if (apps.length === 0) return news();
    const waiting = [...apps].sort((a, b) => Number(b === first) - Number(a === first));
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let app; (app = waiting.shift()) !== undefined && !signal.aborted;) {
        const found = await this.#ask(app, typed, false, signal).catch(() => null);
        if (signal.aborted) return;
        this.left.delete(app);
        if (!found) this.failed.add(app);
        else if (found.hits.length > 0) came.push({ app, hits: found.hits, more: found.more, whole: false });
        news();
      }
    }));
  }

  /** Have more of one app that is shown, in its own place. */
  async whole(app) {
    const { signal } = this.#asking;
    const group = this.groups.find((one) => one.app === app);
    this.left.add(app);
    this.#changed();
    const found = await this.#ask(app, this.of, true, signal).catch(() => null);
    if (signal.aborted) return;
    this.left.delete(app);
    if (found) Object.assign(group, { hits: found.hits, more: found.more, whole: true });
    else this.failed.add(app);
    this.#changed();
  }

  /** Nothing is typed that could be looked for. */
  clear() {
    this.stop();
    Object.assign(this, { groups: [], of: "" });
  }

  /** What was asked for is not wanted any more. */
  stop() {
    clearTimeout(this.#settling);
    this.#asking?.abort();
    Object.assign(this, { left: new Set(), failed: new Set(), settled: false });
  }
}

/** The records of one app that have the words of `typed`, `each` of them at most. */
export async function recordsOf(host, forge, { typed, app, each, signal }) {
  const query = new URLSearchParams({ q: typed.slice(0, 200), apps: app, top: String(each), each: String(each) });
  for (let again = false; ; again = true) {
    const { hits, more, unread } = await host.request(forge, "", "GET", `search?${query}`, { signal });
    // An app that is being changed just then can be asked a moment later.
    if (unread.length === 0) return { hits, more: more.length > 0 };
    if (again) throw { status: 503, code: "unread", why: `${app} could not be searched` };
    await new Promise((done) => setTimeout(done, 300));
  }
}

/** A text in parts, `[text, whether it was typed]`, so that what was looked for can stand out in it. */
export function marked(text, typed) {
  const quoted = wordsOf(typed).sort((a, b) => b.length - a.length).map((word) => word.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"));
  if (quoted.length === 0) return [[text, false]];
  const parts = [];
  let at = 0;
  for (const found of text.matchAll(new RegExp(`(?<![\\p{Script=Latin}\\p{Script=Cyrillic}\\p{Script=Greek}\\p{N}])(?:${quoted.join("|")})`, "giu"))) {
    if (found.index > at) parts.push([text.slice(at, found.index), false]);
    parts.push([found[0], true]);
    at = found.index + found[0].length;
  }
  if (at < text.length) parts.push([text.slice(at), false]);
  return parts;
}

/** When something changed, in as few words as say it. */
export function since(ms, now = Date.now()) {
  const minutes = Math.floor((now - ms) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  if (minutes < 7 * 24 * 60) return `${Math.floor(minutes / 60 / 24)} d ago`;
  const day = new Date(ms);
  return day.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(day.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
}
