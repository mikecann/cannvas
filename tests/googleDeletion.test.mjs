import assert from "node:assert/strict";
import test from "node:test";
import { googleDeletionHides } from "../convex/lib/googleDeletion.ts";

test("deleting a Dad to-do's Google task takes it off the wall", () => {
  assert.equal(googleDeletionHides({ assignee: "dad" }), true);
});

test("deleting the old Google copy of a to-do now Mum's or Josh's keeps theirs", () => {
  assert.equal(googleDeletionHides({ assignee: "mum" }), false);
  assert.equal(googleDeletionHides({ assignee: "josh" }), false);
});

test("a to-do already removed from the wall is left alone", () => {
  assert.equal(googleDeletionHides({ assignee: "dad", deletedAt: 1 }), false);
});
