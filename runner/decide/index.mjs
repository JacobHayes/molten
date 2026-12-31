// Decide: one small call beside model runs. Some state and a few typed questions go in, and for each question an
// answer comes back, with how likely the provider holds it to be if it says, or word that it was not answered.
//
//   const { answers, provider, model } = await decide(connection, {
//     state: "The bins went out on Tuesday. Nobody has done the dishes.",
//     questions: {
//       dishes_done: { type: "yes_no", ask: "Have the dishes been done?" },
//       room: { type: "choice", ask: "Which room is this about?", options: { kitchen: "Dishes, cooking", yard: "Bins, garden" } },
//       mess: { type: "score", ask: "How bad is it?", levels: ["Fine", "Untidy", "A mess"] },
//     },
//   }, { harness });
//   answers.dishes_done   // { answer: "no", probability: 0.97, probabilities: { yes: 0.03, no: 0.97 } }
//   answers.mess          // { answer: 1 } from a provider that gives no probability
//   answers.room          // { not_answered: "refused" } when the provider would not say
//
// That is all of it. What to do with an answer is the caller's: where to cut off, what to do when it is not sure
// or was not answered, which model to ask, whether to ask several. Not answered is never a no.
//
// Who answers is a provider: `{ name, decide({ connection, state, questions, model, signal, chat }) }`, added
// with `registerProvider`. Two come with Quicksilver: `openrouter` (a Decisions API, `openrouter.mjs`), which gives
// probabilities, and `chat` (`chat.mjs`), which asks whatever chat model the connection has and gives none.
// docs/decide.md says how to add one.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import chat from "./chat.mjs";
import openrouter from "./openrouter.mjs";

/**
 * The mark of a decide call, which travels as a model run so that it is asked, paid for, counted and read exactly
 * as a run is: the first key of the run's text, `{"quicksilver.decide":1,state,questions,provider?,model?}`, and of its
 * reply, `{"quicksilver.decide":1,answers,provider,model,asked}`. The runner answers such a run itself (`runner.mjs`).
 */
export const MARK = "quicksilver.decide";
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const OPTION = /^[A-Za-z0-9][A-Za-z0-9_ .-]{0,39}$/;

const providers = new Map();

/**
 * Add a provider, or put another in the place of one that is there. `decide` gets the connection as the harness
 * takes it (`secret` names its key, which `connection.fetch` has written in), the state and the questions as they were checked, the model that was asked for
 * if any, and `chat(system, prompt)`, which has the connection's own chat model answer in text. It gives
 * `{ answers, model, usage }` and throws when the whole call fails: with `status: 429` on the error (and
 * `retryAfter`, in seconds, if it knows) when it was asked too often, and it is then asked once more. `handles(connection)` says whether this
 * provider is the one for a connection that names none.
 */
export function registerProvider(provider) {
  if (!provider || !NAME.test(String(provider.name ?? "")) || typeof provider.decide !== "function") throw new Error("a decide provider has a name and a decide function");
  providers.set(provider.name, provider);
}
export const providerNames = () => [...providers.keys()];

registerProvider(openrouter);
registerProvider(chat);

/** Add the providers of some modules, each of which has one as its default export: what `QUICKSILVER_DECIDE_PROVIDERS` names. */
export async function loadProviders(paths) {
  for (const path of paths) registerProvider((await import(pathToFileURL(resolve(path)).href)).default);
}

/** The questions as every provider gets them, or an error that says what is wrong with them. */
export function checkQuestions(questions) {
  if (!questions || typeof questions !== "object" || Array.isArray(questions)) throw new Error("questions are an object of named questions");
  const names = Object.keys(questions);
  if (names.length === 0 || names.length > 20) throw new Error("ask 1 to 20 questions");
  const out = {};
  for (const name of names) {
    const q = questions[name] ?? {};
    if (!NAME.test(name)) throw new Error(`a question's name is letters, digits and _, which \`${name}\` is not`);
    const ask = String(q.ask ?? "").trim();
    if (!ask || ask.length > 1000) throw new Error(`the question ${name} asks nothing, or more than 1000 characters`);
    if (q.type === "yes_no") {
      out[name] = { type: "yes_no", ask, ...(q.yes ? { yes: String(q.yes) } : {}), ...(q.no ? { no: String(q.no) } : {}) };
    } else if (q.type === "choice") {
      const options = Array.isArray(q.options) ? Object.fromEntries(q.options.map((o) => [String(o), ""])) : Object.fromEntries(Object.entries(q.options ?? {}).map(([k, v]) => [k, String(v ?? "")]));
      const keys = Object.keys(options);
      if (keys.length < 2 || keys.length > 20) throw new Error(`the question ${name} needs 2 to 20 options, and has ${keys.length}`);
      const odd = keys.find((k) => !OPTION.test(k));
      if (odd !== undefined) throw new Error(`the option \`${odd.length > 60 ? `${odd.slice(0, 59)}…` : odd}\` of the question ${name} is not a plain name: letters, digits, space, . _ and -, up to 40, with a letter or digit first. Put longer wording in its meaning, as { name: "what it means" }`);
      out[name] = { type: "choice", ask, options };
    } else if (q.type === "score") {
      const levels = Array.isArray(q.levels) ? q.levels.map(String) : [];
      if (levels.length < 2 || levels.length > 10) throw new Error(`the question ${name} needs 2 to 10 levels, lowest first`);
      out[name] = { type: "score", ask, levels };
    } else {
      throw new Error(`the question ${name} is of no type that is known: yes_no, choice or score`);
    }
  }
  return out;
}

