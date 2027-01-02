// What an agent that builds is told, and what its run leaves for the person, on a real node: the examples of
// `building.md`, a move that nobody may make, and each form that the node refuses. A harness that calls what it is told
// to stands in for a model.
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { SYSTEM, startStack } from "../scripts/dev.mjs";
import { atGateway, atNode } from "../system/address.mjs";
import { advised } from "./runner.mjs";

let stack, dir, ada;
const code = () => randomBytes(12).toString("hex");
async function until(what, look, ms = 30_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
async function call(method, path, body, { app = SYSTEM, forge = "home" } = {}) {
  const as = app === SYSTEM ? ada : stack.token({ subject: "p-ada", tenant: forge });
  const headers = { Authorization: `Bearer ${as}`, ...(method === "POST" ? { "Idempotency-Key": code() } : {}) };
  const answer = await fetch(`${stack.url.node}${atNode(app === SYSTEM ? "" : forge, app)}/${path}`, { method, headers, body: body && JSON.stringify(body) });
  return { ...(await answer.json().catch(() => ({}))), http: answer.status };
}
const move = (record, id, name, input = {}, more) => call("POST", `${record}('${id}')/App.${name}`, input, more);

/** Deploy a source in a forge as an agent of somebody's own does, with no run. */
const deploy = (source, forge = "home") => fetch(`${stack.url.node}/automatons`, { method: "POST", headers: { Authorization: `Bearer ${stack.builderToken(forge)}`, "Idempotency-Key": code() }, body: source });

/** Have the agent make these calls in one run: what each answered, and the run as it ended. */
async function agent(calls, forge = "home") {
  const id = code();
  const asked = await move("Run", id, "start", { forge, app: "notes", thread: code(), wide: true, brief: "", text: JSON.stringify(calls) });
  assert.equal(asked.http, 200, JSON.stringify(asked));
  const run = await until("the run's end", async () => { const { fields } = await call("GET", `Run('${id}')`); return ["Done", "Failed"].includes(fields.status) && fields; });
  assert.equal(run.status, "Done", run.reply);
  // The answer is one line of JSON, and what the runner adds for the person comes after it.
  const [answers, ...left] = run.reply.split("\n\n");
  return { run, answers: JSON.parse(answers), left: left.join("\n\n") };
}

/** An app of slips that is right as it is. Each test changes one thing in it. */
const slips = (name, change = (source) => source) => change(`@temper.automaton(name: "${name}", visibility: "private", summary: "Slips.", roles: ["viewer", "participant", "editor", "admin"])
@temper.statement("permit role(admin) on automaton propose")
@temper.statement("permit role(admin) on automaton deploy")
@temper.statement("permit role(admin) on Slip read *")
@temper.statement("permit role(admin) on Slip moves [cut, sign]")
@temper.statement("permit itself on Slip moves [lapse]")

pub enum SlipStatus { Cut, Signed, Lapsed }

@derive(temper.Entity)
@temper.timer(name: "late", action: "lapse")
pub struct Slip {
    pub status: SlipStatus,
    pub title: String,
    pub note: String,
}

@derive(temper.Transitions)
impl Slip {
    @temper.action
    pub fn cut(title: String) -> Slip {
        Slip { status: SlipStatus.Cut, title: title, note: "" }
    }

    @temper.action
    pub fn sign(mut self, by: String, days: i64, ctx: temper.Context) {
        self.note = by
        self.status = SlipStatus.Signed
    }

    @temper.action
    pub fn lapse(mut self) {
        self.status = SlipStatus.Lapsed
    }
}
`);
const put = (from, to) => (source) => { assert.ok(source.includes(from), from); return source.replace(from, to); };

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "quicksilver-building-"));
  stack = await startStack({ dataDir: dir, port: Number(process.env.QUICKSILVER_TEST_PORT ?? 18034), harness: resolve(import.meta.dirname, "scripted-harness.mjs") });
  ada = stack.token({ subject: "p-ada", ttl: 3600 });
  await move("Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] });
  assert.equal((await move("Forge", "home", "found", { title: "Home", name: "Ada" })).http, 200);
  await ready("home");
});

