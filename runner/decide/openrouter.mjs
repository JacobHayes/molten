// A decide provider: OpenRouter's Decisions API (`POST <base>/decisions`), which puts some fifty decision models
// behind one shape and gives a probability with each answer. Anything else that speaks that shape at its base
// address works the same way: name this provider in the connection's `decide`.
//
//   https://openrouter.ai/docs/guides/features/decisions
//
// It is asked with the connection's own key, at the connection's own base address.

import { failure, refusal } from "../harness/failure.mjs";

/** Asked when neither the call nor the connection names a model. The connection's `decideModel` is the way to pick. */
export const DEFAULT_MODEL = "liquid/d1.3";

const isOpenRouter = (connection) => {
  try { return new URL(connection.baseUrl).hostname === "openrouter.ai"; } catch { return false; }
};

/** A question as the Decisions API takes it. */
function toWire(q) {
  if (q.type === "yes_no") return { type: "noul", instructions: q.ask, ...(q.yes && q.no ? { criteria: { true: q.yes, false: q.no } } : {}) };
  if (q.type === "choice") return { type: "choice", instructions: q.ask, criteria: Object.fromEntries(Object.entries(q.options).map(([k, v]) => [k, v || k])) };
  return { type: "score", instructions: q.ask, criteria: q.levels };
}

/** An answer of the Decisions API as decide gives it. A refusal, or anything that is not what was asked, is not an answer. */
function fromWire(q, a) {
  if (!a || a.type === "refusal") return { not_answered: a ? "refused" : "no answer" };
  if (q.type === "yes_no" && a.type === "noul" && typeof a.noul === "number") {
    return { answer: a.noul >= 0.5 ? "yes" : "no", probability: Math.max(a.noul, 1 - a.noul), probabilities: { yes: a.noul, no: 1 - a.noul } };
  }
  if (q.type === "choice" && a.type === "choice") return { answer: a.choice, probability: a.probabilities?.[a.choice] ?? a.confidence, probabilities: a.probabilities };
  if (q.type === "score" && a.type === "score") {
    const each = Object.fromEntries(Object.entries(a.probabilities ?? {}).map(([k, v]) => [Number(k), v]));
    // The level it holds most likely, or without probabilities the one nearest its score.
    const levels = Object.keys(each).map(Number);
    const answer = levels.length > 0 ? levels.reduce((best, level) => (each[level] > each[best] ? level : best)) : Math.round(a.score);
    return { answer, probability: each[answer], probabilities: each };
  }
  return { not_answered: "an answer of another kind than was asked" };
}

export default {
  name: "openrouter",
  handles: (connection) => connection.kind === "native" && isOpenRouter(connection),
  async decide({ connection, state, questions, model = DEFAULT_MODEL, signal }) {
    const base = String(connection.baseUrl ?? "").replace(/\/+$/, "");
    if (!base) throw new Error("this connection has no base address to ask for decisions at");
    const response = await (connection.fetch ?? fetch)(`${base}/decisions`, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json", ...(connection.secret ? { Authorization: `Bearer ${connection.secret}` } : {}), ...connection.headers },
      body: JSON.stringify({ model, state, questions: Object.fromEntries(Object.entries(questions).map(([name, q]) => [name, toWire(q)])) }),
      signal: signal ?? AbortSignal.timeout(60_000),
    });
    // A refusal is read where every provider's refusals are read (`harness/failure.mjs`): which kind it is, the
    // sentence for it, and the wait the provider names.
    if (!response.ok) throw await failure(response, base);
    const said = await response.json().catch(() => null);
    if (!said?.answers) throw refusal({ error: said?.error ?? { message: "the provider gave no answers" }, address: base });
    return {
      answers: Object.fromEntries(Object.entries(questions).map(([name, q]) => [name, fromWire(q, said.answers[name])])),
      // The provider names the dated model that answered. `asked` is the name to ask it by again.
      model: said.model ?? model,
      asked: model,
      usage: { inputTokens: said.usage?.input_tokens, outputTokens: said.usage?.output_tokens },
    };
  },
};