const unit = (p) => (typeof p === "number" && p >= 0 && p <= 1 ? Math.round(p * 10000) / 10000 : undefined);

/** What a provider said about one question, held to what was asked. Anything else is not an answer. */
function held(question, said) {
  if (!said || typeof said !== "object") return { not_answered: "no answer" };
  if (said.not_answered) return { not_answered: String(said.not_answered).slice(0, 200) };
  const allowed = question.type === "yes_no" ? ["yes", "no"] : question.type === "choice" ? Object.keys(question.options) : question.levels.map((_, i) => i);
  if (!allowed.includes(said.answer)) return { not_answered: "an answer that was not one of those asked for" };
  const out = { answer: said.answer };
  const probability = unit(said.probability);
  if (probability !== undefined) out.probability = probability;
  if (said.probabilities && typeof said.probabilities === "object") {
    const each = Object.fromEntries(allowed.map((a) => [a, unit(said.probabilities[a])]).filter(([, p]) => p !== undefined));
    if (Object.keys(each).length > 0) out.probabilities = each;
  }
  return out;
}

/** Which provider answers for a connection: the one the call names, else the connection's, else whichever takes it. */
export function providerFor(connection, named) {
  const name = named || connection.decide || [...providers.values()].find((p) => p.handles?.(connection))?.name || "chat";
  const provider = providers.get(String(name));
  if (!provider) throw new Error(`there is no decide provider \`${name}\`: there ${providers.size === 1 ? "is" : "are"} ${providerNames().join(", ")}`);
  return provider;
}

/**
 * Decide. `connection` is a provider connection as the harness takes it, with `decide` and `decideModel` if its
 * owner set them. The call's own `provider` and `model` come first. Throws when the call as a whole fails; a
 * question that was not answered is said in its place. An error that is about the provider account (out of credit,
 * the key refused, asked too often) has `plain`: the one sentence for a person (`harness/failure.mjs`).
 */
export async function decide(connection, { state, questions, provider: named, model: asked } = {}, { harness, signal } = {}) {
  if (state === undefined || state === null || state === "") throw new Error("decide needs some state to decide about");
  const checked = checkQuestions(questions);
  const provider = providerFor(connection, named);
  // The connection's own model for decide calls is for the connection's own provider, and for no other.
  const model = String(asked || (provider === providerFor(connection) ? connection.decideModel : "") || "") || undefined;
  /** The connection's own chat model, asked once, with no tools. Throws with why it gave no text. */
  const chatWith = async (system, prompt) => {
    if (!harness) throw new Error("there is no chat model to ask");
    const result = await harness.createBackend(connection).run({ system, prompt, history: [], model: provider.name === "chat" ? model : undefined, signal });
    // A refusal that is about the account keeps its kind and its sentence (`harness/failure.mjs`).
    if (result.stopReason === "error" || result.stopReason === "cancelled") throw Object.assign(new Error(result.error || "the model stopped without an answer"), result.errorCode ? { kind: result.errorCode, plain: result.plain } : {});
    return { text: String(result.text ?? ""), usage: result.usage };
  };
  // A provider that says it is asked too often (an error with `status: 429`) is asked once more, after a moment.
  let said;
  for (let again = false; ; again = true) {
    try {
      said = await provider.decide({ connection, state, questions: checked, model, signal, chat: chatWith });
      break;
    } catch (error) {
      // An account that is out of credit is a 429 at some providers, and asking again changes nothing.
      if (again || error?.status !== 429 || error.kind === "no_credit" || signal?.aborted) throw error;
      await new Promise((done) => setTimeout(done, Math.min(Math.max(Number(error.retryAfter) || 1, 0.2), 5) * 1000));
    }
  }
  const answers = Object.fromEntries(Object.entries(checked).map(([name, q]) => [name, held(q, said?.answers?.[name])]));
  // `model` is what the provider says answered, which may be a dated name. `asked` is the name it was asked by.
  const answered = String(said?.model ?? model ?? connection.model ?? "");
  return { answers, provider: provider.name, model: answered, asked: String(said?.asked ?? model ?? answered), usage: { inputTokens: Number(said?.usage?.inputTokens) || 0, outputTokens: Number(said?.usage?.outputTokens) || 0 } };
}

/** The decide call in a run's text, or null if the text is something a person wrote. */
export function readCall(text) {
  if (typeof text !== "string" || !text.startsWith(`{"${MARK}":`)) return null;
  try {
    const said = JSON.parse(text);
    return said && typeof said === "object" ? said : null;
  } catch {
    return null;
  }
}

/**
 * The kinds of connection of a harness, with what a connection may set for decide calls: who answers them, and
 * with which model. The runner offers these whatever the harness is.
 */
export function decideFields(kinds) {
  return kinds.map((kind) => (kind.kind !== "native" ? kind : {
    ...kind,
    fields: [
      ...kind.fields.filter((f) => f.name !== "decide" && f.name !== "decideModel"),
      { name: "decide", required: false, values: providerNames(), description: "Apps ask short typed questions (decide). Automatic is a decision model on an OpenRouter connection, which says how sure it is, and otherwise this chat model, which does not." },
      { name: "decideModel", required: false, description: "As in liquid/d1.3 or typesafe/jev-1.16. Empty asks the default." },
    ],
  }));
}