/** Put an app in a forge of Ada's whose agent builds there, with a model of hers. */
async function ready(forge) {
  const built = await deploy(slips("notes"), forge);
  assert.equal(built.status, 200, await built.text());
  await until("the app being the forge's", async () => (await call("GET", `Forge('${forge}')`)).fields.apps.includes("notes"));
  await move("Forge", forge, "trust", { app: "notes", wide: true });
  const connected = await move("Connection", `k-${forge}`, "add", { forge, title: "Scripted", settings: JSON.stringify({ api: "openai-completions", baseUrl: "https://example.com/v1", model: "none" }), sealed: "" });
  assert.equal(connected.http, 200, JSON.stringify(connected));
}
after(async () => {
  await stack?.stop();
  rmSync(dir, { recursive: true, force: true });
});

/** The building guide's examples in one language, in order: each whole (`all`), what stands above its first move (`head`), and the rest. */
const examples = (language) => [...readFileSync(resolve(import.meta.dirname, "building.md"), "utf8").matchAll(new RegExp(`^( *)\`\`\`${language}\\n([^]*?)\\n\\1\`\`\``, "gm"))].map(([, indent, text]) => {
  const all = text.split("\n").map((line) => line.slice(indent.length)).join("\n");
  const at = all.search(/@temper\.action|temper\.call_egress/);
  return { all, head: all.slice(0, at < 0 ? undefined : at), moves: at < 0 ? "" : all.slice(at) };
});

/** An app around an example that is a part of one. `makes` is the move that makes a record, `permits` what it lets. */
const around = ({ name = "", record, head = "", fields = "", makes = "", moves = "", permits = [] }) => `${head.includes("@temper.automaton") ? "" : `@temper.automaton(name: "${name}", visibility: "private", summary: "An example.", roles: ["viewer", "participant", "editor", "admin"])`}
@temper.statement("permit role(admin) on automaton propose")
@temper.statement("permit role(admin) on automaton deploy")
@temper.statement("permit role(admin) on ${record} read *")
${permits.map((permit) => `@temper.statement("permit ${permit}")`).join("\n")}
${head}
${head.includes("pub enum") ? "" : `pub enum ${record}Status { New }`}

@derive(temper.Entity)
pub struct ${record} {
    pub status: ${record}Status,
    ${fields}
}

@derive(temper.Transitions)
impl ${record} {
${makes}
${moves}
}
`;
const adds = (record, rest = "") => `    @temper.action
    pub fn add(title: String) -> ${record} { ${record} { status: ${record}Status.New, title: title${rest} } }`;

test("what an admin has their agent deploy is used for what it provides where nothing is yet, and what an editor has theirs deploy is not", async () => {
  const offers = (name, what) => slips(name, (source) => `@quicksilver.provides("${what}")\n${source}`);
  const providers = async () => (await call("GET", "Forge('home')")).fields.providers;
  await agent([["construct_app", { temper: offers("letterbox", "letters"), why: "Slips." }]]);
  assert.equal((await providers()).letters, "letterbox");
  await agent([["construct_app", { temper: offers("second", "letters"), why: "Slips." }]]);
  assert.equal((await providers()).letters, "letterbox", "what is used stays so");

  const joining = code(), admin = ada;
  await move("Forge", "home", "invite", { code: joining, role: "editor" });
  ada = stack.token({ subject: "p-ed" }); // whoever asks from here on
  try {
    await move("Forge", "home", "join", { code: joining, name: "Ed" });
    const connected = await move("Connection", "k-ed", "add", { forge: "home", title: "Ed's", settings: JSON.stringify({ api: "openai-completions", baseUrl: "https://example.com/v1", model: "none" }), sealed: "" });
    assert.equal(connected.http, 200, JSON.stringify(connected));
    const { answers } = await agent([["construct_app", { temper: offers("drawer", "files"), why: "Slips." }]]);
    assert.equal(answers[0].ok, true, answers[0].texts.join("\n"));
  } finally { ada = admin; }
  const { fields } = await call("GET", "Forge('home')");
  assert.deepEqual([fields.offers.drawer, fields.providers.files], [["files"], undefined]);
  await move("Forge", "home", "set_role", { who: "p-ed", role: "viewer" });
});

