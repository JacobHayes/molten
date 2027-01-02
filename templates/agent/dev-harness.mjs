// The stand-in model of the checks (e2e/stub-harness.mjs), with a few more answers that show what the Agent app
// draws: another app's page shown in an answer, one that is not there, one named as a model often names an app's
// main page, and one long reply with every kind of Markdown in it.
import * as stub from "../../e2e/stub-harness.mjs";

export const { describeKinds, checkConnection } = stub;

const MORE = {
  // An app's widget, named as the page asks for it, and a block that names nothing.
  widget: "Chores is where that lives:\n\n```quicksilver-widget\nchores/\n```\n\nAnd this names nothing:\n\n```quicksilver-widget\n../Not An App\n```",
  // The app itself: its own page where the shell shows that, and an app that has no widget to show instead.
  chores: "Here is Chores:\n\n```quicksilver-widget\nchores\n```",
  palette: "Here is Palette:\n\n```quicksilver-widget\npalette\n```",
  ghost: "It would be here:\n\n```quicksilver-widget\nno_such_app\n```",
  index: "Here it is:\n\n```quicksilver-widget\nchores/index\n```",
  everything: [
    "## The week at a glance",
    "Three chores are **open** and one is *done*. The bins went out ~~Tuesday~~ Wednesday, see <https://example.com/bins>.",
    "1. Dishes\n   - tonight, by `Bo`\n   - tomorrow, by whoever is free\n2. Windows\n3. Plants",
    "> A chore is done exactly when somebody did it.\n> That is the app's own rule.",
    "| Chore | Who | Done |\n|:--|:-:|--:|\n| Dishes | Bo | no |\n| Bins | Ada | yes |",
    "```js\nconst open = chores.filter((c) => c.status === \"Open\");\n```",
    "---",
    "```mermaid\nsequenceDiagram\n  Ada->>Agent: Add Dishes\n  Agent->>Chores: add\n  Chores-->>Agent: ok\n  Agent-->>Ada: Added\n```",
    "```html\n<div class=\"panel\"><h3 class=\"label\">Open chores</h3><p><span class=\"stat\" id=\"n\">3</span> <span class=\"quiet\">to do</span></p><button id=\"less\">One done</button></div>\n<script>less.onclick = () => { n.textContent = Math.max(0, n.textContent - 1) }</script>\n```",
    "<svg viewBox=\"0 0 120 30\"><rect width=\"80\" height=\"30\" fill=\"#1b7050\"/><rect x=\"80\" width=\"40\" height=\"30\" fill=\"#8a5608\"/></svg>",
  ].join("\n\n"),
};

export function createBackend(connection) {
  const real = stub.createBackend(connection);
  return {
    async run(args) {
      const wanted = /show me (\w+)/i.exec(args.prompt)?.[1]?.toLowerCase();
      if (!MORE[wanted]) return real.run(args);
      const text = MORE[wanted];
      for (const piece of text.match(/[\s\S]{1,40}/g) ?? []) {
        if (args.signal?.aborted) return { stopReason: "cancelled", text: "", usage: undefined };
        args.onEvent?.({ type: "text", text: piece });
        if (/slowly/i.test(args.prompt)) await new Promise((r) => setTimeout(r, /very slowly/i.test(args.prompt) ? 350 : 150));
      }
      const usage = { inputTokens: args.prompt.length, outputTokens: text.length };
      args.onEvent?.({ type: "usage", ...usage });
      args.onEvent?.({ type: "stop", stopReason: "end_turn" });
      return { stopReason: "end_turn", text, usage };
    },
  };
}
