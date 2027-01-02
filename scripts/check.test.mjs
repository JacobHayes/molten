import assert from "node:assert/strict";
import { test } from "node:test";
import { covering, raisedWithoutReason } from "./check.mjs";

const times = (seconds, raised = {}, run = 100) => ({ run, raised, files: { "a.test.mjs": { seconds, covers: ["a/**"] } } });

test("a time goes down freely, and up only with a reason that was not there before", () => {
  assert.deepEqual(raisedWithoutReason(times(10), times(8)), []);
  assert.deepEqual(raisedWithoutReason(times(10), times(12)), ["a.test.mjs"]);
  assert.deepEqual(raisedWithoutReason(times(10), times(12, { "a.test.mjs": "It tries a real kernel now." })), []);
  const old = { "a.test.mjs": "An old reason." };
  assert.deepEqual(raisedWithoutReason(times(10, old), times(12, old)), ["a.test.mjs"]);
  assert.deepEqual(raisedWithoutReason(times(10), times(10, {}, 101)), ["run"]);
  assert.deepEqual(raisedWithoutReason({ run: 100, files: {} }, times(50)), [], "a new file has a time of its own");
});

test("what changed leads to what covers it, and what nothing covers to the first script", () => {
  const files = { "e2e/e2e.mjs": { covers: ["shell/**"] }, "templates/x/e2e.mjs": { covers: ["templates/x/**", "docs/x.md"] } };
  assert.deepEqual(covering(["templates/x/page.html"], files), ["templates/x/e2e.mjs"]);
  assert.deepEqual(covering(["templates/x/e2e.mjs", "shell/js/main.js"], files), ["e2e/e2e.mjs", "templates/x/e2e.mjs"]);
  assert.deepEqual(covering(["docs/other.md", "README.md"], files), []);
  assert.deepEqual(covering(["docs/x.md"], files), ["templates/x/e2e.mjs"]);
  assert.deepEqual(covering(["new/thing.mjs"], files), ["e2e/e2e.mjs"]);
});
