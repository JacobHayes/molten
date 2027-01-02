// What is on this server, for its owners: its forges, and everybody there. They make others owners, let back in whoever is locked
// out, and delete a forge or a person (`removals.js`).
//
// An owner reads who and what is in every forge (`system/quicksilver.blood`), whether they are in it or not, and nothing that is in
// its apps. What that comes to is the same as the command lists (`system/server.mjs`).
import { forgesOn, peopleOn } from "../../system/server.mjs";

/** `ui` is the shell's own. `linkTo` makes the address of a link out of its id, its code and whom it is for. */
export function owners({ h, attempt, state, me, render, getSys, linkTo, linkField, picture, removals }) {
  let ways = [], persons = [], follows = false;
  /** Follow what only an owner reads of everybody. */
  function follow() {
    if (follows) return;
    follows = true;
    getSys().watch("WayIn", (rows) => { ways = rows.filter((row) => !row.pending && row.fields); render(); });
    getSys().watch("Person", (rows) => { persons = rows.filter((row) => !row.pending && row.fields); render(); });
  }

  /** Everybody, owners first. */
  const everyone = () => peopleOn({ install: state.install, forges: state.everyForge, shares: state.shares, ways, persons })
    .map((one) => ({ ...one, name: one.name ?? "Somebody without a name", others: one.names.slice(1) }))
    .sort((a, b) => b.owner - a.owner || a.name.localeCompare(b.name));

  async function letIn(one) {
    const [id, code] = [getSys().newId(), getSys().newId()];
    await getSys().move("DeviceLink", id, "offer_to", { who: one.id, code });
    state.shown.letIn = { who: one.id, link: linkTo(id, code, one.name) };
    render();
  }

  function row(one, isLast) {
    const isMe = one.id === me();
    const given = state.shown.letIn?.who === one.id && state.shown.letIn.link;
    const move = (name) => getSys().move("Install", "main", name, { who: one.id });
    return h("li", { class: "stack", "data-person": one.id, "data-owner": one.owner },
      h("div", { class: "row wraps" },
        h("span", { class: "grow" }, one.name, isMe && h("span", { class: "quiet" }, " (you)"), one.others.length > 0 && h("span", { class: "quiet" }, `, also ${one.others.join(" and ")}`),
          h("span", { class: "quiet" }, one.forges.length ? ` in ${one.forges.map(({ name }) => name).join(", ")}` : one.guest_of.length ? ", a guest in no forge" : " in no forge"),
          !one.can_sign_in && h("span", { class: "quiet" }, ". Could not sign in again without a link")),
        one.owner && h("span", { class: "badge good" }, "Owner"),
        !isMe && h("button", { type: "button", "aria-label": `Make a sign-in link for ${one.name}`, onclick: (e) => attempt(() => letIn(one), e.target) }, "Sign-in link"),
        !isMe && h("button", { type: "button", class: "plain", "aria-label": `Sign ${one.name} out everywhere`,
          onclick: (e) => confirm(`Sign ${one.name} out of every browser and app? They come back with a way to sign in of their own, or with a sign-in link from you.`) && attempt(() => getSys().move("Person", one.id, "sign_out_everywhere"), e.target) }, "Sign out everywhere"),
        one.owner
          ? h("button", { type: "button", class: "plain", disabled: isLast, title: isLast ? "A server keeps an owner. Make somebody else one first." : null, "aria-label": isMe ? "Stop being an owner" : `Remove ${one.name} as an owner`,
            onclick: (e) => confirm(isMe ? "Stop being an owner of this server? Only another owner can make you one again." : `Remove ${one.name} as an owner of this server? They stay in their forges.`) && attempt(() => move("remove_owner"), e.target) }, isMe ? "Stop being an owner" : "Remove as owner")
          : h("button", { type: "button", class: "plain", "aria-label": `Make ${one.name} an owner`,
            onclick: (e) => confirm(`Make ${one.name} an owner of this server? They can then do all that you can here: make forges, make and remove owners, you included, and sign in as anybody with a link.`) && attempt(() => move("add_owner"), e.target) }, "Make an owner"),
        !isMe && removals.button({ person: one.id }, one.name)),
      removals.panel({ person: one.id }),
      given && [h("p", { class: "quiet" }, `Send this to ${one.name} and to nobody else. It signs one browser in as them, once, within a day.`), linkField(given),
        h("details", { class: "more" }, h("summary", null, "Show it as a QR code"), picture(given, `The link that signs ${one.name} in, as a QR code`))]);
  }

  /** What an upgrade of the server left at an older version (`Install.behind`), for owners alone: nobody else reads it. */
  const behind = () => Object.entries(state.install?.behind ?? {}).map(([key, one]) => ({ key, forge: key.slice(0, key.indexOf("/")), app: key.slice(key.indexOf("/") + 1), ...one }));
  const named = ({ forge, app }) => {
    const fields = state.everyForge.find((one) => one.id === forge)?.fields;
    return fields ? `${fields.titles?.[app] ?? app} in ${fields.title}` : app;
  };

  return {
    /** An app's line in Manage, if its update was refused. */
    behindOf(forge, app) {
      const one = behind().find(({ key }) => key === `${forge}/${app}`);
      return one && h("p", { class: "quiet", "data-behind": one.key }, h("span", { class: "badge warn" }, "Not updated"), ` It works as before, on version ${one.version}: ${one.why}`);
    },
    /** All of them, in Settings. */
    behind() {
      const all = behind();
      if (!all.length) return null;
      return h("section", { "data-settings": "behind" }, h("h2", null, "Apps that were not updated"), h("div", { class: "manage-body" }, h("section", { class: "wide" },
        h("p", null, "The last update of Quicksilver has a new version of these, and they could not take it. They work as before, with everything in them. A later update that they can take brings them along."),
        h("ul", null, all.map((one) => h("li", { class: "stack", "data-behind": one.key }, h("span", null, named(one), h("span", { class: "quiet" }, `, still on version ${one.version}`)), h("span", { class: "quiet" }, one.why)))))));
    },
    /** How many more people may sign up. */
    signUp() {
      if (!state.mayFound || !state.install) return null;
      return h("section", { "data-settings": "sign-up", "data-keep": "sign-up" }, h("h2", null, "Signing up"), h("div", { class: "manage-body" }, h("section", { class: "wide" },
        h("label", null, "How many more people may sign up", h("input", { type: "number", min: 0, max: 10000, step: 1, value: state.install.places ?? 0,
          onchange: (e) => attempt(() => getSys().move("Install", "main", "set_places", { places: Math.trunc(Number(e.target.value)) })) })),
        h("p", { class: "hint" }, "Anybody who can reach this server may then make one forge of their own on it, until so many have. They see nothing of the other forges, and connect a model of their own. With 0 only owners make forges."))));
    },
    /** Whether any app here may be open to people who are not signed in. */
    open() {
      if (!state.mayFound || !state.install) return null;
      return h("section", { "data-settings": "public", "data-keep": "public" }, h("h2", null, "Public apps"), h("div", { class: "manage-body" }, h("section", { class: "wide" },
        h("label", { class: "check" }, h("input", { type: "checkbox", name: "public_apps", checked: state.install.public_apps === true, onchange: (e) => attempt(() => getSys().move("Install", "main", "set_public", { on: e.target.checked })) }),
          h("span", null, "Forges on this server may have public apps")),
        h("p", { class: "hint" }, "Anybody who can reach this server then opens such an app without signing in. The admins of each forge say under Manage, Apps which of theirs are public, and none is until they do. Turn this off and every public app is closed at once."))));
    },
    /** Every forge there is, with what an owner may do with one they are not in. */
    forges() {
      if (!state.mayFound || !state.install) return null;
      const counted = (n, one, more) => `${n} ${n === 1 ? one : more}`;
      // Many a forge has the name that another has too. Who is in it tells them apart.
      const inIt = ({ id, people }) => {
        const { members, names } = state.everyForge.find((one) => one.id === id).fields;
        const called = Object.keys(members).map((who) => names[who]).filter(Boolean).slice(0, 3);
        return called.length === people ? called.join(", ") : `${called.join(", ")}${called.length ? " and " : ""}${counted(people - called.length, called.length ? "more" : "person", called.length ? "more" : "people")}`;
      };
      return h("section", { "data-settings": "forges", "data-keep": "forges" }, h("h2", null, "Forges on this server"), h("div", { class: "manage-body" }, h("section", { class: "wide" },
        h("p", { class: "quiet" }, "What is in a forge's apps is for its own people to see. An owner of the server can delete a forge with all that is in it, and its people keep their other forges."),
        h("ul", null, forgesOn({ forges: state.everyForge }).map((one) => h("li", { class: "stack", "data-forge-row": one.id },
          h("div", { class: "row" },
            h("span", { class: "grow" }, one.name, h("span", { class: "quiet" }, `, ${inIt(one)}, ${counted(one.apps + one.away, "app", "apps")}`)),
            removals.button({ forge: one.id }, one.name)),
          removals.panel({ forge: one.id })))))));
    },
    section() {
      if (!state.mayFound || !state.install) return null;
      follow();
      const all = everyone();
      const isLast = all.filter((one) => one.owner).length < 2;
      return h("section", { "data-settings": "people", "data-keep": "people" }, h("h2", null, "People on this server"), h("div", { class: "manage-body" }, h("section", { class: "wide" },
        h("p", { class: "quiet" }, "Owners run this server together: each can make forges, say how people sign in, and make or remove other owners. If somebody has lost every device, make them a sign-in link. If a device of theirs was stolen, sign them out everywhere."),
        h("ul", null, all.map((one) => row(one, isLast))))));
    },
  };
}
