// `molten sign-in`: how people may sign in to a server besides with a link, and which Tailscale login is its owner's.
// It writes the record that the owner's Settings write, which the gateway reads at each sign-in: docs/signing-in.md.
import { createHash, randomBytes } from "node:crypto";
import { isIPv4 } from "node:net";
import { OWN_AT_NODE } from "../system/address.mjs";
import { call, nameOf, ownership, Trouble } from "./install.mjs";

const USE = `\`molten sign-in\` shows how people sign in. To change it:
  molten sign-in passkeys on|off
  molten sign-in tailscale on [--proxy <address>] [--direct] [--owner <login>]
  molten sign-in tailscale off`;

/** An IPv4 address, or a range of them as `10.0.0.0/8`, as the gateway reads it. */
export function isRange(text) {
  const [address, bits, ...rest] = text.split("/");
  return rest.length === 0 && isIPv4(address) && (bits === undefined || (/^\d{1,2}$/.test(bits) && Number(bits) <= 32));
}

/** The record that a Tailscale login is somebody's by. The gateway makes the id the same way (its `way_id`). */
export const loginAt = (login) => `tailscale-${createHash("sha256").update(login.trim().toLowerCase()).digest("hex")}`;

const system = (install, own) => {
  const ask = (method, path, body) => call(install.at.node, own.system, method, `${OWN_AT_NODE}/${path}`, body);
  return {
    read: (record, id) => ask("GET", `${record}('${id}')`),
    list: (query) => ask("GET", `tdata/${query}`),
    async move(record, id, name, input) {
      const said = await ask("POST", `${record}('${id}')/App.${name}`, input);
      if (said.status !== 200) throw new Trouble(`nothing more was changed: ${said.body?.why ?? said.status}`);
      return said.body.fields;
    },
  };
};

async function show(install, own, say) {
  const { passkeys, proxies = [], direct } = own;
  say(`Passkeys   ${passkeys ? "on, at an https address with a name" : "off"}`);
  say(`Tailscale  ${proxies.length || direct ? "on" : "off"}`);
  for (const address of proxies) say(`             the proxy at ${address} says who somebody is`);
  if (direct) say("             Tailscale is asked who opens Molten at this machine's Tailscale address");
  if (!own.owner) return say("Owner      nobody yet");
  const theirs = (await system(install, own).list(`WayIn?$filter=${encodeURIComponent(`who eq '${own.owner}'`)}`)).body?.rows ?? [];
  say(`Owner      ${await nameOf(install, own.owner) ?? "somebody who has no forge here yet"}${theirs.length ? "" : ", who signs in with a link (`molten owner-link`)"}`);
  for (const { fields: { provider, title } } of theirs) say(`             ${provider === "passkey" ? `the passkey “${title}”` : `${title} on Tailscale`}`);
}

/** Make a Tailscale login the owner's. Whoever has it is the owner from then on, also of a server that has none yet. */
async function giveTo(login, install, own, say) {
  const at = system(install, own);
  const subject = login.trim().toLowerCase();
  if (!subject || /\s/.test(subject)) throw new Trouble("--owner takes a Tailscale login, as `tailscale status` shows it");
  const id = loginAt(subject);
  const was = (await at.read("WayIn", id)).body?.fields;
  if (was?.who && was.who !== own.owner) throw new Trouble(`${subject} is how ${await nameOf(install, was.who) ?? "somebody else"} signs in here, who is not the owner`);
  const owner = own.owner ?? `p-${randomBytes(12).toString("hex")}`;
  if (!own.owner) await at.move("Install", "main", "claim_for", { who: owner });
  if (!was) await at.move("WayIn", id, "link", { who: owner, provider: "tailscale", subject, title: subject, key: "", host: "" });
  else if (!was.who) await at.move("WayIn", id, "link_again", { who: owner, title: subject, key: "", host: "" });
  say(`${subject} on Tailscale signs in as ${own.owner ? await nameOf(install, owner) ?? "the owner" : "the owner of this server, which had none"}.`);
}

/** `find(what)` answers with the install, once somebody said yes to `what` if it says something. */
export async function signIn([what, turn, ...more], { proxy = [], direct, owner }, { find, say }) {
  if (what === undefined) {
    const install = await find();
    return show(install, await ownership(install), say);
  }
  if (!["passkeys", "tailscale"].includes(what) || !["on", "off"].includes(turn) || more.length) throw new Trouble(USE);
  const on = turn === "on";
  if ((what === "passkeys" || !on) && (proxy.length || direct || owner !== undefined)) throw new Trouble(USE);
  for (const address of proxy) if (!isRange(address)) throw new Trouble(`${address} is no IPv4 address. Write it as 10.0.0.2, or a range as 10.0.0.0/8`);
  const install = await find(what === "passkeys" ? `lets people sign in with passkeys${on ? "" : " no more"}` : `lets people sign in through Tailscale${on ? "" : " no more"}`);
  const own = await ownership(install);
  const now = { passkeys: own.passkeys, proxies: own.proxies ?? [], direct: own.direct };
  const next = what === "passkeys" ? { ...now, passkeys: on }
    : on ? { ...now, proxies: [...new Set([...now.proxies, ...proxy])], direct: now.direct || !!direct }
      : { ...now, proxies: [], direct: false };
  if (what === "tailscale" && on && !next.proxies.length && !next.direct) throw new Trouble("say where Tailscale says who somebody is: `--proxy 127.0.0.1` for `tailscale serve` on this machine, `--proxy <address>` for another proxy, or `--direct` when Molten itself listens on a Tailscale address");
  await system(install, own).move("Install", "main", "set_sign_in", next);
  if (owner !== undefined) await giveTo(owner, install, own, say);
  await show(install, await ownership(install), say);
}
