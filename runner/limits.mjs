// How much of the runner's work goes on at once. Whoever runs the server says so in the environment (docs/running.md).
//
// A run mostly waits for a model and costs little here. What bounds the defaults is the kernel: one node has 16 requests to
// providers under way at most (`SENDERS` in its `pkg/serve/crew.blood`), and one more waits there with nobody told. All the
// runs and decide calls together stay below that, with a place left for trying a connection.
const SETTINGS = {
  runs: ["QUICKSILVER_RUNS", 11],
  forge: ["QUICKSILVER_RUNS_PER_FORGE", 9],
  person: ["QUICKSILVER_RUNS_PER_PERSON", 6],
  decides: ["QUICKSILVER_DECIDES", 4],
};

/** `{ runs, forge, person, decides }`: runs at once in all, in one forge and for one person, and decide calls beside them. */
export const limitsOf = (env = process.env) => Object.fromEntries(Object.entries(SETTINGS).map(([name, [setting, usual]]) => {
  const said = env[setting] || String(usual);
  if (!/^[1-9]\d{0,3}$/.test(said)) throw new Error(`${setting} is a whole number from 1 to 9999, and not "${said}"`);
  return [name, Number(said)];
}));
