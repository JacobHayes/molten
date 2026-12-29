// Provider connections: the ways to reach a model that a person set up for a forge, and pays for.
//
// These are drawn by the shell and by no app's page, because a key is typed here. It is sealed in this browser to
// the runner's public key (`sealing.js`) and only the sealed text is sent. The key is in no record's settings, in
// nothing the shell keeps, and the field is emptied as it is read.
//
// What there is to connect, the runner says about itself: `Service('runner')` has the key that secrets are sealed
// to and the kinds of connection it knows, each with its fields. Everything read from a record is text and is
// shown as text.
import { connectionFor } from "./host.js";
import { CANNOT_SEAL, canSeal, seal } from "./sealing.js";

/** Where the well-known providers are, for the wire APIs that the runner says it speaks. */
// `own` is a provider that its wire API is named after: the runner knows where it is, so no address is sent or shown.
const PRESETS = [
  { id: "anthropic", title: "Anthropic", api: "anthropic-messages", own: true, model: "claude-sonnet-4-5" },
  { id: "openai", title: "OpenAI", api: "openai-responses", own: true, model: "gpt-5" },
  { id: "openrouter", title: "OpenRouter", api: "openai-completions", baseUrl: "https://openrouter.ai/api/v1", model: "anthropic/claude-sonnet-4.5" },
];
const LABELS = { api: "Wire API", baseUrl: "Base address", model: "Model", auth: "What the key is", maxTokens: "Most tokens of an answer", maxTurns: "Most requests in a run", decide: "Questions from apps are answered by", decideModel: "Model for questions from apps" };
/** What a field's values are called, where the value itself says little. A value that is not here is shown as it is. */
const VALUES = { decide: { "": "Automatic", openrouter: "A decision model, which says how sure it is", chat: "This chat model, which does not" } };
/** Who answers questions from apps, by name. One that did not come with Molten was added by whoever runs this install. */
const decider = (v) => VALUES.decide[v] ?? `${v} (added on this install)`;

/**
 * What a provider said when a connection was tried, in one sentence for a person. What it said itself is for
 * whoever wants to read it, behind a fold: it is the provider's own text, with its codes and ids.
 */
export function plainly(reason) {
  const said = String(reason ?? "");
  if (said === "") return "The provider did not answer.";
  if (/\b(401|403)\b|unauthori[sz]ed|forbidden|authenticat|invalid[ _-]?(x-)?api[ _-]?key|incorrect api key|permission/i.test(said)) return "The provider did not accept the key.";
  if (/not signed in|sign[- ]?in|log ?in|credentials/i.test(said)) return "It is not signed in, so it cannot be used.";
  if (/\b(402|429)\b|quota|credit|billing|rate.?limit|too many requests|insufficient/i.test(said)) return "The provider says this account is over its limit or out of credit.";
  if (/^there is no |not an address|ENOTFOUND|EAI_AGAIN|getaddrinfo|on this machine or its network|not allowed/i.test(said)) return "The provider's address could not be reached.";
  if (/\b404\b|model.{0,40}(not found|does not exist|unknown)|no such model|not found/i.test(said)) return "The provider does not know this model, or is not at this address.";
  if (/timed? ?out|ECONN|ETIMEDOUT|fetch failed|socket|network|abort/i.test(said)) return "The provider did not answer in time.";
  if (/\b5\d\d\b|overloaded|unavailable/i.test(said)) return "The provider is having trouble right now. Try again in a while.";
  return "It did not work when it was tried.";
}

const read = (text, otherwise) => {
  try { return JSON.parse(text) ?? otherwise; } catch { return otherwise; }
};
/** Some things by name, as a sentence lists them: "a, b and c". */
const listed = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const label = (name) => LABELS[name] ?? name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());