test("what the building guide shows is what the node takes, and does what the guide says", async () => {
  const [chores, photo, judge, listens, bills, weather, asks, github, ...more] = examples("blood");
  assert.equal(more.length, 0, "an example that is new is tried here too");
  for (const template of ["requests", "automations"]) {
    await until(`${template} being asked for`, async () => (await move("Forge", "home", "install", { template, wide: false })).http === 200);
    await until(`${template} in the forge`, async () => (await call("GET", "Forge('home')")).fields.apps.includes(template));
  }
  const sources = {
    chores: chores.all.replace("pub enum", '@temper.statement("permit automaton(board) on Chore read [status, title]")\npub enum'),
    board: around({ name: "board", record: "Board", head: listens.all, permits: ["automaton(chores) on Board moves [count]"], fields: "@temper.initial(0) pub seen: i64,", moves: `    @temper.action(opening: ["New"])
    pub fn count(mut self, from_id: String) { self.seen += 1 }` }),
    recipes: around({ name: "recipes", record: "Recipe", permits: ["role(admin) on Recipe moves [add, picture]"], fields: `pub title: String,\n    ${photo.head}`, makes: adds("Recipe", ", photo: None"), moves: photo.moves }),
    suggestions: around({ name: "suggestions", record: "Suggestion", head: judge.head.replace("role(participant)", "role(admin)"), fields: "pub title: String, pub urgent: String, pub judged: bool,", makes: adds("Suggestion", ', urgent: "", judged: false'), moves: judge.moves }),
    bills: around({ record: "Bill", head: bills.head, permits: ["role(admin) on Bill moves [add, pay, cancel]"], fields: "pub payee: String, pub amount: i64, pub by: User,", moves: `${bills.moves}
    @temper.action
    pub fn not_asked(mut self, why: String) { self.status = BillStatus.Declined }
    @temper.action
    pub fn called_off(self) {}
    @temper.action
    pub fn not_called_off(self) {}
    @temper.action
    pub fn pay(mut self) { if self.status != BillStatus.Approved { fail "Nobody approved this bill." } self.status = BillStatus.Paid }` }),
    weather: around({ name: "weather", record: "Place", head: weather.head, permits: ["role(admin) on Place moves [add, look]", "itself on Place moves [got, lost]"], fields: "pub title: String,", makes: adds("Place"), moves: `
    @temper.action
    pub fn look(mut self, city: String) { ${asks.moves} }
    @temper.action
    pub fn got(mut self, summary: String, ctx: temper.Context) { if !ctx.by_effect_answer() { fail "No." } self.title = summary }
    @temper.action
    pub fn lost(mut self, http_status: Option<i64>, ctx: temper.Context) { if !ctx.by_effect_answer() { fail "No." } self.title = "" }` }),
    issues: around({ name: "issues", record: "Issue", head: github.all, fields: "pub title: String, pub by: String,", moves: `
    @temper.action
    pub fn opened(title: String, by: String) -> Issue { Issue { status: IssueStatus.New, title: title, by: by } }` }),
  };
  for (const [name, temper] of Object.entries(sources)) {
    const [answer] = (await agent([["construct_app", { temper, why: "As the guide shows." }]])).answers;
    assert.ok(answer.ok && answer.texts.length === 1, `${name}: ${answer.texts.join("\n")}\n${temper}`);
  }

  // One app hears another, the forge's Requests is asked and answers, and an automation is made as it is shown.
  const used = await agent([
    ["use_app", { app: "chores", thing: "Chore", id: "c", move: "add", input: { title: "Bins" }, why: "One." }],
    ["use_app", { app: "chores", thing: "Chore", id: "c", move: "finish", input: {}, why: "Done." }],
    ["use_app", { app: "bills", thing: "Bill", id: "b", move: "add", input: { payee: "Roofer", amount: 240, voters: [] }, why: "One." }],
    ["use_app", { app: "automations", thing: "Automation", id: "a", move: "schedule", input: JSON.parse(examples("json")[0].all), why: "Plants." }],
  ]);
  assert.ok(used.answers.every((a) => a.ok), JSON.stringify(used.answers));
  const seen = (app, record, id) => call("GET", `${record}('${id}')`, undefined, { app }).then((now) => now.fields ?? {});
  await until("the board counting the chore", async () => (await seen("board", "Board", "all")).seen === 1);
  await until("the bill waiting for an answer", async () => (await seen("bills", "Bill", "b")).status === "Waiting");
  const answered = await move("Request", "b", "answer", { choice: "Approve" }, { app: "requests" });
  assert.equal(answered.http, 200, JSON.stringify(answered));
  await until("the bill hearing of it", async () => (await seen("bills", "Bill", "b")).status === "Approved");

  // GitHub calls the hook, at the address that the agent is told, once an admin set the key.
  const as = { Authorization: `Bearer ${stack.token({ subject: "p-ada", tenant: "home" })}` };
  const at = `${stack.url.gateway}${atGateway("home", "issues")}`;
  const pin = (await (await fetch(`${at}/openapi`, { headers: as })).json())["x-temper-vault"].find((one) => one.handle === "github_key").for;
  const secret = code();
  assert.equal((await fetch(`${at}/vault/github_key`, { method: "POST", headers: { ...as, "x-temper-vault-version": "0", "x-temper-vault-for": pin }, body: secret })).status, 200);
  const looks = async () => JSON.parse((await agent([["inspect_app", { app: "issues", part: "hooks" }]])).answers[0].texts[0]).hooks[0];
  const { address } = await looks();
  const body = JSON.stringify({ action: "opened", issue: { title: "It leaks", number: 7, user: { login: "octo" } } });
  const calls = (event, key) => fetch(address, { method: "POST", body, headers: { "Content-Type": "application/json", "X-GitHub-Event": event, "X-GitHub-Delivery": "d-1", "X-Hub-Signature-256": `sha256=${createHmac("sha256", key).update(body).digest("hex")}` } }).then((said) => said.status);
  assert.notEqual(await calls("issues", "another"), 200);
  assert.deepEqual(await seen("issues", "Issue", "d-1"), {});
  assert.equal(await calls("issues", secret), 200);
  const { title, by } = await seen("issues", "Issue", "d-1");
  assert.deepEqual([title, by], ["It leaks", "octo"]);
  assert.deepEqual((await looks()).deliveries.map((one) => one.outcome), ["done", "refused"]);
});

