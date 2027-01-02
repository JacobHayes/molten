// What an app's source says to Quicksilver, for the steward and the runner (docs/building-apps.md).
const SENDS_TO = /@temper\.import\([^)]*?automaton:\s*"([A-Za-z0-9_-]+)"/g;
/** A source without its comments, in which nothing is declared. */
const bare = (source) => source.replace(/^\s*\/\/.*$/gm, "");
/** What a source declares to Quicksilver, and the apps that it sends to. */
export function declared(source) {
  const text = bare(source);
  const said = (word) => [...text.matchAll(new RegExp(`^\\s*@quicksilver\\.${word}\\(([^)]*)\\)`, "gm"))].flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((one) => one[1]));
  return { provides: [...new Set(said("provides"))].sort(), tells: said("tells")[0] ?? "", asks: [...text.matchAll(SENDS_TO)].map((m) => m[1]) };
}
