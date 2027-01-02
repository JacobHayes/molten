// Reaching an agent program on a machine of a forge: the way of a model connection that names a machine and a program
// and holds no key. The runner opens a `Session` in the app that the forge uses for machines, which the app allows where the
// connection's owner may use that machine, and talks with the machine's program over that record's live channel
// (`system/channel.mjs`). What they say is `harness/remote.mjs`'s.
import { randomBytes } from "node:crypto";
import { atGateway, atPages, providerOf } from "../system/address.mjs";
import { openTalk } from "../system/channel.mjs";

/** How long a machine that is said to be there may take to answer, and how long it may be silent once it has. */
const FIRST_MS = 15_000;
const SILENT_MS = 60_000;

/** `quicksilver` asks the node as the runner, and `token()` is the runner's own. */
export function machines({ gateway, quicksilver, token, first = FIRST_MS, silent = SILENT_MS }) {
  /**
   * How the program of a connection is reached for a run of `person`: `reach` for the harness, and `at()`, what the machine is called, once
   * it was looked for. It throws with the kind `away` where the machine is not there now.
   */
  return function reaches({ forge, owner, title }, { machine, program }, person, run = "") {
    let called = "";
    const away = (why) => Object.assign(new Error(why), { kind: "away", plain: `${why} "${title}" cannot answer until it is back.` });
    const reach = async ({ onMessage, onLost }) => {
      const app = providerOf((await quicksilver("GET", `Forge('${encodeURIComponent(forge)}')`)).fields, "machines");
      if (!app) throw Object.assign(new Error("the forge has no app with machines"), { kind: "away", plain: `This forge has no app with machines any more, and "${title}" runs on one.` });
      const where = atGateway(forge, app);
      const host = await quicksilver("GET", `Host('${encodeURIComponent(machine)}')`, undefined, where).catch((error) => { if (error.status) return null; throw error; });
      if (!host?.fields || host.fields.status === "Gone") throw Object.assign(new Error("the machine is not in this forge any more"), { kind: "away", plain: `The machine that "${title}" runs on is not in this forge any more.` });
      called = host.fields.title;
      if (host.fields.status !== "Live") throw away(`The machine ${called} is away.`);
      const id = randomBytes(12).toString("hex");
      await quicksilver("POST", `Session('${id}')/App.open`, { machine, program, requester: owner, person, run }, where).catch((error) => { throw /away/.test(error.message) ? away(`The machine ${called} is away.`) : Object.assign(error, { plain: error.message }); });
      const talk = openTalk({
        address: `${gateway.replace(/^http/, "ws")}${atPages(forge, app)}/ws/Session/${id}`, token,
        from: host.fields.keeper, lostAfter: silent, onMessage, onLost: () => { shut(); onLost(away(`The machine ${called} stopped answering.`)); },
      });
      const shut = () => { talk.close(); quicksilver("POST", `Session('${id}')/App.close`, {}, where).catch(() => {}); };
      let timer;
      const met = await Promise.race([talk.met, new Promise((done) => { timer = setTimeout(done, first, false); })]);
      clearTimeout(timer);
      if (!met) { shut(); throw away(`The machine ${called} does not answer.`); }
      return { send: talk.send, close: shut };
    };
    return { reach, at: () => called };
  };
}
