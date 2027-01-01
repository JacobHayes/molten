// What an agent that runs somewhere else is told about Quicksilver, all of it made from `outside.md` and
// `runner/building.md`, which Quicksilver's own agent is given too. It is handed over in four places:
//
// - The connector says `INSTRUCTIONS` to every MCP client at the start, and has the whole guide as a resource and as
//   a topic of `construction_manual` (`aboutFor`, the file that `--about` names).
// - The gateway serves the guide as a skill that an agent can install (`skillFor`), under
//   `/.well-known/agent-skills/`, where the tools that install skills look (agentskills.io, discovery 0.2.0).
// - The steward keeps the guide in the record `Guide('building')`, for an agent that only looks at records.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const read = (name) => readFileSync(join(import.meta.dirname, name), "utf8");

export const GUIDE_URI = "qs://guide";
const TOPIC = "quicksilver";

/** Short: some clients cut this off, and every one gives it to its agent whole at the start. */
const INSTRUCTIONS = `Quicksilver is a home for small apps that a group of people build, change and use together. You act as the person who let you in, with their role, in their one forge (a group and its apps).

Start with find_app, which lists the forge's apps. inspect_app says what an app keeps and which moves it takes, use_app makes a move, and search finds a record by its words.

Before you build or change an app, read Quicksilver's guide whole: the resource ${GUIDE_URI}, or construction_manual with the topic "${TOPIC}". It says how apps and their pages are written here. construction_manual without a topic is about the language they are written in.

If a call is refused, that person may not do it. Say so, and do not look for a way around it.`;

/** The guide: who the agent is here, then how apps are built. */
export const outsideGuide = () => `${read("outside.md")}\n${read("../runner/building.md")}`;

/** What the connector says of itself, as its `--about` takes it. */
export const aboutFor = () => ({
  name: "quicksilver",
  title: "Quicksilver",
  instructions: INSTRUCTIONS,
  guides: [{ uri: GUIDE_URI, topic: TOPIC, about: "How apps and their pages are written in Quicksilver, for an agent that came with a key. Read it before you build or change one.", text: outsideGuide() }],
});

const SKILL = {
  name: "quicksilver",
  description: "Use, build and change the small apps of a Quicksilver forge over its MCP server. Use when someone asks for an app, a list, a poll or a tracker for their household or group in Quicksilver, asks to change one, or wants something read or written in one, and when the tools find_app, construct_app and set_app_interface are at hand.",
};

/** The skill: how to reach this Quicksilver, and then the same guide. `address` is where its connector is. */
export const skillFor = (address) => `---
name: ${SKILL.name}
description: ${SKILL.description}
---

# Quicksilver

This Quicksilver's tools are those of the MCP server at ${address}. If you have none of them, ask your person to add that address to you as an MCP server or connector: they are then sent to Quicksilver to let you in. If you cannot sign in that way, ask them for a key, which Quicksilver makes under Settings, An agent of your own, with the settings for an MCP client. The key is sent as a Bearer token. Never write it into a file that others read.

The server has the newest copy of what follows, as the resource \`${GUIDE_URI}\`.

${outsideGuide()}`;

/**
 * The Quicksilver apps that this server lets open its links, from the environment (scripts/dev.mjs says what of it). A
 * phone asks the server itself whether an app may, before it hands the app a link that somebody pressed. Answers with
 * `said`, which is what a browser is told (`apps` of `/.well-known/quicksilver`), and `files`, what a phone reads.
 */
export function clientApps(env = process.env) {
  const listed = (name, form, like) => (env[name] ?? "").split(",").map((one) => one.trim()).filter(Boolean).map((one) => {
    if (!form.test(one)) throw new Error(`${name} has "${one}" in it, and takes ${like}`);
    return one;
  });
  const apple = listed("QUICKSILVER_APPLE_APPS", /^[A-Z0-9]{10}\.[\w.-]+$/, "<team id>.<bundle id>, as in ABCDE12345.dev.example.quicksilver");
  const android = listed("QUICKSILVER_ANDROID_APPS", /^[\w.]+=([\dA-F]{2}:){31}[\dA-F]{2}$/i, "<package>=<SHA-256 of the certificate it is signed with>, as keytool writes it");
  const [get] = listed("QUICKSILVER_APP_URL", /^https:\/\/\S+$/, "an https address");
  if (apple.length + android.length === 0) return { said: null, files: {} };
  const shell = "/apps/quicksilver/ui/";
  return {
    said: { ...(apple.length > 0 && { apple: true }), ...(android.length > 0 && { android: true }), ...(get && { get }) },
    files: {
      // `webcredentials` lets the app's own frame make and use the passkeys of this server. `index.html` is what the app opens in the browser when the browser is to sign it in, so that one stays there.
      ...(apple.length > 0 && { "apple-app-site-association": { webcredentials: { apps: apple }, applinks: { details: [{ appIDs: apple, components: [{ "/": `${shell}index.html`, exclude: true }, { "/": shell }] }] } } }),
      ...(android.length > 0 && { "assetlinks.json": android.map((one) => one.split("=")).map(([name, print]) => ({ relation: ["delegate_permission/common.handle_all_urls"], target: { namespace: "android_app", package_name: name, sha256_cert_fingerprints: [print.toUpperCase()] } })) }),
    },
  };
}

/**
 * Write what the connector and the gateway are started with into `dir`, with `files` as they are beside the skills.
 * Answers with `{ about, wellKnown }`, where they are.
 */
export function writeOutside(dir, address, files = {}) {
  const [about, wellKnown] = [join(dir, "about.json"), join(dir, "well-known")];
  const text = skillFor(address);
  rmSync(wellKnown, { recursive: true, force: true });
  mkdirSync(join(wellKnown, "agent-skills", SKILL.name), { recursive: true });
  writeFileSync(join(wellKnown, "agent-skills", SKILL.name, "SKILL.md"), text);
  writeFileSync(join(wellKnown, "agent-skills/index.json"), JSON.stringify({
    $schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
    skills: [{ ...SKILL, type: "skill-md", url: `/.well-known/agent-skills/${SKILL.name}/SKILL.md`, digest: `sha256:${createHash("sha256").update(text).digest("hex")}` }],
  }));
  for (const [name, said] of Object.entries(files)) writeFileSync(join(wellKnown, name), JSON.stringify(said));
  writeFileSync(about, JSON.stringify(aboutFor()));
  return { about, wellKnown };
}
