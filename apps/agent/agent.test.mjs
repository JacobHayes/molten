// Who reads and changes a conversation, on a real node with the forge's people as the app's people.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { raise } from "./dev.mjs";

let up, ada, bob, cy;
const APP = "agent_1a2b3c";

before(async () => {
  up = await raise({ port: Number(process.env.MOLTEN_TEST_PORT ?? 18034), name: APP, harness: "none" });
  await up.join("p-bob", "Bob", "participant");
  await up.join("p-cy", "Cy", "viewer");
  [ada, bob, cy] = ["p-ada", "p-bob", "p-cy"].map((who) => () => up.person(who));
});
after(() => up?.stop());

const move = (who, id, name, input = {}) => up.move(who(), "Session", id, name, input, APP);
const read = (who, id) => up.read(who(), "Session", id, APP);
/** The sessions somebody is shown in a list: the rows that say anything of themselves. */
async function listed(who) {
  const said = await up.ask(who(), "GET", "tdata/Session?$top=500", undefined, APP);
  assert.equal(said.http, 200, JSON.stringify(said));
  return said.rows.filter((row) => Object.keys(row.fields ?? {}).some((name) => name !== "created" && name !== "updated")).map((row) => row.id);
}
const reads = async (who, id) => (await read(who, id)).fields?.owner !== undefined;

test("every role of the forge makes conversations, and somebody outside it makes none", async () => {
  for (const [who, id] of [[ada, "a1"], [bob, "b1"], [cy, "c1"]]) {
    const made = await move(who, id, "open", { title: "" });
    assert.equal(made.http, 200, JSON.stringify(made));
  }
  assert.equal((await read(ada, "a1")).fields.owner, "p-ada");
  assert.notEqual((await move(() => up.person("p-eve"), "e1", "open", { title: "" })).http, 200);
});

test("a conversation is its owner's alone until they share it", async () => {
  assert.ok(await reads(ada, "a1"));
  assert.equal((await move(ada, "a1", "rename", { title: "Plans" })).http, 200);
  for (const other of [bob, cy]) {
    assert.ok(!(await reads(other, "a1")), "a member of the forge who is not on the list reads nothing");
    assert.ok(!(await listed(other)).includes("a1"), "and is not shown it in a list");
  }
  assert.deepEqual(await listed(bob), ["b1"]);
  assert.ok(!(await reads(ada, "b1")), "an admin of the forge reads no more than anybody else");
  assert.ok(!(await listed(ada)).includes("b1"));
});

test("somebody on the list reads it, and off the list reads nothing again", async () => {
  assert.equal((await move(ada, "a1", "share", { people: ["p-bob"], askers: [] })).http, 200);
  assert.equal((await read(bob, "a1")).fields.title, "Plans");
  assert.deepEqual((await read(bob, "a1")).fields.shared_with, ["p-bob"]);
  assert.deepEqual((await listed(bob)).sort(), ["a1", "b1"]);
  assert.ok(!(await reads(cy, "a1")), "sharing with one person shares with nobody else");
  assert.ok(!(await listed(cy)).includes("a1"));

  assert.equal((await move(ada, "a1", "share", { people: ["p-cy"], askers: [] })).http, 200);
  assert.ok(!(await reads(bob, "a1")));
  assert.deepEqual(await listed(bob), ["b1"]);
  assert.ok(await reads(cy, "a1"));
  assert.equal((await move(ada, "a1", "share", { people: ["p-bob", "p-cy"], askers: [] })).http, 200);
});

test("the owner says who of the readers may also ask, and each of them is shown whether they may", async () => {
  assert.deepEqual((await read(bob, "a1")).fields.askers, [], "reading is not asking");
  assert.equal((await move(ada, "a1", "share", { people: ["p-bob", "p-cy"], askers: ["p-bob"] })).http, 200);
  for (const who of [ada, bob, cy]) assert.deepEqual((await read(who, "a1")).fields.askers, ["p-bob"]);
  assert.notEqual((await move(ada, "a1", "share", { people: ["p-cy"], askers: ["p-bob"] })).http, 200, "nobody asks in what they do not read");
  assert.notEqual((await move(ada, "a1", "share", { people: ["p-ada", "p-cy"], askers: ["p-ada"] })).http, 200, "the owner is not let into their own");
  assert.deepEqual((await read(ada, "a1")).fields.askers, ["p-bob"], "a share that is refused changes nothing");
  assert.notEqual((await move(bob, "a1", "share", { people: ["p-bob", "p-cy"], askers: ["p-bob", "p-cy"] })).http, 200, "somebody who may ask lets nobody else");
  assert.equal((await move(ada, "a1", "share", { people: ["p-cy"], askers: [] })).http, 200);
  assert.ok(!(await reads(bob, "a1")), "taken off the list, they read nothing, having been let ask or not");
  assert.equal((await move(ada, "a1", "share", { people: ["p-bob", "p-cy"], askers: ["p-bob"] })).http, 200);
});

test("nobody but the owner shares, renames or closes", async () => {
  for (const other of [bob, cy]) {
    assert.notEqual((await move(other, "a1", "share", { people: ["p-bob", "p-cy", "p-eve"], askers: [] })).http, 200);
    assert.notEqual((await move(other, "a1", "rename", { title: "Mine now" })).http, 200);
    assert.notEqual((await move(other, "a1", "close")).http, 200);
  }
  const now = (await read(ada, "a1")).fields;
  assert.deepEqual([now.title, now.status, [...now.shared_with].sort(), now.askers], ["Plans", "Open", ["p-bob", "p-cy"], ["p-bob"]]);
  assert.notEqual((await move(ada, "b1", "close")).http, 200, "an admin closes nobody else's");

  assert.equal((await move(ada, "a1", "share", { people: ["p-ada", "p-bob"], askers: ["p-bob"] })).http, 200);
  assert.deepEqual((await read(ada, "a1")).fields.shared_with, ["p-bob"], "the owner is in it without being on the list");
  assert.equal((await move(ada, "a1", "close")).http, 200);
  assert.equal((await read(bob, "a1")).fields.status, "Closed");
  assert.notEqual((await move(ada, "a1", "share", { people: [], askers: [] })).http, 200, "a closed conversation is shared with nobody new");
});

test("the owner reopens a closed conversation, as theirs alone, and shares it again", async () => {
  assert.notEqual((await move(ada, "b1", "reopen")).http, 200, "one that is open is not reopened");
  for (const other of [bob, cy]) assert.notEqual((await move(other, "a1", "reopen")).http, 200, "nobody else reopens it");
  assert.equal((await read(ada, "a1")).fields.status, "Closed");
  const again = (await move(ada, "a1", "reopen")).fields;
  assert.deepEqual([again.status, again.title, again.shared_with, again.askers], ["Open", "Plans", [], []]);
  assert.ok(!(await reads(bob, "a1")), "whoever it was shared with before is not let back in by that");
  assert.equal((await move(ada, "a1", "share", { people: ["p-bob"], askers: ["p-bob"] })).http, 200);
  assert.deepEqual((await read(bob, "a1")).fields.askers, ["p-bob"]);
  assert.equal((await move(ada, "a1", "close")).http, 200, "and it is closed again like any other");
});
