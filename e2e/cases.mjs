// The cases of an end-to-end script, so that one of them can be run by itself while it is worked on:
//
//   node e2e/search.mjs                                  all of them, in the order they are written
//   QUICKSILVER_ONLY="on a phone" node e2e/search.mjs         those with these words in their name, and what they stand on
//
// `base` is what every later case stands on, `part` stands on the bases alone, and `then` goes on from the case before
// it. `run` runs them, which is after a script has named them all.
export function cases() {
  const all = [];
  const add = (kind) => (name, does) => { all.push({ kind, name, does }); };
  return {
    base: add("base"), part: add("part"), then: add("then"),
    async run(only = process.env.QUICKSILVER_ONLY ?? "") {
      const meant = all.filter(({ name }) => name.toLowerCase().includes(only.toLowerCase()));
      if (!meant.length) throw new Error(`no case has "${only}" in its name. There are:\n  ${all.map(({ name }) => name).join("\n  ")}`);
      const wanted = new Set(meant);
      for (const one of meant) for (let i = all.indexOf(one); all[i].kind === "then"; i--) wanted.add(all[i - 1]);
      // What takes too long is told to stop: the case that it is in fails, and the script clears up after itself.
      const stopped = new Promise((_, fail) => { process.once("SIGTERM", () => fail(new Error("it was told to stop"))); });
      stopped.catch(() => {});
      const last = all.findLastIndex((one) => wanted.has(one));
      for (const one of all.slice(0, last + 1)) {
        if (one.kind !== "base" && !wanted.has(one)) continue;
        const began = Date.now();
        try { await Promise.race([one.does(), stopped]); } catch (error) { console.error(`FAILED  ${one.name}`); throw error; }
        console.log(`ok  ${((Date.now() - began) / 1000).toFixed(1).padStart(5)} s  ${one.name}`);
      }
    },
  };
}
