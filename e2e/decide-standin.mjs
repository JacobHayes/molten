// Stands in for a provider in the checks of decide: one address that speaks the Decisions API and the chat
// completions API, and says the same thing each time. What it holds likely is read off the state: "FINAL NOTICE"
// is surely a yes, "Newsletter" surely a no, "refuse-this" is refused, and anything else is a yes it is not sure of.
// A state with "busy-once" in it is turned away the first time as asked too often (429), and answered the next.
import { createServer } from "node:http";

const yesFor = (state) => (/FINAL NOTICE/.test(state) ? 0.97 : /Newsletter/.test(state) ? 0.03 : 0.62);

function answerOf(question, state) {
  if (/refuse-this/.test(state)) return { type: "refusal" };
  if (question.type === "noul") return { type: "noul", noul: yesFor(state), confidence: 0.9 };
  if (question.type === "choice") {
    const keys = Object.keys(question.criteria);
    return { type: "choice", choice: keys[0], probabilities: Object.fromEntries(keys.map((k, i) => [k, i === 0 ? 0.9 : 0.1 / (keys.length - 1)])), confidence: 0.9 };
  }
  const levels = question.criteria.length;
  return { type: "score", score: 1, probabilities: Object.fromEntries(Array.from({ length: levels }, (_, i) => [String(i), i === 1 ? 0.8 : 0.2 / (levels - 1)])), confidence: 0.8 };
}

/**
 * Start it on a port of this machine, or with 0 on any that is free. Answers with `{ url, calls, stop }`, where
 * `calls` are the requests it got. `other` answers a path that is no provider's, for whoever has one port for more
 * than one stand-in: it gets the path and answers with what to say as JSON, or nothing for no such path.
 */
export async function standIn(port, { other = () => undefined } = {}) {
  const calls = [];
  const turnedAway = new Set();
  const server = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    // What is sent to a path that is no provider's need not be JSON.
    let body = null;
    try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
    calls.push({ path: request.url, key: request.headers.authorization ?? "", body });
    const json = (status, said) => { response.writeHead(status, { "Content-Type": "application/json" }); response.end(JSON.stringify(said)); };
    if (request.url === "/v1/models") return json(200, { data: [{ id: "stand-in-chat" }, { id: "stand-in-decider" }] });
    if (request.url === "/v1/decisions") {
      if (body.model === "no/such-model") return json(400, { error: { code: 400, message: "Model no/such-model does not exist" } });
      const state = typeof body.state === "string" ? body.state : JSON.stringify(body.state);
      if (/busy-once/.test(state) && !turnedAway.has(state)) {
        turnedAway.add(state);
        response.setHeader("Retry-After", "0");
        return json(429, { error: { code: 429, message: "Rate limited upstream" } });
      }
      return json(200, { model: `${body.model}-dated`, answers: Object.fromEntries(Object.entries(body.questions).map(([name, q]) => [name, answerOf(q, state)])), usage: { input_tokens: 40, output_tokens: 0 } });
    }
    if (request.url === "/v1/chat/completions") {
      // The chat provider of decide asks for one JSON object: each question's name with one of its allowed answers.
      // Anything else it is asked, such as the one small question of a connection's check, it answers in a word.
      let asked = null;
      try { asked = JSON.parse(body.messages.at(-1).content); } catch { /* not a decide call */ }
      const said = !asked?.questions ? "ok" : Object.fromEntries(Object.entries(asked.questions).map(([name, q]) => [name, /refuse-this/.test(JSON.stringify(asked.state)) ? null : name === "made_up" ? "something else" : q.allowed[0]]));
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: typeof said === "string" ? said : `Here it is: ${JSON.stringify(said)}` } }] })}\n\n`);
      response.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 50, completion_tokens: 12 } })}\n\n`);
      return response.end("data: [DONE]\n\n");
    }
    const said = other(request.url);
    if (said !== undefined) return json(200, said);
    json(404, { error: { message: "there is no such path" } });
  });
  await new Promise((done, failed) => server.once("error", failed).listen(port, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${server.address().port}/v1`, calls, stop: () => new Promise((done) => server.close(done)) };
}
