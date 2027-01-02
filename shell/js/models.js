// Provider connections: the ways to reach a model that a person set up for a forge, and pays for.
//
// These are drawn by the shell and by no app's page, because a key is typed here. It is sealed in this browser to
// the node's public key (`sealing.js`) and only the sealed text is sent. The key is in no record's settings, in
// nothing the shell keeps, and the field is emptied as it is read.
//
// What there is to connect, the runner says about itself: `Service('runner')` has the key that secrets are sealed
// to and the kinds of connection it knows, each with its fields. Everything read from a record is text and is
// shown as text.
import { connectionFor } from "./host.js";
import { PROVIDERS } from "./providers.js";
import { pinOf, sealedFor } from "../../system/keys.mjs";
import { providerOf } from "../../system/address.mjs";
import { seal } from "./sealing.js";

const LABELS = { api: "It speaks", baseUrl: "Address", model: "Model", maxTokens: "Most tokens of an answer", maxTurns: "Most requests in a run", decide: "Questions from apps are answered by", decideModel: "Model for questions from apps" };
/** What a field's values are called, where the value itself says little. A value that is not here is shown as it is. */
const VALUES = {
  api: { "openai-completions": "As OpenAI does (chat completions)", "openai-responses": "As OpenAI does (responses)", "anthropic-messages": "As Anthropic does (messages)" },
  decide: { "": "Automatic", openrouter: "A decision model, which says how sure it is", chat: "This chat model, which does not" },
};
/** Who answers questions from apps, by name. One that did not come with Quicksilver was added by whoever runs this server. */
const decider = (v) => VALUES.decide[v] ?? `${v} (added on this server)`;

/**
 * What a provider said when a connection was tried, in one sentence for a person. What it said itself is for
 * whoever wants to read it, behind a fold: it is the provider's own text, with its codes and ids.
 */
export function plainly(reason) {
  const said = String(reason ?? "");
  if (said === "") return "The provider did not answer.";
  if (/\b(401|403)\b|unauthori[sz]ed|forbidden|authenticat|invalid[ _-]?(x-)?api[ _-]?key|incorrect api key|permission/i.test(said)) return "The provider did not accept the key.";
  if (/subscription_sharing_usage/i.test(said)) return "The ChatGPT plan has reached its limit for now.";
  if (/entered again/.test(said)) return "The key was sealed for another server or in another way. Connect it again with the key.";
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
const label = (name) => LABELS[name] ?? name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());

/** The sorts of file that a model may take as they are, and what becomes of one that it does not. */
const SORTS = [
  { sort: "image", title: "Pictures", else: "left out" },
  { sort: "pdf", title: "PDFs", else: "as their text" },
  { sort: "office", title: "Office documents", else: "as their text" },
  { sort: "audio", title: "Sound", else: "left out" },
  { sort: "video", title: "Video", else: "left out" },
];
/** Who says whether a model takes a sort of file (`by`, from runner/harness/takes.mjs), as the end of a sentence. */
const SAID_BY = { provider: "the provider says so", table: "from what is known of this kind of connection", refused: "it turned one down", owner: "you say so" };

