// A program somewhere else asked to work here as this person, and the door sent their browser to ask them (door/door.mjs). What it
// gets is the key that Settings makes for an agent of one's own, in the same list and ended there. The program itself is
// never given it.

/** `ui` is the shell's own. `askKey` and `giveKey` make a key as Settings does, and `address()` is where agents from outside come. */
export function lettingIn({ h, form, state, me, isAdmin, render, sleep, single, entrance, signUpCard, signInFirst, nowhereScreen, appsForKey, askKey, giveKey, dropKey, wideWords, currentForge, forgeOf, isHere, address }) {
  /** What is asked now: `{ asked, by, trouble, waits, went }`. `by` is who the door says it is, `{ name, to, local }`. */
  let now = null;

  /** The door is asked at the address that the server gives, and at none that a link could name. */
  async function door(said) {
    while (!address()) await sleep(100);
    const answer = await fetch(address().replace(/\/mcp\/?$/, "/authorize"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ asked: now.asked, ...said }) });
    if (answer.ok) return answer.json();
    throw { why: answer.status === 410 ? "This has run out, or the address is not whole. Go back to the program that sent you here and start again." : "Quicksilver did not take that. Go back to the program that sent you here and start again." };
  }

  function look(asked) {
    now = { asked };
    const mine = now;
    door({}).then((by) => { mine.by = by; }, (error) => { mine.trouble = error.why ?? "This server's address for agents does not answer. Load this page again in a moment."; }).then(render);
  }

  /** Take the answer to where the program waits for it. */
  function leave({ go }, yes) {
    now.went = { go, yes };
    location.href = go;
    render();
  }

  /** Wait until an admin said yes to a key for the whole forge. False once they said no, or whoever waits went elsewhere. */
  async function approved(id, forge, asked) {
    for (let asksThere = false; isHere(asked); await sleep(200)) {
      if (state.keys.find((key) => key.id === id)?.fields.approved_by) return true;
      const there = !!forgeOf(forge)?.fields.keys?.[id];
      if (asksThere && !there) return false;
      asksThere = there;
    }
    return false;
  }

  async function allow(forge, wide) {
    const { asked, by } = now;
    const name = by.name || by.to;
    // Who signed up on the way has a forge that is a moment old, and its first app is on its way.
    for (const end = Date.now() + 15_000; !wide && appsForKey(forgeOf(forge.id) ?? forge).length === 0 && Date.now() < end;) await sleep(200);
    forge = forgeOf(forge.id) ?? forge;
    const id = await askKey(forge, name, { wide, client: by.local ? "a device of yours" : by.to });
    try {
      if (wide) {
        now.waits = forge.id;
        render();
        if (!(await approved(id, forge.id, asked))) {
          if (isHere(asked)) throw { why: `An admin of ${forge.fields.title} said no.` };
          return;
        }
      }
      const { code } = await giveKey(forge, id, name, { wide, code: true });
      leave(await door({ allow: { code } }), true);
    } catch (error) {
      await dropKey(forge, id, wide).catch(() => {});
      throw error;
    } finally { if (now.waits) { now.waits = null; render(); } }
  }

  return function screen({ asked }) {
    if (now?.asked !== asked) look(asked);
    const { by, trouble, waits, went } = now;
    if (trouble) return single("Nothing was let in", trouble);
    if (!by) return single("One moment", "Finding out what wants to come in.");
    const who = by.name || by.to;
    if (went) return single(went.yes ? `${who} is let in` : `${who} was told no`, "You can close this page.", by.local && h("a", { class: "button", href: went.go }, `Back to ${who}`));
    if (state.forges.length === 0) return state.mayFound ? nowhereScreen() : entrance(
      state.maySignUp && signUpCard("Sign up", `Make a forge of your own: a place for your apps and the people who use them. Then you say whether ${who} may use it.`),
      signInFirst("Sign in", `Then you say whether ${who} may use your apps on ${location.host}.`));
    if (waits) return single("Waiting for an admin", `An admin of ${forgeOf(waits)?.fields.title ?? "the forge"} has to say yes, under Manage. Keep this page open: it goes on by itself.`);
    const here = currentForge({});
    return single(`Let ${who} in?`, by.local ? `A program on this device asked, which calls itself ${who}. Say no if you did not just have it connect.` : `The answer goes to ${by.to}. Say no if you did not just have it connect.`,
      form(({ forge, wide }) => allow(forgeOf(forge) ?? here, !!wide),
        state.forges.length > 1 ? h("label", null, "Forge", h("select", { name: "forge" }, state.forges.map((one) => h("option", { value: one.id, selected: one === here }, one.fields.title)))) : h("p", null, "Forge: ", h("strong", null, here.fields.title)),
        h("p", null, `It can use the apps that are in the forge now, as ${here.fields.names[me()]}, with your role and never more. You see it under Settings, “An agent of your own”, and take it back there.`),
        h("label", { class: "check" }, h("input", { type: "checkbox", name: "wide", value: "1" }),
          h("span", { class: "quiet" }, `The whole forge: it can ${wideWords("you", "you are")}.${state.forges.every(isAdmin) ? "" : " Where you are no admin, one has to say yes first."}`)),
        h("div", { class: "row" }, h("button", { class: "primary", "data-allow": "yes" }, "Let it in"),
          h("button", { type: "button", "data-allow": "no", onclick: () => door({ allow: false }).then((said) => leave(said, false), (error) => { now.trouble = error.why ?? "This server's address for agents does not answer."; render(); }) }, "No"))));
  };
}