test("a move that nobody may make is told to the model with the answer, and to the person only if it was left so", async () => {
  const unlet = put("moves [cut, sign]", "moves [cut]");
  const left = await agent([["construct_app", { temper: slips("left", unlet), why: "Slips." }]]);
  assert.ok(left.answers[0].ok);
  const told = left.answers[0].texts.slice(1).join("\n");
  assert.ok(told.includes("`sign`") && !told.includes("`cut`") && !told.includes("`lapse`"), told);
  assert.ok(left.left.includes("sign"), "the person reads in the answer what nobody can do yet");

  const mended = await agent([
    ["construct_app", { temper: { spec: slips("mended", unlet) }, why: "Slips." }],
    ["evolve_app", { app: "mended", base: 1, temper: slips("mended"), why: "So that slips are signed." }],
  ]);
  assert.ok(mended.answers.every((a) => a.ok), mended.run.reply);
  assert.ok(mended.answers[0].texts.length > 1);
  assert.equal(mended.answers[1].texts.length, 1, "nothing is left to say of the version that is right");
  assert.equal(mended.left, "", "and the person is not told of what was mended in the same turn");
  const broken = await agent([["evolve_app", { app: "mended", base: 2, temper: slips("mended", unlet), why: "Fewer rights." }]]);
  assert.ok(broken.left.includes("sign"), "a change is looked at as a new app is");
});

