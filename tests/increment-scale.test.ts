// The annual increment scale, and when each award falls.
//
// The property under test: the scale says what it says and awards nothing.
// Every figure here is one somebody can check against the policy — RM90 for
// the first seven years, RM100 for the next seven, RM110 after that, in
// January for a first-half joiner and July for a second-half one, starting
// the year after they commenced.
import test from "node:test";
import assert from "node:assert/strict";
import {
  incrementForYear, incrementSchedule, describeSchedule, INCREMENT_SCALE,
} from "@/lib/payroll/increment-scale";

test("the bands are 90, 100 and 110, and they change where they are said to", () => {
  assert.equal(incrementForYear(1), 90);
  assert.equal(incrementForYear(7), 90, "the seventh year is still the first band");
  assert.equal(incrementForYear(8), 100, "the eighth opens the second");
  assert.equal(incrementForYear(14), 100);
  assert.equal(incrementForYear(15), 110, "and the fifteenth the last");
  assert.equal(incrementForYear(40), 110, "which has no end");
  assert.equal(incrementForYear(0), 0, "there is no year nought");
});

test("a January to June joiner is on the January cycle, from the next year", () => {
  const s = incrementSchedule("2023-03-15", { year: 2027, month: 1 })!;
  assert.equal(s.month, 1);
  assert.deepEqual(s.awards.map(a => a.year), [2024, 2025, 2026, 2027]);
  assert.equal(s.carried, 270, "three earlier awards at RM90");
  assert.equal(s.current, 90);
  assert.equal(s.total, 360);
});

test("a July to December joiner waits for the July after", () => {
  const s = incrementSchedule("2023-09-01", { year: 2027, month: 1 })!;
  assert.equal(s.month, 7);
  // January 2027 is still inside the period that opened in July 2026, so the
  // 2027 award has not fallen yet and the current figure is July 2026's.
  assert.deepEqual(s.awards.map(a => a.year), [2024, 2025, 2026]);
  assert.equal(s.current, 90, "July 2026's award, still the current one in January");
  assert.equal(s.carried, 180);
  assert.deepEqual([s.next.year, s.next.month, s.next.amount], [2027, 7, 90]);

  const later = incrementSchedule("2023-09-01", { year: 2027, month: 7 })!;
  assert.equal(later.total, 360, "and in July the fourth award lands");
});

test("nothing is due in the year somebody commences", () => {
  const s = incrementSchedule("2026-02-01", { year: 2026, month: 12 })!;
  assert.deepEqual(s.awards, []);
  assert.equal(s.carried, 0);
  assert.equal(s.current, 0);
  assert.deepEqual([s.next.year, s.next.amount], [2027, 90]);
  assert.match(describeSchedule(s), /No increment due yet/);
});

test("the bands accumulate across a long service", () => {
  // Commenced 2000, first award 2001, so by January 2026 there are 26:
  // seven at 90, seven at 100, twelve at 110.
  const s = incrementSchedule("2000-01-01", { year: 2026, month: 1 })!;
  assert.equal(s.awards.length, 26);
  assert.equal(s.total, 7 * 90 + 7 * 100 + 12 * 110);
  assert.equal(s.current, 110, "the twenty-sixth year is in the last band");
  assert.equal(s.carried, s.total - 110);
});

test("the award for the eighth year is the first at RM100", () => {
  const s = incrementSchedule("2018-01-01", { year: 2026, month: 1 })!;
  const eighth = s.awards.find(a => a.serviceYear === 8)!;
  assert.deepEqual([eighth.year, eighth.amount], [2026, 100]);
  assert.equal(s.carried, 7 * 90, "and everything before it was at RM90");
});

test("an override moves the cycle without moving the amounts", () => {
  const forced = incrementSchedule("2023-03-15", { year: 2027, month: 1 }, 7)!;
  assert.equal(forced.month, 7, "a T&C-carved exception");
  assert.equal(forced.awards.length, 3, "January 2027 is inside the July 2026 period");
  assert.equal(forced.total, 270);
});

test("no commencement date is answered with silence, not a guess", () => {
  assert.equal(incrementSchedule(null, { year: 2027, month: 1 }), null);
  assert.equal(incrementSchedule("not a date", { year: 2027, month: 1 }), null);
  assert.match(describeSchedule(null), /No commencement date/);
});

test("the scale is stated once and the bands do not overlap", () => {
  // A guard on the table itself: somebody editing the policy here should not
  // be able to leave a year uncovered or covered twice.
  let previous = 0;
  for (const band of INCREMENT_SCALE) {
    assert.ok(band.throughYear > previous, "each band ends after the one before");
    previous = band.throughYear;
  }
  assert.equal(previous, Number.POSITIVE_INFINITY, "and the last one never ends");
});
