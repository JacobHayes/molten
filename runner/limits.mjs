// How much of the runner's work goes on at once. Whoever runs the server says so in the environment (docs/running.md).
//
// A run mostly waits for a model and costs little here: about 2 MB and 1% of a processor while the model writes. That bounds the
// defaults. The node has room for more: 1,024 requests to others at once, 256 of them for one forge (`--requests-max` and
// `--tenant-requests-max`), and it tells whoever finds none.
const SETTINGS = {
  runs: ["QUICKSILVER_RUNS", 64],
  forge: ["QUICKSILVER_RUNS_PER_FORGE", 48],
  person: ["QUICKSILVER_RUNS_PER_PERSON", 24],
  decides: ["QUICKSILVER_DECIDES", 16],
};

/** `{ runs, forge, person, decides }`: runs at once in all, in one forge and for one person, and decide calls beside them. */
export const limitsOf = (env = process.env) => Object.fromEntries(Object.entries(SETTINGS).map(([name, [setting, usual]]) => {
  const said = env[setting] || String(usual);
  if (!/^[1-9]\d{0,3}$/.test(said)) throw new Error(`${setting} is a whole number from 1 to 9999, and not "${said}"`);
  return [name, Number(said)];
}));