/** What a person typed for a field, as the kind takes it: a list or an object as JSON, a count as a number. */
function valueOf(name, typed) {
  const text = typed.trim();
  if (/^[[{]/.test(text)) {
    try { return JSON.parse(text); } catch { throw { why: `${label(name)} is not JSON.` }; }
  }
  return /^\d{1,9}$/.test(text) && /^max/.test(name) ? Number(text) : text;
}

/** The kinds of connection the runner knows, as it announced them: `[{ kind, title, fields, secret, note, onHost }]`. */
export function kindsOf(service) {
  const said = read(service?.fields?.kinds, []);
  return (Array.isArray(said) ? said : []).filter((k) => k && typeof k.kind === "string")
    .map((k) => ({ ...k, title: String(k.title ?? k.kind), note: String(k.note ?? ""), fields: (Array.isArray(k.fields) ? k.fields : []).filter((f) => f && typeof f.name === "string") }));
}

/** The connections of a forge that this person may see: their own, and those that somebody lends the forge. */
const liveIn = (state, forge) => state.connections.filter((c) => c.fields.status === "Live" && c.fields.forge === forge.id);

function field(ui, f, { required = f.required === true } = {}) {
  const { h } = ui;
  const values = Array.isArray(f.values) ? f.values.map(String) : null;
  const control = values
    ? h("select", { name: f.name, required }, !required && h("option", { value: "" }, VALUES[f.name]?.[""] ?? "As the runner has it"), values.map((v) => h("option", { value: v }, VALUES[f.name]?.[v] ?? v)))
    : h("input", { name: f.name, required, maxlength: 600, autocapitalize: "none", autocomplete: "off", spellcheck: "false", placeholder: f.name === "baseUrl" ? "https://…/v1" : null });
  // What a field is for is said under it, and is not part of its name.
  return h("div", { class: "field" }, h("label", null, label(f.name), control), f.description && h("p", { class: "hint" }, String(f.description)));
}

/** The form for a model reached over the network with a key of the person's own. */
function byApi(ui, forge, kind, service) {
  const { h, form, state } = ui;
  const named = Object.fromEntries(kind.fields.map((f) => [f.name, f]));
  const wires = Array.isArray(named.api?.values) ? named.api.values.map(String) : [];
  const presets = PRESETS.filter((p) => wires.includes(p.api));
  const more = kind.fields.filter((f) => !["api", "baseUrl", "model"].includes(f.name));
  // A provider with a name is what most people have, so one is picked to begin with. How it is spoken to and
  // where it is are only asked of whoever picks "Another".
  // The one to begin with is a provider the runner knows the address of, so that nothing but a key is asked.
  const picked = state.shown.preset === "" ? null : presets.find((p) => p.id === state.shown.preset) ?? presets.find((p) => p.own) ?? null;
  const address = (value) => named.baseUrl && h("div", { class: "field" }, h("label", null, label("baseUrl"),
    h("input", { name: "baseUrl", value, maxlength: 600, autocapitalize: "none", autocomplete: "off", spellcheck: "false", placeholder: "https://…/v1" })));
  return form(async (said, el) => {
    // The key is read from the field and nowhere else, and the field is empty from then on, whatever comes next.
    const key = el.elements.secret?.value ?? "";
    if (el.elements.secret) el.elements.secret.value = "";
    if (key !== "" && !canSeal()) throw { why: CANNOT_SEAL };
    const settings = {};
    for (const f of kind.fields) if ((said[f.name] ?? "").trim() !== "") settings[f.name] = valueOf(f.name, said[f.name]);
    const id = ui.sys.newId();
    const sealed = key === "" ? "" : await seal(JSON.parse(service.fields.sealing_key), key, id);
    await ui.sys.move("Connection", id, "add", { forge: forge.id, title: said.title.trim(), settings: JSON.stringify(settings), sealed });
    // The next one starts as this form does for anybody.
    delete state.shown.preset;
  },
  !canSeal() && kind.secret !== "none" && h("p", { class: "note", "data-cannot-seal": true }, CANNOT_SEAL),
  presets.length > 0 && h("label", null, "Provider", h("select", { name: "preset", onchange: (e) => { state.shown.preset = e.target.value; ui.render(); } },
    presets.map((p) => h("option", { value: p.id, selected: p === picked }, p.title)), h("option", { value: "", selected: !picked }, "Another"))),
  h("label", null, "What to call it", h("input", { name: "title", required: true, maxlength: 60, value: picked?.title ?? "" })),
  picked ? h("input", { type: "hidden", name: "api", value: picked.api }) : named.api && field(ui, { ...named.api, description: null }, { required: true }),
  picked ? !picked.own && address(picked.baseUrl) : address(""),
  named.model && h("div", { class: "field" }, h("label", null, label("model"),
    h("input", { name: "model", required: true, maxlength: 600, autocapitalize: "none", autocomplete: "off", spellcheck: "false", placeholder: picked?.model ?? null })),
    h("p", { class: "hint" }, picked ? `The model's id at ${picked.title}. Once it is connected, the ones your key may use are listed to pick from.` : "The model's id at the provider.")),
  kind.secret !== "none" && h("div", { class: "field" },
    h("label", null, "Key", h("input", { name: "secret", type: "password", required: kind.secret === "required", maxlength: 4000, autocomplete: "off", "data-1p-ignore": true, "data-lpignore": "true" })),
    h("p", { class: "hint" }, "Sealed in this browser for the runner alone. Molten keeps no copy that it could read back to you.")),
  more.length > 0 && h("details", { class: "more" }, h("summary", null, "More settings"), h("div", { class: "fields" }, more.map((f) => field(ui, f, { required: false })))),
  h("button", { class: "primary" }, "Connect"));
}

/** The form for a kind that runs a program on the machine Molten runs on. Only the install's owner has it. */
function onHost(ui, forge, kind) {
  const { h, form } = ui;
  return form(async (said) => {
    const settings = {};
    for (const f of kind.fields) if ((said[f.name] ?? "").trim() !== "") settings[f.name] = valueOf(f.name, said[f.name]);
    await ui.sys.move("Connection", ui.sys.newId(), "add_on_host", { forge: forge.id, kind: kind.kind, title: said.title.trim(), settings: JSON.stringify(settings), sealed: "" });
  },
  h("p", { class: "note", "data-host-note": kind.kind }, "This runs on the machine Molten runs on, with that machine's own sign-in, not with a key of yours. ", kind.note),
  h("label", null, "What to call it", h("input", { name: "title", required: true, maxlength: 60, value: kind.title })),
  kind.fields.map((f) => field(ui, f)),
  h("button", { class: "primary" }, "Connect"));
}

function connectionRow(ui, c, kinds, running) {
  const { h, attempt, sys } = ui;
  const settings = read(c.fields.settings, {});
  const checked = read(c.fields.checked, null);
  const offered = (Array.isArray(checked?.models) ? checked.models : []).filter((m) => m && typeof m.id === "string");
  const model = String(settings.model ?? checked?.model ?? "");
  const found = !checked ? "wait" : checked.ok ? "ok" : "no";
  const title = c.fields.title;
  // Who answers the short typed questions that apps ask (docs/decide.md), where this kind of connection lets one say.
  const decides = kinds.find((k) => k.kind === c.fields.kind)?.fields.find((f) => f.name === "decide" && Array.isArray(f.values));
  const change = (said) => attempt(() => sys.move("Connection", c.id, "set", { title, settings: JSON.stringify(Object.fromEntries(Object.entries({ ...settings, ...said }).filter(([, v]) => v !== ""))) }));
  return h("li", { class: "stack", "data-connection": c.id, "data-checked": found, "data-lent": c.fields.lent },
    h("div", { class: "row" },
      h("strong", { class: "grow" }, title),
      h("span", { class: "badge" }, kinds.find((k) => k.kind === c.fields.kind)?.title ?? c.fields.kind),
      found === "ok" ? h("span", { class: "badge good" }, "Works") : found === "no" ? h("span", { class: "badge bad" }, "Does not work") : h("span", { class: "badge ring" }, running ? "Being tried" : "Not tried")),
    // One sentence a person can act on. What the provider itself said is its own text, and is behind a fold.
    found === "no" && h("div", { class: "field", "data-check-failed": true },
      // What is about the provider account (out of credit, the key refused, asked too often) the runner says in
      // the one sentence that a run and a decide call say it in.
      h("p", { class: "error", "data-check-kind": typeof checked.code === "string" && checked.code ? checked.code : null }, typeof checked.plain === "string" && checked.plain ? checked.plain.slice(0, 200) : plainly(checked.reason)),
      checked.reason && h("details", { class: "more", "data-fold": `said-${c.id}` }, h("summary", null, "What it said"), h("p", { class: "snippet said" }, String(checked.reason).slice(0, 2000)))),
    h("div", { class: "row" },
      offered.length > 0
        ? h("label", { class: "grow" }, "Model", h("select", { "aria-label": `Model of ${title}`, onchange: (e) => attempt(() => sys.move("Connection", c.id, "set", { title, settings: JSON.stringify({ ...settings, model: e.target.value }) })) },
          !offered.some((m) => m.id === model) && h("option", { value: model, selected: true }, model || "None picked"),
          offered.map((m) => h("option", { value: m.id, selected: m.id === model }, String(m.name ?? m.id)))))
        // No list to pick from, because the provider gave none or never answered: the name is typed, and can be put right.
        : h("label", { class: "grow" }, "Model", h("input", { "aria-label": `Model of ${title}`, value: model, maxlength: 120, autocapitalize: "none", autocomplete: "off", spellcheck: "false", onchange: (e) => change({ model: e.target.value.trim() }) })),
      // Changing a setting has the runner try the connection again, and so does asking for just that.
      found === "no" && h("button", { type: "button", "aria-label": `Try ${title} again`, onclick: () => change({}) }, "Try again"),
      h("button", { class: "plain", "aria-label": `Remove ${title}`, onclick: (e) => confirm(`Remove ${title}? Runs that it paid for will need another connection.`) && attempt(() => sys.move("Connection", c.id, "remove"), e.target) }, "Remove")),
    decides && h("details", { class: "more", "data-decide": c.id }, h("summary", null, "Questions from apps"),
      h("div", { class: "fields" },
        h("div", { class: "field" }, h("label", null, label("decide"),
          h("select", { "aria-label": `${label("decide")} with ${title}`, onchange: (e) => change({ decide: e.target.value }) },
            h("option", { value: "", selected: !settings.decide }, VALUES.decide[""]),
            decides.values.map(String).map((v) => h("option", { value: v, selected: v === settings.decide }, decider(v))))),
          decides.description && h("p", { class: "hint" }, String(decides.description))),
        h("div", { class: "field" }, h("label", null, label("decideModel"),
          h("input", { "aria-label": `${label("decideModel")} with ${title}`, value: String(settings.decideModel ?? ""), maxlength: 120, autocapitalize: "none", autocomplete: "off", spellcheck: "false", placeholder: "liquid/d1.3", onchange: (e) => change({ decideModel: e.target.value.trim() }) }))))),
    h("label", { class: "check" },
      h("input", { type: "checkbox", checked: c.fields.lent, "aria-label": `Let this forge use ${title}`, onchange: (e) => attempt(() => sys.move("Connection", c.id, "lend", { lent: e.target.checked })) }),
      h("span", null, "Let this forge use it. ", h("span", { class: "quiet" }, "Once an admin picks it for the forge, the runs of people here who have no connection of their own are paid by you."))));
}

/** The line that says what would pay for this person's next run here, by the rule the runner picks with. */
function paysLine(ui, forge) {
  const { h, state, me } = ui;
  const pays = connectionFor(state.connections, forge, me());
  if (!pays) {
    return h("p", { class: "pays", "data-pays": "" }, h("span", { class: "badge warn" }, "No model connected"),
      h("span", null, "A run you ask for here has nothing to pay for it. Connect a model below, or ask an admin to share one with this forge."));
  }
  const own = pays.fields.owner === me();
  const model = own ? read(pays.fields.settings, {}).model : read(pays.fields.checked, {})?.model;
  const whose = own ? ", a connection of your own" : `, which ${forge.fields.names[pays.fields.owner] ?? "somebody"} shares with this forge`;
  // The runner picks this one whether it works or not, so one that was tried and failed is said to be that.
  const tried = read(pays.fields.checked, null);
  if (tried?.ok === false) {
    const why = typeof tried.plain === "string" && tried.plain ? tried.plain.slice(0, 200) : "";
    return h("p", { class: "pays", "data-pays": pays.id, "data-pays-own": own, "data-pays-broken": true },
      h("span", { class: "badge bad" }, "Does not work"),
      h("span", null, "Your next run here would use ", h("strong", null, pays.fields.title), whose, why ? `, and it did not work when it was tried: ${why} ` : ", and it did not work when it was tried. ",
        own ? "Put it right below and try it again, or connect another." : "Connect a model of your own below, or ask its owner to look at it."));
  }
  return h("p", { class: "pays", "data-pays": pays.id, "data-pays-own": own },
    h("span", { class: "badge good" }, "Connected"),
    h("span", null, "Your next run here is paid by ", h("strong", null, pays.fields.title), whose, model ? ` (${model}).` : "."));
}

/** Everything about provider connections in one forge, for whoever is looking. */
export function models(ui, forge) {
  const { h, state, me, attempt, sys } = ui;
  const service = state.service;
  const running = !!service?.fields?.sealing_key;
  const kinds = kindsOf(service);
  const live = liveIn(state, forge);
  const mine = live.filter((c) => c.fields.owner === me()).sort((a, b) => a.fields.created - b.fields.created);
  const lent = live.filter((c) => c.fields.lent);
  const shared = lent.find((c) => c.id === forge.fields.connection) ?? null;
  const from = (c) => (c.fields.owner === me() ? "yours" : `from ${forge.fields.names[c.fields.owner] ?? "somebody who left"}`);

  // The kinds that run on the host are the install's owner's to add, and only those that the runner has on.
  const offered = running ? kinds.filter((k) => !k.onHost || state.mayFound) : [];
  const hosted = kinds.filter((k) => k.onHost);
  const kind = offered.find((k) => k.kind === state.shown.kind) ?? offered.find((k) => k.kind === "native") ?? offered[0];
  const preferred = forge.fields.prefers?.[me()] ?? "";
  const choices = [...mine, ...(shared && shared.fields.owner !== me() ? [shared] : [])];

  return [
    paysLine(ui, forge),
    h("div", { class: "manage-body" },
      h("section", { class: "wide", "data-models": "mine", "data-keep": "models-mine" }, h("h3", null, "Your connections"),
        mine.length === 0 ? h("p", { class: "quiet" }, "You have set up no connection for this forge.") : h("ul", null, mine.map((c) => connectionRow(ui, c, kinds, running))),
        (choices.length > 1 || preferred !== "") && h("label", null, "For your own runs here",
          h("select", { "data-prefer": true, onchange: (e) => attempt(() => sys.move("Forge", forge.id, "prefer", { connection: e.target.value })) },
            h("option", { value: "", selected: !choices.some((c) => c.id === preferred) }, "No preference: your oldest, or else the forge's"),
            choices.map((c) => h("option", { value: c.id, selected: c.id === preferred }, `${c.fields.title} (${c.fields.owner === me() ? "yours" : "the forge's"})`))))),

      h("section", { "data-models": "add", "data-keep": "models-add" }, h("h3", null, "Connect a model"),
        !running && h("p", { class: "note", "data-runner": "down" }, "The runner is not running, so nothing can be connected or tried now. Start it, and this fills in by itself."),
        running && offered.length === 0 && h("p", { class: "quiet" }, "The runner offers no kind of connection that you can add."),
        offered.length > 1 && h("div", { class: "field" }, h("span", { class: "label", id: "kind-label" }, "Kind"),
          h("div", { class: "segments wrap", role: "group", "aria-labelledby": "kind-label" },
            offered.map((k) => h("button", { type: "button", "aria-pressed": String(k === kind), onclick: () => { state.shown.kind = k.kind; ui.render(); } }, k.title)))),
        kind && (kind.onHost ? onHost(ui, forge, kind) : byApi(ui, forge, kind, service)),
        // The kinds that run a program on the machine itself are not in the list above for anybody but the owner.
        running && !state.mayFound && hosted.length > 0 && h("p", { class: "hint", "data-host-why": true },
          `${listed(hosted.map((k) => k.title))} ${hosted.length > 1 ? "are" : "is"} not offered to you: ${hosted.length > 1 ? "they run" : "it runs"} on the machine Molten runs on, signed in as whoever owns this install, so only the owner connects ${hosted.length > 1 ? "them" : "it"}. The owner can connect one and share it with this forge.`)),

      h("section", { "data-models": "shared", "data-keep": "models-shared" }, h("h3", null, "Shared with this forge"),
        h("p", { "data-shared": shared?.id ?? "" }, shared ? [h("strong", null, shared.fields.title), `, ${from(shared)}.`] : "Nothing is shared here."),
        h("p", { class: "quiet" }, "A shared connection pays for everyone here who has none of their own. Its owner lends it, and an admin picks it."),
        forge.fields.connection && !shared && h("p", { class: "quiet" }, "The one that was picked is lent no more."),
        ui.isAdmin(forge) && h("label", null, "The forge's shared connection",
          h("select", { "data-share-pick": true, onchange: (e) => attempt(() => sys.move("Forge", forge.id, "use_connection", { connection: e.target.value })) },
            h("option", { value: "", selected: !shared }, "None"),
            lent.map((c) => h("option", { value: c.id, selected: c.id === shared?.id }, `${c.fields.title} (${from(c)})`)))),
        ui.isAdmin(forge) && lent.length === 0 && h("p", { class: "quiet" }, "Nobody lends one yet. Whoever owns a connection ticks “Let this forge use it”."))),
  ];
}
