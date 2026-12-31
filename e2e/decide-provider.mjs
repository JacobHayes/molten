// A provider of decide calls for the checks of the runner, named in QUICKSILVER_DECIDE_PROVIDERS: it asks nobody and
// says yes to every question, half sure.
export default {
  name: "fixed",
  decide: async ({ questions }) => ({ answers: Object.fromEntries(Object.keys(questions).map((name) => [name, { answer: "yes", probability: 0.5 }])), model: "fixed-1", usage: { inputTokens: 7, outputTokens: 0 } }),
};
