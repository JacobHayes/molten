// `run_on_machine`: one command on a machine that the person of a run may use, with what it wrote as the answer. It is
// the runner's own tool, for a forge that has an app which provides machines (docs/building-apps.md), and does what the agent could do with `use_app`: it asks for a
// Job as the agent of the run's user, so the rules of that app hold, a yes that is needed is waited for, and the log has it.
//
// A command that ends soon is answered with what it wrote. For one that waits for a yes, or runs for longer than a call
// of a tool may take, the agent is told to end its turn: `jobs.mjs` has it go on once the job has ended.
import { randomBytes } from "node:crypto";
import { atGateway } from "../system/address.mjs";

/** For how long one call waits for its command. A coding agent's program gives a tool a minute. */
const WAIT_MS = 45_000;
/** A yes that a person gave for good reaches a job within this, through the machine's program. */
const VOUCHED_MS = 3000;
const OVER = new Set(["Done", "Failed", "Denied", "Stopped"]);

export const RUN_ON_MACHINE = {
  name: "run_on_machine",
  description: "Run one shell command on a machine that the person attached or that is shared with them, and get what it wrote. For small things done on the spot: look at a disk, a log or a service, restart something, look a file up. Hand larger work whole to an agent program on that machine, with this same tool.",
  inputSchema: {
    type: "object",
    properties: {
      command: { type: "string", description: "The command, up to 2,000 characters. Several lines are a script. Nobody sits at a terminal there, so nothing can be typed into it." },
      machine: { type: "string", description: "What the machine is called, or its id. May be left out where there is only one." },
      folder: { type: "string", description: "Where the command starts. By default the home of the user there." },
      reason: { type: "string", description: "One sentence on what it is for. A person reads it where the command waits for their yes, and in the log." },
    },
    required: ["command"],
  },
};

