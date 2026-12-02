// Where somebody has served, and for how long altogether.
//
// The property under test: a posting with no dates is SAID to have no dates.
// Every row on the live payroll is one of those today — sixty-nine of them,
// none with a start date — so the tempting shortcuts are both live hazards:
// dating a posting from the day the person joined LCM, and leaving the
// undated ones out of a total that then looks complete.
import test from "node:test";
import assert from "node:assert/strict";
import {
  postingHistory, lcmService, involvementFrom, inYears, type PostingRow,
} from "@/lib/church/postings";

const TODAY = new Date("2026-12-02T00:00:00Z");
const at = (congregation: string, start: string | null, end: string | null = null): PostingRow =>
  ({ congregation, start_date: start, end_date: end });

test("a posting that has not ended runs to today", () => {
  const h = postingHistory([at("Permai", "2026-11-01")], TODAY);
  assert.equal(h.postings[0].current, true);
  assert.equal(h.postings[0].period, "Nov 2026 — present");
  assert.equal(h.postings[0].months, 1);
});

test("a posting that ended is counted to its end, not to today", () => {
  const h = postingHistory([at("Kajang", "2023-01-01", "2026-10-31")], TODAY);
  assert.equal(h.postings[0].current, false);
  assert.equal(h.postings[0].period, "Jan 2023 — Oct 2026");
  assert.equal(h.postings[0].months, 45, "January 2023 to October 2026");
});

test("the postings read newest first", () => {
  const h = postingHistory([
    at("Kajang", "2023-01-01", "2026-10-31"),
    at("Permai", "2026-11-01"),
    at("Klang", "2015-06-01", "2022-12-31"),
  ], TODAY);
  assert.deepEqual(h.postings.map(p => p.row.congregation), ["Permai", "Kajang", "Klang"]);
});

test("the cumulative total adds the postings up", () => {
  const h = postingHistory([
    at("Kajang", "2023-01-01", "2026-10-31"),
    at("Permai", "2026-11-01"),
  ], TODAY);
  assert.equal(h.countedMonths, 46);
  assert.equal(h.uncounted, 0);
  assert.equal(h.caveat, null, "nothing to warn about");
});

// ── The undated rows, which are all of them today ────────────────────────

test("a posting with no dates says so, rather than being given one", () => {
  const h = postingHistory([at("Kajang", null)], TODAY);
  assert.equal(h.postings[0].months, null);
  assert.equal(h.postings[0].period, "dates not recorded");
});

test("an ended posting with no start keeps the one date it has", () => {
  // The live case, made by the first transfer recorded against a posting
  // that was entered before there was anywhere to say when it began: the
  // end is known, the beginning is not. Calling that "dates not recorded"
  // would throw away the date somebody did key.
  const h = postingHistory([at("Kajang", null, "2026-10-31")], TODAY);
  assert.equal(h.postings[0].period, "until Oct 2026 · start not recorded");
  assert.equal(h.postings[0].months, null, "still nothing that can be added up");
  assert.equal(h.postings[0].current, false, "and it is over");
  assert.equal(h.uncounted, 1);
});

test("an undated posting is left out of the total AND said to be", () => {
  // The quiet failure this is written against: adding up only the dated
  // postings and presenting the sum as the person's service. It would look
  // complete and be short by however many years nobody keyed.
  const h = postingHistory([
    at("Permai", "2026-11-01"),
    at("Kajang", null),
  ], TODAY);
  assert.equal(h.countedMonths, 1, "only the one that can be counted");
  assert.equal(h.uncounted, 1);
  assert.match(h.caveat!, /1 posting has no dates on record/);
});

test("the caveat counts up, and reads as English either way", () => {
  const one = postingHistory([at("A", null)], TODAY);
  assert.match(one.caveat!, /^1 posting has no dates on record and is not counted/);
  const two = postingHistory([at("A", null), at("B", null)], TODAY);
  assert.match(two.caveat!, /^2 postings have no dates on record and are not counted/);
});

test("undated postings sort to the bottom, not into the sequence", () => {
  // There is no honest place for them in an order built on dates.
  const h = postingHistory([
    at("Undated", null),
    at("Permai", "2026-11-01"),
    at("Kajang", "2023-01-01", "2026-10-31"),
  ], TODAY);
  assert.deepEqual(h.postings.map(p => p.row.congregation),
    ["Permai", "Kajang", "Undated"]);
});

test("no postings at all is an empty history, not an error", () => {
  const h = postingHistory([], TODAY);
  assert.deepEqual(h.postings, []);
  assert.equal(h.countedMonths, 0);
  assert.equal(h.caveat, null);
});

// ── Where involvement begins ─────────────────────────────────────────────

test("involvement begins at the first posting, not at what was keyed", () => {
  const r = involvementFrom("2023-01-01", [
    at("Permai", "2026-11-01"),
    at("Kajang", "2019-03-01", "2026-10-31"),
  ]);
  assert.equal(r.from, "2019-03-01");
  assert.equal(r.source, "first posting");
  assert.match(r.disagreement!, /directory has them joining 2023-01-01/);
});

test("the directory stands in while the postings have no dates", () => {
  // Which is every posting on record today.
  const r = involvementFrom("2023-01-01", [at("Kajang", null)]);
  assert.equal(r.from, "2023-01-01");
  assert.equal(r.source, "directory");
  assert.equal(r.disagreement, null, "nothing to disagree with");
});

test("agreement is silence", () => {
  const r = involvementFrom("2019-03-01", [at("Kajang", "2019-03-01")]);
  assert.equal(r.from, "2019-03-01");
  assert.equal(r.disagreement, null);
});

test("nothing recorded anywhere is answered with nothing", () => {
  const r = involvementFrom(null, []);
  assert.deepEqual([r.from, r.source, r.disagreement], [null, "none", null]);
});

// ── Time with LCM, which a transfer does not reset ───────────────────────

test("service with LCM counts from joining, not from the current posting", () => {
  // The whole point of the award: somebody transferred three times is not
  // three people with short careers.
  const s = lcmService("2007-01-01", TODAY)!;
  assert.equal(s.months, 239);
  assert.match(s.label, /^Jan 2007 · 19 years 11 months with LCM$/);
});

test("no joining date is answered with nothing, not with nought years", () => {
  assert.equal(lcmService(null, TODAY), null);
  assert.equal(lcmService("not a date", TODAY), null);
});

test("years and months read the way somebody would say them", () => {
  assert.equal(inYears(0), "0 months");
  assert.equal(inYears(1), "1 month");
  assert.equal(inYears(12), "1 year");
  assert.equal(inYears(13), "1 year 1 month");
  assert.equal(inYears(26), "2 years 2 months");
});
