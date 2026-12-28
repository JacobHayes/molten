// Who reads and changes a conversation, on a real node with the forge's people as the app's people.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { raise } from "./dev.mjs";

let up, ada, bob, cy;
const APP = "agent_1a2b3c";

before(async () => {
  up = await raise({ port: Number(process.env.MOLTEN_TEST_PORT ?? 18040), name: APP, harness: "none" });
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
  assert.equal((await move(ada, "a1", "share", { people: ["p-bob"] })).http, 200);
  assert.equal((await read(bob, "a1")).fields.title, "Plans");
  assert.deepEqual((await read(bob, "a1")).fields.shared_with, ["p-bob"]);
  assert.deepEqual((await listed(bob)).sort(), ["a1", "b1"]);
  assert.ok(!(await reads(cy, "a1")), "sharing with one person shares with nobody else");
  assert.ok(!(await listed(cy)).includes("a1"));

  assert.equal((await move(ada, "a1", "share", { people: ["p-cy"] })).http, 200);
  assert.ok(!(await reads(bob, "a1")));
  assert.deepEqual(await listed(bob), ["b1"]);
  assert.ok(await reads(cy, "a1"));
  assert.equal((await move(ada, "a1", "share", { people: ["p-bob", "p-cy"] })).http, 200);
});

test("nobody but the owner shares, renames or closes", async () => {
  for (const other of [bob, cy]) {
    assert.notEqual((await move(other, "a1", "share", { people: ["p-bob", "p-cy", "p-eve"] })).http, 200);
    assert.notEqual((await move(other, "a1", "rename", { title: "Mine now" })).http, 200);
    assert.notEqual((await move(other, "a1", "close")).http, 200);
  }
  const now = (await read(ada, "a1")).fields;
  assert.deepEqual([now.title, now.status, [...now.shared_with].sort()], ["Plans", "Open", ["p-bob", "p-cy"]]);
  assert.notEqual((await move(ada, "b1", "close")).http, 200, "an admin closes nobody else's");

  assert.equal((await move(ada, "a1", "share", { people: ["p-ada", "p-bob"] })).http, 200);
  assert.deepEqual((await read(ada, "a1")).fields.shared_with, ["p-bob"], "the owner is in it without being on the list");
  assert.equal((await move(ada, "a1", "close")).http, 200);
  assert.equal((await read(bob, "a1")).fields.status, "Closed");
  assert.notEqual((await move(ada, "a1", "share", { people: [] })).http, 200, "a closed conversation is shared with nobody new");
});