/** What a person typed for a field, as the kind takes it: a list or an object as JSON, a count as a number. */
function valueOf(name, typed) {
  const text = typed.trim();
  if (/^[[{]/.test(text)) {
    try { return JSON.parse(text); } catch { throw { why: `${label(name)} is not JSON.` }; }
  }
  if (name === "args") return text.split(/\s+/);
  return /^\d{1,9}$/.test(text) && /^max/.test(name) ? Number(text) : text;
}

/** The kinds of connection the runner knows, as it announced them: `[{ kind, title, fields, secret, note }]`. */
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

const PLAN = "openai-chatgpt";
/** Whether a connection is paid for with a subscription that its owner signs in to. */
const isPlan = (c) => read(c.fields.settings, {}).auth === PLAN;
/** One that its owner has never been signed in to yet: it is still being made, and pays for nothing. */
const isDraft = (c) => (c.fields.signing ?? "settled") !== "settled" && !c.fields.checked;
/** A link out of Quicksilver, in a tab of its own. An address that is none is only shown. */
const wayOut = (h, href, props, ...kids) => (/^https?:\/\//.test(href) ? h("a", { ...props, href, target: "_blank", rel: "noopener noreferrer" }, kids) : h("span", null, kids));

/** The form for a model reached over the network with a key of the person's own. */
function byKey(ui, forge, kind, service) {
  const { h, form, state } = ui;
  const named = Object.fromEntries(kind.fields.map((f) => [f.name, f]));
  const wires = Array.isArray(named.api?.values) ? named.api.values.map(String) : [];
  const known = PROVIDERS.filter((p) => wires.includes(p.api));
  const custom = state.shown.provider === "custom";
  const picked = known.find((p) => p.id === state.shown.provider) ?? null;
  // How a provider is signed in to is another way to connect, and what the runner does not pass on is not asked.
  const more = kind.fields.filter((f) => !["api", "baseUrl", "model", "auth", "headers"].includes(f.name));
  const address = (value, required) => h("div", { class: "field" }, h("label", null, label("baseUrl"),
    h("input", { name: "baseUrl", value, required, maxlength: 600, inputmode: "url", autocapitalize: "none", autocomplete: "off", spellcheck: "false", placeholder: "https://…/v1" })));
  const provider = h("label", null, "Provider", h("select", { "aria-label": "Provider", "data-provider": true, onchange: (e) => { state.shown.provider = e.target.value; ui.render(); } },
    h("option", { value: "", selected: !picked && !custom }, "Pick one…"),
    known.map((p) => h("option", { value: p.id, selected: p === picked }, p.title)),
    h("option", { value: "custom", selected: custom }, "Another, by its address")));
  if (!picked && !custom) return provider;
  return [provider, form(async (said, el) => {
    const settings = {};
    for (const f of kind.fields) if ((said[f.name] ?? "").trim() !== "") settings[f.name] = valueOf(f.name, said[f.name]);
    // The key is good for this address alone.
    if (picked) settings.baseUrl ??= picked.baseUrl;
    pinOf(settings.baseUrl);
    // The key is read from the field and nowhere else, and the field is empty from then on, whatever comes next.
    const key = el.elements.secret?.value ?? "";
    if (el.elements.secret) el.elements.secret.value = "";
    const id = ui.sys.newId();
    const sealed = key === "" ? "" : await seal(service.fields.sealing_key, key, sealedFor(id, settings.baseUrl));
    await ui.sys.move("Connection", id, "add", { forge: forge.id, title: said.title.trim(), settings: JSON.stringify(settings), sealed });
    // The next one starts as this form does for anybody.
    delete state.shown.provider;
    delete state.shown.way;
  },
  picked ? h("input", { type: "hidden", name: "api", value: picked.api }) : [address("", true), field(ui, { ...named.api, description: null }, { required: true })],
  h("div", { class: "field" },
    h("label", null, "Key", h("input", { name: "secret", type: "password", required: !!picked, maxlength: 4000, autocomplete: "off", "data-1p-ignore": true, "data-lpignore": "true" })),
    h("p", { class: "hint" }, picked?.keys ? ["You get one ", wayOut(h, picked.keys, {}, `at ${picked.title}`), ". "] : "Leave it empty if there is none. ", "It is sealed here, in your browser, and nobody can read it back, you included.")),
  h("div", { class: "field" }, h("label", null, label("model"),
    h("input", { name: "model", maxlength: 600, autocapitalize: "none", autocomplete: "off", spellcheck: "false" })),
    h("p", { class: "hint" }, "Its id at the provider. Left empty, you pick one from a list once this is connected.")),
  h("label", null, "What to call it", h("input", { name: "title", required: true, maxlength: 60, value: picked?.title ?? "" })),
  (more.length > 0 || picked?.baseUrl) && h("details", { class: "more" }, h("summary", null, "More settings"),
    h("div", { class: "fields" }, picked?.baseUrl && address(picked.baseUrl, false), more.map((f) => field(ui, f, { required: false })))),
  h("button", { class: "primary" }, "Connect"))];
}

/**
 * The steps of signing in at OpenAI. It sends the browser back to 127.0.0.1, which is the machine that this browser
 * runs on. Where that is Quicksilver's own, the runner hears it there. Anywhere else a page that does not open is what
 * the person sees, and its address is what they bring back here.
 */
function signInSteps(ui, c) {
  const { h, form, attempt, sys, state } = ui;
  const { signing, signing_says: says } = c.fields;
  const drop = () => (isDraft(c) ? h("button", { type: "button", class: "plain", onclick: (e) => attempt(() => sys.move("Connection", c.id, "remove"), e.target) }, "Cancel") : null);
  const shell = (...kids) => h("div", { class: "fields", "data-signing": signing, "data-keep": `signing-${c.id}` }, kids);
  if (signing === "asked") return shell(h("p", { class: "quiet", role: "status" }, "Asking OpenAI…"), drop());
  if (signing === "answered") return shell(h("p", { class: "quiet", role: "status" }, "Finishing…"));
  if (signing === "failed") {
    return shell(h("p", { class: "error", role: "alert" }, `You are not signed in. ${says}`),
      h("div", { class: "row" }, h("button", { type: "button", class: "primary", onclick: (e) => attempt(() => sys.move("Connection", c.id, "sign_in"), e.target) }, "Start again"), drop()));
  }
  const here = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const paste = form(async ({ address }) => {
    // Any page's address can be pasted. This one has a code and the mark of this sign-in in it.
    if (!/[?&](code|error)=/.test(address) || !/[?&]state=/.test(address)) throw { why: "That is not the whole address. It begins with 127.0.0.1 and has “code=” in it." };
    await sys.move("Connection", c.id, "came_back", { answer: address.trim() });
  }, h("label", null, "The address it ended at", h("input", { name: "address", required: true, maxlength: 6000, autocapitalize: "none", autocomplete: "off", spellcheck: "false", inputmode: "url", placeholder: "127.0.0.1:…/auth/callback?code=…" })),
  h("button", { class: "primary" }, "Finish"));
  return shell(h("ol", { class: "steps" },
    h("li", null, h("p", null, "Sign in at OpenAI and allow Quicksilver to use your plan."), wayOut(h, says, { class: "button", "data-sign-in-at": true }, "Open OpenAI\u00a0↗")),
    here ? h("li", null, h("p", null, "Come back here. It finishes by itself."), h("details", { class: "more" }, h("summary", null, "Did it end on a page that does not open?"), paste))
      : h("li", null, h("p", null, "You end on a page that ", h("strong", null, "does not open"), ". That is right. Copy its whole address from the browser's address line and paste it here."), paste)),
  drop());
}

/** Connecting a subscription that the person signs in to. */
function byPlan(ui, forge) {
  const { h, attempt, sys, me } = ui;
  const own = liveIn(ui.state, forge).filter((c) => c.fields.owner === me() && isPlan(c));
  const draft = own.find(isDraft);
  if (draft) return signInSteps(ui, draft);
  return [
    own.length > 0 && h("p", { class: "quiet", role: "status", "data-signed-in": true }, "You are signed in. It is under “Your connections”."),
    h("button", { type: "button", class: own.length > 0 ? null : "primary", onclick: (e) => attempt(() => sys.move("Connection", sys.newId(), "add_signing_in", { forge: forge.id, title: "ChatGPT", settings: JSON.stringify({ api: "openai-responses", auth: PLAN }) }), e.target) },
      own.length > 0 ? "Sign in with another ChatGPT account" : "Continue with ChatGPT"),
  ];
}

/** What each forge's machines are, as last read: forge id -> { at, rows }. The rows are those that this person may use. */
const machines = new Map();
/** The machines of a forge that this person may use. They are read again now and then while the way to connect one is open. */
function machinesIn(ui, forge, app) {
  const known = machines.get(forge.id) ?? { at: 0, rows: null };
  if (Date.now() - known.at > 5000) {
    machines.set(forge.id, { ...known, at: Date.now() });
    ui.request(forge.id, app, "GET", "tdata/Host?$top=200").then(({ rows }) => rows.filter(({ fields: f }) => (f?.status === "Live" || f?.status === "Away") && (f.keeper === ui.me() || f.everyone || f.people.includes(ui.me()))), () => []).then((rows) => {
      machines.set(forge.id, { at: Date.now(), rows });
      if (JSON.stringify(rows) !== JSON.stringify(known.rows)) ui.render();
    });
    if (ui.state.shown.way === "program") setTimeout(ui.render, 6000);
  }
  return known.rows;
}

/** Connecting an agent program on a machine of the forge: first which machine, and then which of its programs. */
function byProgram(ui, forge, kind) {
  const { h, form, state } = ui;
  const go = (to, words) => h("a", { class: "button", href: to }, words);
  const app = providerOf(forge.fields, "machines");
  if (!app) {
    return h("p", { class: "note", role: "status", "data-machines": "no-app" }, "A machine is attached in an app for that, like Machines, and this forge has none. ", ui.isAdmin(forge) ? go(`#/f/${forge.id}/-/manage/apps`, "Install Machines under Manage") : "An admin can install Machines under Manage.");
  }
  const rows = machinesIn(ui, forge, app);
  if (rows === null) return h("p", { class: "quiet", role: "status" }, "Looking for your machines…");
  if (rows.length === 0) {
    return h("p", { class: "note", role: "status", "data-machines": "none" }, "No machine here is yours to use. Attach the one that the program is on, and come back. ", go(`#/f/${forge.id}/${app}`, `Open ${ui.titled(forge, app)}`));
  }
  const at = rows.find((r) => r.id === state.shown.machine) ?? (rows.length === 1 ? rows[0] : null);
  const chips = (words, all, picked, pick) => h("div", { class: "programs", role: "group", "aria-label": words }, all.map((one) => h("button", { type: "button", ...one.data, "aria-pressed": String(one.id === picked), onclick: () => { pick(one.id); ui.render(); } }, one.title)));
  const programs = at ? read(at.fields.programs, []).filter((p) => p && typeof p.id === "string" && typeof p.title === "string") : [];
  const picked = state.shown.program === "other" ? { id: "other", title: "" } : programs.find((p) => p.id === state.shown.program) ?? null;
  return [
    rows.length > 1 && [h("p", { class: "hint" }, "On which machine?"), chips("Machine", rows.map((r) => ({ id: r.id, title: r.fields.title, data: { "data-machine": r.id } })), at?.id, (id) => { state.shown.machine = id; delete state.shown.program; })],
    at && !at.fields.programs && h("p", { class: "note", role: "status", "data-machines": "old" }, `${at.fields.title} runs a Quicksilver program that cannot drive others. It takes the “quicksilver” binary: “New command” on its row in Machines gives it that.`),
    at?.fields.programs && [
      h("p", { class: "hint" }, programs.length > 0 ? `Found on ${at.fields.title}:` : `No agent program that Quicksilver knows was found on ${at.fields.title}. One that is installed there shows up here within a minute.`),
      chips("Agent program", [...programs, { id: "other", title: "Another…" }].map((p) => ({ id: p.id, title: p.title, data: { "data-program": p.id } })), picked?.id, (id) => { state.shown.program = id; }),
    ],
    at?.fields.programs && picked && form(async (said) => {
      const settings = { machine: at.id, program: picked.id };
      for (const f of kind.fields) if ((said[f.name] ?? "").trim() !== "") settings[f.name] = valueOf(f.name, said[f.name]);
      await ui.sys.move("Connection", ui.sys.newId(), "add_on_machine", { forge: forge.id, title: said.title.trim(), settings: JSON.stringify(settings) });
      for (const name of ["machine", "program", "way"]) delete state.shown[name];
    },
    // What it may do is the same as any model here, and is said before it is connected and not after.
    h("p", { class: "note", "data-host-note": picked.id }, `${picked.title || "The program"} answers here as a model does, for as long as ${at.fields.title} is there, with the sign-in that it has on it. ${kind.note} What it does, it does through this forge's apps, as whoever wrote to it.`),
    picked.signedIn === false && h("p", { class: "error", "data-signed-out": picked.id }, `It looks signed out. Run “${picked.signIn}” on ${at.fields.title} and sign in first.`),
    kind.fields.filter((f) => picked.id === "other" && ["command", "args"].includes(f.name)).map((f) => field(ui, f, { required: f.name === "command" })),
    h("label", null, "What to call it", h("input", { name: "title", required: true, maxlength: 60, value: `${picked.title || "Agent"} on ${at.fields.title}`.slice(0, 60) })),
    (() => {
      const more = kind.fields.filter((f) => (picked.id === "other" ? ["mcp"] : ["claude-code", "codex"].includes(picked.id) ? ["home", "executable"] : []).includes(f.name));
      return more.length > 0 && h("details", { class: "more" }, h("summary", null, "More settings"), h("div", { class: "fields" }, more.map((f) => field(ui, f, { required: false }))));
    })(),
    h("button", { class: "primary" }, "Connect")),
  ];
}

/** The ways to connect a model, each with who pays and where it runs, and the one that is open under its own line. */
function ways(ui, forge, kinds, service) {
  const { h, state } = ui;
  const native = kinds.find((k) => k.kind === "native");
  const onMachine = kinds.find((k) => k.kind === "machine");
  const plan = native?.fields.some((f) => f.name === "auth" && f.values?.includes(PLAN));
  const all = [
    native && { id: "key", title: "API key", says: "The provider bills you for what is used. The model runs there.", body: () => byKey(ui, forge, native, service) },
    plan && { id: "plan", title: "ChatGPT subscription", says: "Your ChatGPT plan pays. The model runs at OpenAI.", body: () => byPlan(ui, forge) },
    onMachine && { id: "program", title: "Agent program on a machine", says: "Claude Code, Codex and others, on a machine that you attached. The account it is signed in with there pays, and it runs on that machine.", body: () => byProgram(ui, forge, onMachine) },
  ].filter(Boolean);
  if (all.length === 0) return h("p", { class: "quiet" }, "This Quicksilver offers no way to connect a model.");
  // A sign-in that waits for the person is what they came back for.
  const waits = plan && liveIn(state, forge).some((c) => c.fields.owner === ui.me() && isPlan(c) && isDraft(c));
  const open = state.shown.way ?? (waits ? "plan" : "");
  return h("div", { class: "connect-ways" }, all.map((way) => h("div", { class: "way", "data-way": way.id },
    h("button", { type: "button", "aria-expanded": String(open === way.id),
      onclick: () => { state.shown.way = open === way.id ? "" : way.id; ui.render(); } },
      h("strong", null, way.title), h("span", { class: "quiet" }, way.says)),
    open === way.id && h("div", { class: "way-body" }, way.body()))));
}

function connectionRow(ui, c, kinds, running) {
  const { h, attempt, sys } = ui;
  const settings = read(c.fields.settings, {});
  const checked = read(c.fields.checked, null);
  const offered = (Array.isArray(checked?.models) ? checked.models : []).filter((m) => m && typeof m.id === "string");
  const model = String(settings.model ?? checked?.model ?? "");
  const plan = settings.auth === PLAN;
  const signing = (c.fields.signing ?? "settled") !== "settled";
  const found = !checked ? "wait" : checked.ok ? "ok" : "no";
  const title = c.fields.title;
  // Who answers the short typed questions that apps ask (docs/decide.md), where this kind of connection lets one say.
  const decides = kinds.find((k) => k.kind === c.fields.kind)?.fields.find((f) => f.name === "decide" && Array.isArray(f.values));
  const change = (said) => attempt(() => sys.move("Connection", c.id, "set", { title, settings: JSON.stringify(Object.fromEntries(Object.entries({ ...settings, ...said }).filter(([, v]) => v !== ""))) }));
  const takes = checked?.takes && typeof checked.takes === "object" ? checked.takes : null;
  const setTake = (sort, said) => {
    const { [sort]: _, ...rest } = settings.takes ?? {};
    const now = said === "" ? rest : { ...rest, [sort]: said === "yes" };
    return change({ takes: Object.keys(now).length > 0 ? now : "" });
  };
  return h("li", { class: "stack", "data-connection": c.id, "data-checked": found, "data-lent": c.fields.lent },
    h("div", { class: "row" },
      h("strong", { class: "grow" }, title),
      h("span", { class: "badge" }, plan ? "Subscription" : c.fields.kind === "native" ? "API key" : "Program"),
      found === "ok" && !model && c.fields.kind === "native" ? h("span", { class: "badge warn" }, "Pick a model") : found === "ok" ? h("span", { class: "badge good" }, "Works") : found === "no" ? h("span", { class: "badge bad" }, "Does not work") : h("span", { class: "badge ring" }, running ? "Being tried" : "Not tried")),
    plan && h("p", { class: "quiet" }, checked?.account ? `Signed in as ${String(checked.account).slice(0, 100)}. ` : "", wayOut(h, "https://chatgpt.com/settings/usage", {}, "See what is used\u00a0↗")),
    signing && signInSteps(ui, c),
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
      plan && found === "no" && !signing && h("button", { type: "button", "aria-label": `Sign in to ${title} again`, onclick: (e) => attempt(() => sys.move("Connection", c.id, "sign_in"), e.target) }, "Sign in again"),
      found === "no" && h("button", { type: "button", "aria-label": `Try ${title} again`, onclick: () => change({}) }, "Try again"),
      h("button", { class: "plain", "aria-label": `Remove ${title}`, onclick: (e) => confirm(`Remove ${title}? Whoever uses it will need another model.`) && attempt(() => sys.move("Connection", c.id, "remove"), e.target) }, "Remove")),
    decides && h("details", { class: "more", "data-decide": c.id }, h("summary", null, "Questions from apps"),
      h("div", { class: "fields" },
        h("div", { class: "field" }, h("label", null, label("decide"),
          h("select", { "aria-label": `${label("decide")} with ${title}`, onchange: (e) => change({ decide: e.target.value }) },
            h("option", { value: "", selected: !settings.decide }, VALUES.decide[""]),
            decides.values.map(String).map((v) => h("option", { value: v, selected: v === settings.decide }, decider(v))))),
          decides.description && h("p", { class: "hint" }, String(decides.description))),
        h("div", { class: "field" }, h("label", null, label("decideModel"),
          h("input", { "aria-label": `${label("decideModel")} with ${title}`, value: String(settings.decideModel ?? ""), maxlength: 120, autocapitalize: "none", autocomplete: "off", spellcheck: "false", placeholder: "liquid/d1.3", onchange: (e) => change({ decideModel: e.target.value.trim() }) }))))),
    // Which files go to the model as they are. Where the provider does not say, or says it wrong, its owner does.
    (takes || !checked) && h("details", { class: "more", "data-fold": `takes-${c.id}` }, h("summary", null, "Files it takes"),
      h("p", { class: "hint" }, "What goes to the model as it is. If a provider turns one down after all, the model is asked again without it and the answer says so."),
      h("div", { class: "fields" }, SORTS.map((one) => {
        const said = settings.takes?.[one.sort];
        const { yes = false, by = "" } = takes?.[one.sort] ?? {};
        return h("div", { class: "field", "data-takes": one.sort, "data-yes": takes && yes, "data-by": by || null }, h("label", null, one.title,
          h("select", { "aria-label": `${one.title} with ${title}`, onchange: (e) => setTake(one.sort, e.target.value) },
            h("option", { value: "", selected: typeof said !== "boolean" }, "Automatic"),
            h("option", { value: "yes", selected: said === true }, "Send as they are"),
            h("option", { value: "no", selected: said === false }, one.else === "left out" ? "Leave out" : "Send their text"))),
          h("p", { class: "hint" }, !takes ? "Being found out." : `${yes ? "Sent as they are" : one.else === "left out" ? "Left out" : "Sent as their text"}${SAID_BY[by] ? `: ${SAID_BY[by]}` : ""}.`));
      }))),
    // A subscription is one person's own.
    !plan && h("label", { class: "check" },
      h("input", { type: "checkbox", checked: c.fields.lent, "aria-label": `Let this forge use ${title}`, onchange: (e) => attempt(() => sys.move("Connection", c.id, "lend", { lent: e.target.checked })) }),
      h("span", null, "Let this forge use it. ", h("span", { class: "quiet" }, "If an admin picks it, everyone here without a model of their own uses this one, and you pay."))));
}

/** The line that says what would pay for this person's next run here, by the rule the runner picks with. */
function paysLine(ui, forge) {
  const { h, state, me } = ui;
  const pays = connectionFor(state.connections, forge, me());
  if (!pays) {
    return h("p", { class: "pays", "data-pays": "" }, h("span", { class: "badge warn" }, "No model connected"),
      h("span", null, "The agent needs a model before it can answer you. Connect one below, or ask an admin to share theirs with this forge."));
  }
  const own = pays.fields.owner === me();
  const model = own ? read(pays.fields.settings, {}).model : read(pays.fields.checked, {})?.model;
  const whose = own ? ", which is yours" : `, which ${forge.fields.names[pays.fields.owner] ?? "somebody"} shares with this forge`;
  // The runner picks this one whether it works or not, so one that was tried and failed is said to be that.
  const tried = read(pays.fields.checked, null);
  if (tried?.ok === false) {
    const why = typeof tried.plain === "string" && tried.plain ? tried.plain.slice(0, 200) : "";
    return h("p", { class: "pays", "data-pays": pays.id, "data-pays-own": own, "data-pays-broken": true },
      h("span", { class: "badge bad" }, "Does not work"),
      h("span", null, "What you write here goes to ", h("strong", null, pays.fields.title), whose, why ? `. It did not work when it was tried: ${why} ` : ". It did not work when it was tried. ",
        own ? "Fix it below, or connect another." : "Connect one of your own below, or ask its owner to look at it."));
  }
  if (own && !model && pays.fields.kind === "native" && !tried?.model) {
    return h("p", { class: "pays", "data-pays": pays.id, "data-pays-own": own }, h("span", { class: "badge warn" }, tried ? "Pick a model" : "Being tried"),
      h("span", null, h("strong", null, pays.fields.title), tried ? " is connected. Pick which of its models answers you, below." : " is being tried."));
  }
  return h("p", { class: "pays", "data-pays": pays.id, "data-pays-own": own },
    h("span", { class: "badge good" }, "Connected"),
    h("span", null, "What you write here goes to ", h("strong", null, pays.fields.title), model ? ` (${model})` : "", `${whose}.`));
}

/** Everything about provider connections in one forge, for whoever is looking. */
export function models(ui, forge) {
  const { h, state, me, attempt, sys } = ui;
  const service = state.service;
  const running = !!service?.fields?.sealing_key;
  const kinds = kindsOf(service);
  const live = liveIn(state, forge);
  const mine = live.filter((c) => c.fields.owner === me() && !isDraft(c)).sort((a, b) => a.fields.created - b.fields.created);
  const lent = live.filter((c) => c.fields.lent);
  const shared = lent.find((c) => c.id === forge.fields.connection) ?? null;
  const from = (c) => (c.fields.owner === me() ? "yours" : `from ${forge.fields.names[c.fields.owner] ?? "somebody who left"}`);

  const preferred = forge.fields.prefers?.[me()] ?? "";
  const choices = [...mine, ...(shared && shared.fields.owner !== me() ? [shared] : [])];

  return [
    paysLine(ui, forge),
    h("div", { class: "manage-body" },
      h("section", { class: "wide", "data-models": "mine", "data-keep": "models-mine" }, h("h3", null, "Your connections"),
        mine.length === 0 ? h("p", { class: "quiet" }, "None yet.") : h("ul", null, mine.map((c) => connectionRow(ui, c, kinds, running))),
        (choices.length > 1 || preferred !== "") && h("label", null, "Which one answers you",
          h("select", { "data-prefer": true, onchange: (e) => attempt(() => sys.move("Forge", forge.id, "prefer", { connection: e.target.value })) },
            h("option", { value: "", selected: !choices.some((c) => c.id === preferred) }, "Your first one, or else the forge's"),
            choices.map((c) => h("option", { value: c.id, selected: c.id === preferred }, `${c.fields.title} (${c.fields.owner === me() ? "yours" : "the forge's"})`))))),

      h("section", { "data-models": "add", "data-keep": "models-add" }, h("h3", null, "Connect a model"),
        running ? ways(ui, forge, kinds, service)
          : h("p", { class: "note", "data-runner": "down" }, "The part of Quicksilver that talks to models is not running. You can connect one here as soon as it is.")),

      h("section", { "data-models": "shared", "data-keep": "models-shared" }, h("h3", null, "Shared with this forge"),
        h("p", { "data-shared": shared?.id ?? "" }, shared ? [h("strong", null, shared.fields.title), `, ${from(shared)}.`] : "Nothing is shared here."),
        h("p", { class: "quiet" }, "It answers everyone here who has no model of their own, and its owner pays."),
        forge.fields.connection && !shared && h("p", { class: "quiet" }, "The one that was picked is no longer shared by its owner."),
        ui.isAdmin(forge) && h("label", null, "The forge's shared connection",
          h("select", { "data-share-pick": true, onchange: (e) => attempt(() => sys.move("Forge", forge.id, "use_connection", { connection: e.target.value })) },
            h("option", { value: "", selected: !shared }, "None"),
            lent.map((c) => h("option", { value: c.id, selected: c.id === shared?.id }, `${c.fields.title} (${from(c)})`)))),
        ui.isAdmin(forge) && lent.length === 0 && h("p", { class: "quiet" }, "There is none to pick yet. Whoever has a connection ticks “Let this forge use it” on it."))),
  ];
}
