// What an agent that runs somewhere else is told about Molten, all of it made from `outside.md` and
// `runner/building.md`, which Molten's own agent is given too. It is handed over in four places:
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

export const GUIDE_URI = "molten://guide";
const TOPIC = "molten";

/** Short: some clients cut this off, and every one gives it to its agent whole at the start. */
const INSTRUCTIONS = `Molten is a home for small apps that a group of people build, change and use together. You act as the person whose key you have, with their role, in their one forge (a group and its apps).

Start with find_app, which lists the forge's apps. inspect_app says what an app keeps and which moves it takes, use_app makes a move, and search finds a record by its words.

Before you build or change an app, read Molten's guide whole: the resource ${GUIDE_URI}, or construction_manual with the topic "${TOPIC}". It says how apps and their pages are written here. construction_manual without a topic is about the language they are written in.

If a call is refused, that person may not do it. Say so, and do not look for a way around it.`;

/** The guide: who the agent is here, then how apps are built. */
export const outsideGuide = () => `${read("outside.md")}\n${read("../runner/building.md")}`;

/** What the connector says of itself, as its `--about` takes it. */
export const aboutFor = () => ({
  name: "molten",
  title: "Molten",
  instructions: INSTRUCTIONS,
  guides: [{ uri: GUIDE_URI, topic: TOPIC, about: "How apps and their pages are written in Molten, for an agent that came with a key. Read it before you build or change one.", text: outsideGuide() }],
});

const SKILL = {
  name: "molten",
  description: "Use, build and change the small apps of a Molten forge over its MCP server. Use when someone asks for an app, a list, a poll or a tracker for their household or group in Molten, asks to change one, or wants something read or written in one, and when the tools find_app, construct_app and set_app_interface are at hand.",
};

/** The skill: how to reach this Molten, and then the same guide. `address` is where its connector is. */
export const skillFor = (address) => `---
name: ${SKILL.name}
description: ${SKILL.description}
---

# Molten

This Molten's tools are those of the MCP server at ${address}. If you have none of them, ask your person to make you a key in Molten, under Settings, An agent of your own, which also shows the settings for an MCP client. The key is sent as a Bearer token. Never write it into a file that others read.

The server has the newest copy of what follows, as the resource \`${GUIDE_URI}\`.

${outsideGuide()}`;

/** Write what the connector and the gateway are started with into `dir`. Answers with `{ about, wellKnown }`, where they are. */
export function writeOutside(dir, address) {
  const [about, wellKnown] = [join(dir, "about.json"), join(dir, "well-known")];
  const text = skillFor(address);
  rmSync(wellKnown, { recursive: true, force: true });
  mkdirSync(join(wellKnown, "agent-skills", SKILL.name), { recursive: true });
  writeFileSync(join(wellKnown, "agent-skills", SKILL.name, "SKILL.md"), text);
  writeFileSync(join(wellKnown, "agent-skills/index.json"), JSON.stringify({
    $schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
    skills: [{ ...SKILL, type: "skill-md", url: `/.well-known/agent-skills/${SKILL.name}/SKILL.md`, digest: `sha256:${createHash("sha256").update(text).digest("hex")}` }],
  }));
  writeFileSync(about, JSON.stringify(aboutFor()));
  return { about, wellKnown };
}
