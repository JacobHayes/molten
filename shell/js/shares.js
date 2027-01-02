// Apps that are shared with people outside their forge (docs/sharing.md): the screen an admin shares one on, and what
// somebody has whom one is shared with, which for a person in no forge is all there is.
//
// Who gets in is a record of Quicksilver's own, `Share` with the id `<forge>.<app>`, which the gateway and the node read
// by themselves. A person reads of it what is theirs to know: a guest the app and who shared it, the forge's people who
// the guests are, and its admins the links too.
import { shareOf } from "../../system/address.mjs";
import { icon } from "./icons.js";

/** `ui` is the shell's own. */
export function sharing({ h, attempt, form, state, me, isAdmin, titled, render, getSys, go, route, forgeOf, linkField, copyButton, picture, dayOf, worded, single, mark, barOf, chatSlot, toast, nameField, orSignIn, ways, keepIn, otherDevice, signOutWords, session, host, AFTER, mayBuild, mayFound, ask, frames, mount }) {
  const recordOf = (forge, app) => state.shares.find((row) => row.id === shareOf(forge, app));
  /** What is shared with this person: what they read the sharer's name of without being in the forge. */
  const mine = () => state.shares.filter(({ fields }) => fields.by !== undefined && !forgeOf(fields.forge)).map(({ id, fields }) => ({ id, ...fields })).sort((a, b) => called(a).localeCompare(called(b)));
  const called = (one) => one.title || worded(one.app);
  const linkTo = (one) => `#/f/${one.forge}/${one.app}`;
  const move = (forge, app, name, input) => getSys().move("Share", shareOf(forge, app), name, input);

  let follows = false;
  let was = null; // whether this person had an app that they have no more
  /** Read them, once anything needs them. */
  function follow() {
    if (follows || !getSys()) return;
    follows = true;
    const known = () => { if (!state.sharesKnown) { state.sharesKnown = true; render(); } };
    setTimeout(known, 5000); // something that does not answer keeps no screen away
    getSys().watch("Share", (rows) => {
      const before = mine();
      state.shares = rows.filter((row) => !row.pending && row.fields);
      // What was open of an app that came or went is asked for again, as who they are in it now.
      for (const one of before) if (!mine().some((now) => now.id === one.id)) { was = called(one); host.refresh(one.forge); }
      if (!was && rows.some((row) => row.fields && row.fields.forge === undefined && row.fields.names === undefined)) was = "";
      known();
      render();
    });
    getSys().watch("Person", (rows) => {
      state.name = rows.find((row) => row.id === me())?.fields?.name ?? "";
      render();
    });
  }

  // ---- For whoever shares one

  /** Have the app shared, which its first link does, and wait until it can be said with whom. */
  async function opened(forge, app) {
    const by = forge.fields.names[me()];
    if (recordOf(forge.id, app)?.fields.by === by) return;
    await getSys().move("Forge", forge.id, "share_app", { app });
    for (let i = 0; i < 100 && recordOf(forge.id, app)?.fields.by !== by; i++) await new Promise((done) => setTimeout(done, 50));
  }

  function screen(forge, app) {
    const title = titled(forge, app);
    const { apps, for_guests: made = [] } = forge.fields;
    const { people = {}, names = {}, links = {} } = recordOf(forge.id, app)?.fields ?? {};
    const here = (code) => `${location.origin}${location.pathname}#share=${forge.id}.${app}.${code}`;
    const sorted = (all) => Object.entries(all).sort(([, a], [, b]) => a.localeCompare(b));
    // Whoever this forge shares another app with is known here, and needs no link.
    const others = sorted(Object.fromEntries(state.shares.filter((row) => row.fields.forge === forge.id).flatMap((row) => Object.entries(row.fields.names ?? {})).filter(([id]) => !people[id] && !forge.fields.members[id])));
    const given = links[state.shown.share];
    const body = !apps.includes(app) ? h("p", { class: "quiet" }, "This app is not in use in this forge.")
      : !made.includes(app) ? h("section", { "data-share": "unmade" }, h("h3", null, "Not made for guests yet"),
        h("p", null, `${title} has no rules for guests, so nobody outside ${forge.fields.title} can be let in: it does not say yet what they would see.`),
        mayBuild(forge) ? h("div", { class: "row" }, h("button", { type: "button", class: "primary", onclick: () => ask(forge, `Let guests from outside the forge use ${title}. They should see `) }, "Ask the agent to add them")) : h("p", { class: "quiet" }, "An agent that builds here can add them."))
      : [
        h("section", { "data-share": "offer", "data-keep": "share-offer" }, h("h3", null, "Share it with somebody"),
          h("p", { class: "hint" }, `They open ${title} as a guest and see what its own rules give to guests, and nothing else of ${forge.fields.title}: no other app, no people, no chats.`),
          form(async ({ whom }) => {
            const code = getSys().newId();
            await opened(forge, app);
            await move(forge.id, app, "offer", { code, whom: whom.trim() });
            state.shown.share = code;
          }, h("div", { class: "row" }, h("label", { class: "grow" }, "Who it is for", h("input", { name: "whom", maxlength: 40, autocomplete: "off", placeholder: "Mia" })), h("button", { class: "primary" }, "Make a link"))),
          given && [h("p", { class: "quiet" }, `Send ${given.whom || "them"} this. It lets one person in, within a week.`), linkField(here(state.shown.share)),
            h("details", { class: "more" }, h("summary", null, "Show it as a QR code"), picture(here(state.shown.share), "The link to the app, as a QR code"))],
          others.length > 0 && [h("h4", { class: "label" }, "Guests of other apps here"),
            h("ul", null, others.map(([id, name]) => h("li", { "data-known-guest": id }, h("span", { class: "grow" }, name),
              h("button", { type: "button", "aria-label": `Share ${title} with ${name}`, onclick: (e) => attempt(() => opened(forge, app).then(() => move(forge.id, app, "let_in", { who: id, name })), e.target) }, "Share with them"))))]),
        h("section", { "data-share": "people" }, h("h3", null, "Who has it"),
          h("p", { class: "quiet" }, `Everyone in ${forge.fields.title}, and:`),
          Object.keys(people).length + Object.keys(links).length === 0 && h("p", { class: "quiet" }, "Nobody else yet."),
          h("ul", null,
            sorted(names).map(([id, name]) => h("li", { "data-guest": id }, h("span", { class: "grow" }, name, forge.fields.members[id] && h("span", { class: "quiet" }, ", also in this forge")),
              h("button", { type: "button", class: "plain", "aria-label": `Stop sharing with ${name}`, onclick: (e) => confirm(`Stop sharing ${title} with ${name}? It closes for them at once.`) && attempt(() => move(forge.id, app, "remove", { who: id }), e.target) }, "Remove"))),
            Object.entries(links).sort(([, a], [, b]) => String(a.expires).localeCompare(String(b.expires), "en", { numeric: true })).map(([code, link]) => h("li", { class: "stack", "data-share-link": link.whom },
              h("span", null, link.whom ? `Link for ${link.whom}` : "Open link", dayOf(link.expires) && h("span", { class: "quiet" }, `, until ${dayOf(link.expires)}`)),
              h("div", { class: "row wraps" }, copyButton(here(code), "Copy link"),
                h("button", { type: "button", class: "plain", onclick: (e) => attempt(() => move(forge.id, app, "take_back", { code }), e.target) }, "Take back")))))),
      ];
    return [barOf(forge, `Share ${title}`), h("main", { class: "home", "data-screen": "share", "data-shared-app": app }, h("div", { class: "manage-body" }, body)), chatSlot(forge), toast()];
  }

  // ---- For whoever it is shared with

  /** Who opened such a link says what to be called, and has the app. */
  function arrival(r) {
    return single(`${worded(r.app)} is shared with you`, "Say what to call you there. No account is needed.", form(async ({ name, tailscale }) => {
      state.arriving = true;
      try {
        await move(r.forge, r.app, "accept", { code: r.code, name }).catch((error) => {
          throw { why: `${error?.status === 404 ? "This link leads to nothing that is shared." : error?.why ?? "That did not work."} It may have been used, taken back, or be older than a week. Ask whoever sent it for a new link.` };
        });
        // Nobody of the forge tells them their own name, so they keep it.
        state.name = name;
        await getSys().move("Person", me(), "call_me", { name }).catch(() => {});
        await ways.keep(tailscale);
        sessionStorage.removeItem(AFTER);
        go(linkTo(r));
      } finally {
        state.arriving = false;
      }
    }, nameField(), ways.box(), h("button", { class: "primary" }, "Open it")), orSignIn("I am known here already"));
  }

  /** The apps that are shared with them, and by whom. */
  const withMe = () => h("section", { "data-shared-with-me": true }, h("h2", null, "Shared with you"), h("div", { class: "grid apps" }, mine().map((one) => {
    const waits = state.badges.get(`${one.forge}/${one.app}`) ?? 0;
    return h("article", { class: "tile app card", "data-shared-app": one.app },
      h("h3", null, called(one), waits > 0 && h("span", { class: "count", "data-badge": waits, "aria-label": `${waits} waiting` }, String(waits))),
      h("p", { class: "quiet" }, `From ${one.by}`),
      one.ready ? h("div", { class: "pages" }, h("a", { class: "button whole", href: linkTo(one) }, "Open")) : h("p", { class: "quiet" }, "Closed for now."));
  })));

  /** The menu of somebody who is in no forge, or is in an app that is not of one of theirs. */
  function menu(one) {
    const name = state.name || "You";
    return h("details", { class: "menu in-app" },
      h("summary", { class: "button", "aria-label": "You" }, h("span", { class: "face" }, name.slice(0, 1).toUpperCase()), h("span", { class: "me-name" }, name)),
      h("div", { class: "sheet", "data-keep": "menu" },
        state.notice && h("p", { class: "error in-sheet", role: "alert" }, state.notice),
        form(({ name: next }) => Promise.all([getSys().move("Person", me(), "call_me", { name: next }), ...mine().map((each) => move(each.forge, each.app, "rename", { name: next }))]),
          h("div", { class: "row" }, h("label", { class: "grow" }, "Your name", h("input", { name: "name", required: true, maxlength: 40, value: state.name })), h("button", null, "Save"))),
        otherDevice(),
        ways.needed() && ways.add(),
        mayFound() && h("a", { class: "button", href: "#/new" }, "Add a forge"),
        one && h("button", { type: "button", class: "plain", onclick: (e) => confirm(`Leave ${called(one)}? You will need a new link to come back.`) && attempt(() => move(one.forge, one.app, "leave").then(() => go("#/")), e.target) }, `Leave ${called(one)}`),
        h("button", { type: "button", class: "plain", onclick: () => confirm(signOutWords()) && session.leave() }, "Sign out")));
  }

  /** The home of somebody who is in no forge and has an app that is shared with them. */
  const home = () => [
    h("header", { class: "bar" }, mark(), h("span", { class: "grow" }), menu()),
    h("main", { class: "home", "data-guest-home": true }, keepIn(), withMe()),
    toast(),
  ];

  function appScreen(one, r, known) {
    const pages = (known?.pages ?? []).filter((p) => p.kind === "page");
    const tabs = [known?.main > 0 && { name: null, title: "Main" }, ...pages.map((p) => ({ name: p.name, title: p.title || worded(p.name) }))].filter(Boolean);
    const version = r.page ? pages.find((p) => p.name === r.page)?.version : known?.main;
    const gone = !one.ready ? "This app is closed for now." : !known || known.coming ? "Opening…" : !version ? "This app has no such page." : null;
    const stage = h("main", { class: "stage", "data-guest-app": one.app }, gone && h("p", { class: "frame-gone" }, gone),
      frames(`shared:${one.forge}`, gone ? [] : [{
        key: `${one.app}|${r.page ?? ""}|${version}`,
        make: () => h("div", { class: "stage", style: "flex:1;display:flex" }),
        mount: (el) => mount(el, one, r.page),
      }]));
    return [
      h("header", { class: "bar" }, h("a", { class: "button plain icon-button", href: "#/", "aria-label": "Home", title: "Home" }, icon("home")), h("h1", null, called(one)),
        h("nav", { class: "tabs grow" }, tabs.length > 1 && tabs.map((t) => h("a", { href: `${linkTo(one)}${t.name ? `/${t.name}` : ""}`, "aria-current": (t.name ?? undefined) === r.page ? "page" : null }, t.title))), menu(one)),
      keepIn(),
      stage,
      // Where somebody of the forge has the chat bar.
      h("p", { class: "guest-note", "data-guest-note": true }, `Shared with you by ${one.by}. You are a guest here, so there is no agent to chat with.`),
      toast(),
    ];
  }

  return {
    follow, mine, screen, arrival, withMe, home, appScreen, titled: called, link: linkTo,
    /** What is shared with this person at an address, if it is of an app that is. */
    at: (r) => (r.screen === "app" && mine().find((one) => one.forge === r.forge && one.app === r.app)) || null,
    /** The way to the share screen, for an admin. */
    button: (forge, app) => isAdmin(forge) && h("a", { class: "button plain", "data-share-way": app, "aria-label": `Share ${titled(forge, app)}`, href: `#/f/${forge.id}/-/share/${app}` }, "Share"),
    /** An app's guests, as its page is told them. */
    guestsIn(forge, app) {
      const { people = {}, names = {} } = recordOf(forge, app)?.fields ?? {};
      return Object.fromEntries(Object.keys(people).map((id) => [id, { name: names[id], role: people[id] }]));
    },
    /** The screen of somebody who had an app and has none now. Nothing for anybody else. */
    wasOut() {
      if (was === null || state.forges.length > 0) return null;
      const said = single(was ? `${was} is no longer shared with you` : "Nothing is shared with you now", "To have it again, ask whoever shared it for a new link.", mayFound() && h("a", { class: "button", href: "#/new" }, "Add a forge"));
      said[1].dataset.nowhere = "unshared";
      return said;
    },
  };
}
