// How close a task is to its deadline.
//
// The property under test: days, not hours. A deadline here is a date
// somebody typed, so a task due Friday is due all of Friday — and nothing
// becomes overdue because the page was opened after six in the evening.
import test from "node:test";
import assert from "node:assert/strict";
import {
  daysUntil, urgencyOf, dueWords, dueDateLabel, byUrgency, needingReminder, SOON_DAYS,
} from "@/lib/tasks";

/** Late on a Tuesday, which is when the hours-not-days fault would show. */
const EVENING = new Date("2026-12-29T23:40:00");
const task = (due: string | null, done = false) => ({ due_date: due, done });

test("a deadline today is today, whatever the hour", () => {
  assert.equal(daysUntil("2026-12-29", EVENING), 0);
  assert.equal(urgencyOf(task("2026-12-29"), EVENING), "today");
  assert.equal(dueWords(task("2026-12-29"), EVENING), "due today");
});

test("yesterday is overdue, tomorrow is not", () => {
  assert.equal(urgencyOf(task("2026-12-28"), EVENING), "overdue");
  assert.equal(dueWords(task("2026-12-28"), EVENING), "overdue since yesterday");
  assert.equal(urgencyOf(task("2026-12-30"), EVENING), "soon");
  assert.equal(dueWords(task("2026-12-30"), EVENING), "due tomorrow");
});

test("soon has an edge, and it is where SOON_DAYS says", () => {
  const soon = new Date(EVENING); soon.setDate(soon.getDate() + SOON_DAYS);
  const later = new Date(EVENING); later.setDate(later.getDate() + SOON_DAYS + 1);
  assert.equal(urgencyOf(task(soon.toISOString().slice(0, 10)), EVENING), "soon");
  assert.equal(urgencyOf(task(later.toISOString().slice(0, 10)), EVENING), "later");
});

test("done beats every deadline", () => {
  // A task finished late is finished. A list that keeps shouting about it is
  // a list people stop reading.
  assert.equal(urgencyOf(task("2020-01-01", true), EVENING), "done");
  assert.equal(dueWords(task("2020-01-01", true), EVENING), "");
});

test("no deadline is its own state, not an overdue one", () => {
  assert.equal(daysUntil(null, EVENING), null);
  assert.equal(urgencyOf(task(null), EVENING), "none");
  assert.equal(dueWords(task(null), EVENING), "");
  assert.equal(dueDateLabel(null), "");
});

test("a date that is not one says nothing rather than guessing", () => {
  assert.equal(daysUntil("not a date", EVENING), null);
  assert.equal(dueDateLabel("not a date"), "");
});

test("several days late is counted", () => {
  assert.equal(dueWords(task("2026-12-20"), EVENING), "9 days overdue");
});

// ── The order it reads in ────────────────────────────────────────────────

test("the most pressing comes first and the done go last", () => {
  const rows = [
    task(null), task("2027-06-01"), task("2026-12-28"), task("2026-12-20", true),
    task("2026-12-29"), task("2026-12-31"),
  ];
  const order = [...rows].sort(byUrgency(EVENING)).map(r => urgencyOf(r, EVENING));
  assert.deepEqual(order, ["overdue", "today", "soon", "later", "none", "done"]);
});

test("two of the same urgency read in date order", () => {
  const sorted = [task("2026-12-31"), task("2026-12-30")].sort(byUrgency(EVENING));
  assert.deepEqual(sorted.map(t => t.due_date), ["2026-12-30", "2026-12-31"]);
});

// ── Who gets a reminder ──────────────────────────────────────────────────

test("a reminder goes out before the deadline, and while it is missed", () => {
  const rows = [task("2026-12-20"), task("2026-12-29"), task("2026-12-31"),
                task("2027-06-01"), task(null), task("2026-12-29", true)];
  const due = needingReminder(rows, EVENING);
  assert.deepEqual(due.map(t => t.due_date), ["2026-12-20", "2026-12-29", "2026-12-31"]);
});

test("a task with no deadline is never reminded about", () => {
  // A notification nobody asked for is the fastest way to teach somebody to
  // ignore the next one.
  assert.deepEqual(needingReminder([task(null)], EVENING), []);
});