test("each form that the node refuses reaches the model whole, with where it stands", async () => {
  const forms = {
    helper: put("    @temper.action\n    pub fn lapse", "    pub fn stamp(mut self) { self.note = \"\" }\n\n    @temper.action\n    pub fn lapse"),
    filled: put("self.note = by", 'self.note = "signed by ${by}"'),
    dollar: put("self.note = by", 'self.note = "$by"'),
    timer: put("self.note = by", 'temper.arm_timer("late", days(days))'),
    word: put("pub fn cut(", "pub fn return("),
  };
  for (const [form, change] of Object.entries(forms)) {
    const source = slips(`bad_${form}`, change);
    // What the node itself says of it, to whoever asks it straight.
    const straight = await deploy(source);
    const why = (await straight.json()).error;
    assert.equal(straight.status, 422, form);
    const line = Number(why.match(/^line (\d+), column \d+: /)?.[1]);
    assert.ok(source.split("\n")[line - 1] !== undefined && line > 1, `${form} has its place: ${why}`);
    const { run, answers } = await agent([["construct_app", { temper: source, why: "Slips." }]]);
    assert.ok(!answers[0].ok);
    assert.ok(answers[0].texts.some((text) => text.includes(why) || text.includes(JSON.stringify(why).slice(1, -1))), `${form}: ${answers[0].texts.join("\n")}`);
    const step = run.steps.find((s) => s.tool === "construct_app");
    assert.equal(step.outcome, "failed");
    assert.ok(step.said.includes(why.slice(0, 80)), `the step says why: ${step.said}`);
    assert.ok(!(await call("GET", "Forge('home')")).fields.apps.includes(`bad_${form}`));
  }
});

test("texts are joined with format, a move knows its agent's name, and an enum grows at its end and nowhere else", async () => {
  const kinds = put("Signed, Lapsed }", "Signed, Lapsed }\n\npub enum Kind { Plain, Lined }");
  const kept = (source) => put("pub note: String,", "pub note: String,\n    pub kind: Kind,")(put('note: "" }', 'note: "", kind: Kind.Lined }')(source));
  const base = slips("grown", (source) => put("self.note = by", 'self.note = format("{} for {}", [ctx.agent_name(), by])')(kept(kinds(source))));
  const { answers } = await agent([
    ["construct_app", { temper: base, why: "Slips." }],
    ["use_app", { app: "grown", thing: "Slip", id: "s", move: "cut", input: { title: "Milk" }, why: "One." }],
    ["use_app", { app: "grown", thing: "Slip", id: "s", move: "sign", input: { by: "Bo", days: 1 }, why: "Signed." }],
    ["evolve_app", { app: "grown", base: 1, temper: base.replace("{ Plain, Lined }", "{ Plain, Dotted, Lined }"), why: "In the middle." }],
    ["evolve_app", { app: "grown", base: 1, temper: base.replace("{ Plain, Lined }", "{ Plain, Lined, Dotted }"), why: "At the end." }],
  ]);
  assert.deepEqual(answers.map((a) => a.ok), [true, true, true, false, true], JSON.stringify(answers));
  const slip = (await call("GET", "Slip('s')", undefined, { app: "grown" })).fields;
  assert.equal(slip.note, "notes-agent for Bo");
  assert.equal(slip.kind, "Lined");
});

test("what the node advises is told apart: moves nobody may make, and what is worth a look", () => {
  const answer = (advisories, limits = []) => JSON.stringify({ app: "a", proof: { advisories, limits } });
  const said = advised(answer(["Slip: no policy statement permits the move `sign`, so nobody can make it. Add ...", "Slip: no run reached the status Signed."], ["Slip: the walk stopped at 5000 states."]));
  assert.deepEqual(said, { nobody: [["Slip", "sign"]], other: ["Slip: no run reached the status Signed."] });
  assert.deepEqual(advised("no JSON"), { nobody: [], other: [] });
});

test("an answer says nothing of how far the checker got, which nobody can mend in the source", async () => {
  // It counts on without end, so the walk stops somewhere.
  const counts = (source) => put('note: "" }', 'note: "", signed: 0 }')(put("pub note: String,", "pub note: String,\n    pub signed: i64,")(put("self.note = by", "self.signed += 1\n        self.note = by")(source)));
  const source = slips("counted", counts);
  const straight = await deploy(source.replace('"counted"', '"counted_too"'));
  assert.ok((await straight.json()).limits.length > 0, "the node says where it stopped");
  const { answers } = await agent([["construct_app", { temper: source, why: "Slips." }]]);
  assert.equal(answers[0].texts.length, 1, answers[0].texts.join("\n"));
  const said = JSON.parse(answers[0].texts[0]);
  assert.deepEqual([said.app, said.version, said.proof.advisories], ["counted", 1, []]);
  assert.equal(said.proof.limits, undefined);
  assert.equal(said.proof.proofs, undefined);
});