/** `agentToken(ctx)` gives the token of a run's agent, and `read` tells `jobs.mjs` what the agent has seen of a job. */
export function machineRunner({ gateway, agentToken, read, wait = WAIT_MS }) {
  async function call(ctx, app, path, body, signal = ctx.signal) {
    const headers = { Authorization: `Bearer ${await agentToken(ctx)}`, ...(body ? { "Content-Type": "application/json", "Idempotency-Key": randomBytes(12).toString("hex") } : {}) };
    const answer = await fetch(`${gateway}${atGateway(ctx.forge.id, app)}/tdata/${path}`, { method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body), signal });
    const said = await answer.json().catch(() => null);
    if (!answer.ok) throw new Error(said?.why ?? said?.error ?? `Quicksilver answered ${answer.status}`);
    return said;
  }
  const pause = (ms, signal) => new Promise((done) => { const end = () => { clearTimeout(timer); signal.removeEventListener("abort", end); done(); }; const timer = setTimeout(end, ms); signal.addEventListener("abort", end); });

  /** The machine that is meant, of those that the person may use. Throws in words for the agent where that is none. */
  async function find(ctx, app, name) {
    const hosts = [];
    for (let page = "Host?$top=500"; page; ) {
      const said = await call(ctx, app, page);
      hosts.push(...said.rows);
      page = said.next ? `Host${said.next}&$top=500` : null;
    }
    const usable = hosts.filter(({ fields: f }) => f.status !== "Gone" && (f.keeper === ctx.user || f.everyone || f.people.includes(ctx.user)));
    const live = usable.filter(({ fields }) => fields.status === "Live");
    const names = live.map(({ fields }) => `"${fields.title}"`).join(", ");
    const which = live.length > 0 ? `These are live: ${names}.` : "None is live now.";
    if (usable.length === 0) throw new Error(`${ctx.name} has no machine here. They attach one in the app \`${app}\`.`);
    if (!name) {
      if (live.length === 1) return live[0];
      throw new Error(live.length > 1 ? `Say which machine. ${which}` : `No machine of theirs is live now: ${usable.map(({ fields }) => `"${fields.title}"`).join(", ")}. Its program has to run and it has to be admitted.`);
    }
    const said = name.trim().toLowerCase();
    const one = usable.find(({ id }) => id === name) ?? usable.find(({ fields }) => fields.title.trim().toLowerCase() === said);
    if (!one) throw new Error(`${ctx.name} can use no machine called "${name.slice(0, 60)}". ${which}`);
    if (one.fields.status !== "Live") throw new Error(`"${one.fields.title}" ${one.fields.status === "Away" ? "is away: its program is not running or cannot reach Quicksilver" : "was not admitted yet"}. ${which}`);
    return one;
  }

  /** What the tool answers, for the app that has the machines: the result of an MCP tool, and what the step of the run says. */
  return async function run(ctx, app, { command = "", machine = "", folder = "", reason = "" } = {}) {
    const answer = (text, said, isError = false) => ({ result: { content: [{ type: "text", text }], isError }, said });
    const line = String(command).replace(/\s+/g, " ").trim();
    const id = `run-${randomBytes(8).toString("hex")}`;
    let on = null;
    let f = null;
    try {
      on = await find(ctx, app, String(machine ?? ""));
      f = (await call(ctx, app, `Job('${id}')/App.exec`, { machine: on.id, folder: String(folder ?? ""), command: String(command), reason: String(reason ?? ""), turn: ctx.id })).fields;
      const asked = Date.now();
      while (!OVER.has(f.status) && !ctx.signal.aborted && Date.now() - asked < (f.status === "Waiting" ? Math.min(VOUCHED_MS, wait) : wait)) {
        await pause(Date.now() - asked < 5000 ? 250 : 1000, ctx.signal);
        if (!ctx.signal.aborted) f = (await call(ctx, app, `Job('${id}')`)).fields;
      }
    } catch (error) {
      if (!ctx.signal.aborted) return f ? answer(`The command was asked for as the job \`${id}\` in \`${app}\`, and what became of it could not be read just now: ${error.message}`, error.message, true) : answer(error.message, error.message, true);
    }
    if (ctx.signal.aborted) {
      // Whoever stopped the agent means what it was at, too.
      if (f && !OVER.has(f.status)) await call(ctx, app, `Job('${id}')/App.stop`, {}, AbortSignal.timeout(10_000)).catch(() => {});
      return answer("This was stopped.", "This was stopped.", true);
    }
    const where = `on ${on.fields.title}`;
    if (f.status === "Waiting") return answer(`This waits for a person's yes, as the job \`${id}\` in \`${app}\`. Say so and end your turn. You are told here once it has run, or was turned down.`, `Asked to run ${where}: ${line}`);
    if (f.status === "Queued") return answer(`"${on.fields.title}" has not taken this up yet: it may be asleep or without network. It stays asked for as the job \`${id}\` in \`${app}\`. Say so and end your turn. You are told here once it has ended.`, `Asked to run ${where}: ${line}`);
    if (f.status === "Running") return answer(`This still runs, as the job \`${id}\` in \`${app}\`. Say so and end your turn. You are told here once it has ended.${f.output ? `\nSo far it wrote:\n${f.output}` : ""}`, `Runs ${where}: ${line}`);
    read(ctx.id, ctx.forge.id, JSON.stringify({ id, values: f }));
    if (f.status !== "Done") return answer(`${{ Failed: "This failed", Denied: "A person turned this down", Stopped: "This was stopped" }[f.status]}${f.note ? `: ${f.note}` : "."}${f.output ? `\nIt had written:\n${f.output}` : ""}`, f.note || `${line} ${where} did not run to its end.`, true);
    return answer(`Exit ${f.exit} ${where}.${f.cut ? " What follows is the end of what it wrote." : ""}\n${f.output || "(It wrote nothing.)"}`, `Ran ${where}: ${line}`);
  };
}
