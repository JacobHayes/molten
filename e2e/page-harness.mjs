// The stand-in model of the checks (`stub-harness.mjs`), with one more answer for the page that shows the owner
// what is new (`page.mjs`): a reply that is worth watching arrive, with a diagram and a piece of live HTML in it.
import * as stub from "./stub-harness.mjs";

export const { describeKinds, checkConnection } = stub;

const WEEK = [
  "## How a chore gets done",
  "Anyone in the forge can add a chore. A participant ticks it off, and it changes on everyone's screen at once.",
  "```mermaid\ngraph LR\n  A[Ada asks] --> B[The agent adds the chore]\n  B --> C[Everyone sees it]\n  C --> D[Bo ticks it off]\n```",
  "| Chore | Who | Done |\n|:--|:--|:--|\n| Take out the bins | Ada | yes |\n| Water the plants | Bo | no |\n| Fold the laundry | whoever is free | no |",
  "And here is a counter you can press:",
  "```html\n<div class=\"panel\"><h3 class=\"label\">Open chores</h3><p><span class=\"stat\" id=\"n\">2</span> <span class=\"quiet\">to do</span></p><button id=\"less\">One done</button></div>\n<script>less.onclick = () => { n.textContent = Math.max(0, n.textContent - 1); };</script>\n```",
].join("\n\n");

export function createBackend(connection) {
  const real = stub.createBackend(connection);
  return {
    async run(args) {
      if (!/how .*chore gets done/i.test(args.prompt)) return real.run(args);
      for (const piece of WEEK.match(/[\s\S]{1,24}/g) ?? []) {
        args.onEvent?.({ type: "text", text: piece });
        await new Promise((r) => setTimeout(r, 130));
      }
      const usage = { inputTokens: args.prompt.length, outputTokens: WEEK.length };
      args.onEvent?.({ type: "usage", ...usage });
      args.onEvent?.({ type: "stop", stopReason: "end_turn" });
      return { stopReason: "end_turn", text: WEEK, usage };
    },
  };
}