test("an agent in one forge neither reads, uses nor builds on an app of another, whoever is in both, and equal names do not mix", async () => {
  assert.equal((await move("Forge", "cabin", "found", { title: "Cabin", name: "Ada" })).http, 200);
  await ready("cabin");
  const makes = (app, title) => ["use_app", { app, thing: "Slip", id: "same", move: "cut", input: { title }, why: "One." }];
  const signs = (app) => ["use_app", { app, thing: "Slip", id: "same", move: "sign", input: { by: "Ada", days: 1 }, why: "Signed." }];
  const builds = (temper) => ["construct_app", { temper, why: "Slips." }];
  const slip = async (app, forge) => (await call("GET", "Slip('same')", undefined, { app, forge })).fields;
  const first = '@temper.statement("permit role(admin) on Slip read *")';
  // It takes what any app of its forge sends and lets them hear it.
  const secrets = slips("secrets", put(first, `${first}\n@temper.statement("permit automaton on Slip moves [sign]")\n@temper.statement("permit automaton on Slip read [title]")`));
  const there = await agent([builds(secrets), makes("secrets", "The cabin's"), makes("notes", "The cabin's")], "cabin");
  assert.ok(there.answers.every((a) => a.ok), there.run.reply);

  const sends = (automaton) => slips("sends", (source) => put("self.note = by", 'self.note = by\n        temper.send_app(secrets, Slip, temper.id(Slip, "same"), "sign", { by: by, days: days })')(put(first, `@temper.import(alias: "secrets", automaton: "${automaton}", moves: ["Slip.sign"])\n${first}`)(source)));
  const hears = slips("hears", put(first, `@temper.subscribe(automaton: "secrets", record: "Slip", moves: ["sign"], to: "Slip.lapse")\n@temper.statement("permit automaton(secrets) on Slip moves [lapse]")\n${first}`));
  const here = await agent([
    makes("notes", "The home's"),
    ["inspect_app", { app: "secrets" }],
    ["inspect_app", { app: "cabin/secrets" }],
    makes("cabin/notes", "Over there"),
    builds(sends("cabin/secrets")),
    // A bare name means an app of this forge, which has none of that name.
    builds(sends("secrets")), makes("sends", "Sends"), signs("sends"),
    builds(hears), makes("hears", "Hears"),
  ]);
  assert.deepEqual(here.answers.map((a) => a.ok), [true, false, false, false, false, true, true, true, true, true], here.run.reply);
  for (const at of [5, 8]) assert.ok(here.answers[at].texts.slice(1).join().includes("`secrets`"), "the agent is told what its app counts on in vain");
  assert.equal((await slip("secrets", "cabin")).status, "Cut", "what was sent here did not arrive there");
  assert.ok((await agent([signs("secrets")], "cabin")).answers[0].ok);
  assert.equal((await slip("hears")).status, "Cut", "and what happens there is not heard here");
  assert.deepEqual([(await slip("notes")).title, (await slip("notes", "cabin")).title], ["The home's", "The cabin's"]);

  const looked = await agent([["search", { ask: "home" }], ["search", { ask: "cabin" }], ["search", { ask: "cabin", app: "cabin/notes" }]]);
  const records = looked.answers.slice(0, 2).map((a) => JSON.parse(a.texts[0]).records.map((r) => [r.app, r.id, r.title]));
  assert.deepEqual(records, [[["notes", "same", "The home's"]], []], "a search of every app is one of this forge's");
  assert.equal(looked.answers[2].ok, false);

  // The name is free here, as no app of this forge has it. Once one has, it is the one that is meant.
  const own = await agent([builds(secrets), makes("secrets", "Our own"), signs("sends"), builds(slips("secrets"))]);
  assert.deepEqual(own.answers.map((a) => a.ok), [true, true, true, false], own.run.reply);
  assert.equal(own.run.steps.at(-1).outcome, "refused", "an app of the forge has that name");
  await until("the app being heard", async () => (await slip("hears")).status === "Lapsed");
  assert.deepEqual([(await slip("secrets")).title, (await slip("secrets", "cabin")).title], ["Our own", "The cabin's"]);
});
