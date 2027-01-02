// Deleting a forge or a person, where somebody who may is looking at them: an owner of the server in Settings, and an admin of a
// forge in Manage. Each asks with a `Removal` of `quicksilver_system`, is told what goes (`system/server.mjs` has it in words, as the
// command does), and types the name to agree. The steward does the rest, and the node says who may (`system/quicksilver.blood`).
import { goes } from "../../system/server.mjs";

export function removals({ h, form, attempt, state, render, getSys, sayDone }) {
  // The one on screen: what it is of, by `of`, and its id. Another one that is asked for takes its place.
  let rows = [], follows = false, asked = null;
  const ended = new Set(); // the forges that somebody agreed to delete here
  const keyOf = ({ forge, person }) => (forge ? `forge ${forge}` : `person ${person}`);

  function follow() {
    if (follows) return;
    follows = true;
    getSys().watch("Removal", (all) => {
      rows = all.filter((row) => !row.pending && row.fields);
      if (now()?.status === "Done") {
        const { called } = asked;
        asked = null;
        sayDone(`${called} was deleted.`);
      }
      render();
    });
  }
  const now = () => asked && rows.find((row) => row.id === asked.id)?.fields;

  async function ask(what, called) {
    follow();
    const id = getSys().newId();
    await getSys().move("Removal", id, "ask", { forge: what.forge ?? "", person: what.person ?? null, with_forges: !!what.with_forges });
    asked = { of: keyOf(what), id, what, called };
  }

  /** What is said of one that was asked for. */
  function said() {
    const { id, what, called } = asked, fields = now();
    const back = (words) => h("button", { type: "button", class: "plain", "data-removal-close": true, onclick: () => { asked = null; render(); } }, words);
    if (!fields || fields.status === "Asked") return [h("p", { class: "quiet", role: "status" }, "Counting what goes…"), back("Cancel")];
    if (fields.status === "Agreed") return h("p", { class: "quiet", role: "status" }, `Deleting ${called}…`);
    if (fields.status === "Refused") {
      // Forges that nobody else is in may go too. Of one that others are in, somebody else has to be made an admin first.
      const theirs = Object.keys(fields.forges ?? {});
      const alone = what.person && !what.with_forges && theirs.length > 0 && theirs.every((forge) => Object.keys(state.everyForge.find((one) => one.id === forge)?.fields.members ?? {}).length === 1);
      return [h("p", { role: "status" }, fields.why), h("div", { class: "row wraps" },
        alone && h("button", { type: "button", "data-removal-with": true, onclick: (e) => attempt(() => ask({ ...what, with_forges: true }, called), e.target) }, `Delete ${theirs.length > 1 ? "those forges" : "that forge"} too`), back("Close"))];
    }
    const { what: all, lines, word } = goes(fields);
    return [
      h("p", null, `This deletes ${all}${lines.length ? ", with:" : ", and nothing else."}`),
      lines.length > 0 && h("ul", { class: "goes" }, lines.map(({ n, of }) => h("li", null, h("span", { class: "num" }, n.toLocaleString("en")), ` ${of}`))),
      h("p", { class: "quiet" }, "It cannot be undone."),
      form(async ({ word: typed }) => {
        if (typed.trim() !== word) throw { why: `Type ${word} as it is written here.` };
        await getSys().move("Removal", id, "agree");
        if (what.forge) ended.add(what.forge);
      }, h("label", null, `Type ${word} to go on`, h("input", { name: "word", required: true, autocomplete: "off", autocapitalize: "none", autocorrect: "off", spellcheck: "false" })),
      h("div", { class: "row wraps" }, h("button", { class: "danger" }, `Delete ${called}`), back("Cancel"))),
    ];
  }

  return {
    /** Whether it was deleted here, of a forge that is gone. */
    ended: (forge) => ended.has(forge),
    /** The button that asks. `what` is `{ forge }` or `{ person }`, and `called` what it goes by. */
    button: (what, called, words = "Delete") => h("button", { type: "button", class: "plain", "data-delete": keyOf(what), "aria-label": `Delete ${called}`, onclick: (e) => attempt(() => ask(what, called), e.target) }, words),
    /** What goes, and the yes to it, for what was asked for. Nothing for any other. */
    panel: (what) => asked?.of === keyOf(what) && h("div", { class: "removal", "data-removal": asked.of, "data-keep": `removal ${asked.id}` }, said()),
  };
}
