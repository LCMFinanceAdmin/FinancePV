// Which statements come out of the printer. Not a layout question.

import test from "node:test";
import assert from "node:assert/strict";
import { chosenCount, isChosen, setMany, toggleOne, type Pickable } from "@/lib/payroll/batch-selection";

const P: Pickable[] = [
  { id: "a", printable: true },
  { id: "b", printable: true },
  { id: "c", printable: false },   // no salary on record
  { id: "d", printable: true },
];

test("the default is everybody who has something to print", () => {
  assert.equal(chosenCount(P, null), 3);
  assert.equal(isChosen(P[0], null), true);
});

test("somebody with no salary is never in the batch, default or not", () => {
  assert.equal(isChosen(P[2], null), false);
  assert.equal(isChosen(P[2], new Set(["c"])), false);
  assert.equal(chosenCount(P, new Set(["a", "c"])), 1, "c does not count");
});

test("unticking one person turns the default into the rest", () => {
  const next = toggleOne(P, null, "b");
  assert.deepEqual([...(next ?? [])].sort(), ["a", "d"]);
  assert.equal(chosenCount(P, next), 2);
});

test("ticking the last one back on restores the default", () => {
  // Not cosmetic: a set that happens to hold everybody stops following the
  // list, so somebody added by the filter behind the window would be left
  // out in silence. The default is a state, and it is restored.
  const less = toggleOne(P, null, "b");
  assert.equal(toggleOne(P, less, "b"), null);
});

test("a person with nothing to print cannot be ticked on", () => {
  assert.equal(toggleOne(P, null, "c"), null, "the default is left alone");
  const some = new Set(["a"]);
  assert.deepEqual([...(toggleOne(P, some, "c") ?? [])], ["a"]);
});

test("an id that is not on the list changes nothing", () => {
  assert.equal(toggleOne(P, null, "nobody"), null);
});

test("None clears the batch", () => {
  assert.equal(chosenCount(P, setMany(P, null, P, false)), 0);
});

test("None against a search clears only what was shown", () => {
  // Somebody who typed three letters means those three, not the whole year.
  const shown = [P[0]];
  const next = setMany(P, null, shown, false);
  assert.deepEqual([...(next ?? [])].sort(), ["b", "d"]);
});

test("All against a search adds to what is already ticked", () => {
  const next = setMany(P, new Set(["a"]), [P[1]], true);
  assert.deepEqual([...(next ?? [])].sort(), ["a", "b"]);
});

test("All over everybody comes back to the default", () => {
  assert.equal(setMany(P, new Set([]), P, true), null);
});

test("a list where nobody can print has an empty default", () => {
  const none: Pickable[] = [{ id: "x", printable: false }];
  assert.equal(chosenCount(none, null), 0);
});
