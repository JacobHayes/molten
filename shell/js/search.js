// The records of a forge, for the list that goes anywhere: which of them hold the words that somebody typed. The node
// finds them, by what the viewer may read (docs/shell.md, "Going anywhere").

/** The words that were typed, as the node looks for them: each has to be the start of a word in the record. */
const wordsOf = (typed) => typed.toLowerCase().split(/\s+/).map((word) => word.replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")).filter(Boolean);

/** Whether what was typed is enough to look for: two letters, or one where a sign is a word by itself. */
export const isEnough = (typed) => wordsOf(typed).some((word) => [...word].length > 1 || word >= "\u2000");

/**
 * Look in these apps for records with the words of `typed`, up to `each` of one app, and tell `heard` what was found
 * as `{ hits, more, done }`: more than once if there is much to read, since the node answers soon and says which apps
 * it did not get to. `first` is the app that is open.
 */
export async function findRecords(host, forge, { typed, apps, first, each, signal }, heard) {
  const hits = [];
  const more = new Set();
  for (let left = apps, on = left.length > 0; on;) {
    const query = new URLSearchParams({ q: typed.slice(0, 200), apps: left.join(","), first: first ?? "", top: "200", each: String(each) });
    const said = await host.request(forge, "", "GET", `search?${query}`, { signal });
    hits.push(...said.hits);
    for (const app of said.more) more.add(app);
    // It gets to one app more each time at least, or else cannot read those that are left now.
    on = said.unread.length > 0 && said.unread.length < left.length;
    left = said.unread;
    heard({ hits, more, done: !on });
  }
}

/**
 * The hits by their app, as `[{ app, hits }]`: the app that is open, then those with the words in a title, and then
 * those with the last change. An app has its own in the same order.
 */
export function byApp(hits, first) {
  const better = (a, b) => Number(b.in_title) - Number(a.in_title) || b.updated - a.updated;
  const apps = new Map();
  for (const hit of [...hits].sort(better)) apps.set(hit.app, [...(apps.get(hit.app) ?? []), hit]);
  return [...apps].map(([app, its]) => ({ app, hits: its })).sort((a, b) => Number(b.app === first) - Number(a.app === first) || better(a.hits[0], b.hits[0]));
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
