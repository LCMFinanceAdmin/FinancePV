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
  incrementForYear, incrementSchedule, describeSchedule, scaleFor, INCREMENT_SCALES,
} from "@/lib/payroll/increment-scale";

/** The pastors' scale, which is the only one stated so far. */
const PASTOR = INCREMENT_SCALES.PASTOR;
/** Every call in this file is about a pastor unless it says otherwise. */
const asPastor = (commenced: string | null, year: number, month: number, override?: number) =>
  incrementSchedule(commenced, { year, month },
    { category: "PASTOR", incrementMonthOverride: override ?? null });

test("the bands are 90, 100 and 110, and they change where they are said to", () => {
  assert.equal(incrementForYear(1, PASTOR), 90);
  assert.equal(incrementForYear(7, PASTOR), 90, "the seventh year is still the first band");
  assert.equal(incrementForYear(8, PASTOR), 100, "the eighth opens the second");
  assert.equal(incrementForYear(14, PASTOR), 100);
  assert.equal(incrementForYear(15, PASTOR), 110, "and the fifteenth the last");
  assert.equal(incrementForYear(40, PASTOR), 110, "which has no end");
  assert.equal(incrementForYear(0, PASTOR), 0, "there is no year nought");
});

test("a January to June joiner is on the January cycle, from the next year", () => {
  const s = asPastor("2023-03-15", 2027, 1)!;
  assert.equal(s.month, 1);
  assert.deepEqual(s.awards.map(a => a.year), [2024, 2025, 2026, 2027]);
  assert.equal(s.carried, 270, "three earlier awards at RM90");
  assert.equal(s.current, 90);
  assert.equal(s.total, 360);
});

test("a July to December joiner waits for the July after", () => {
  const s = asPastor("2023-09-01", 2027, 1)!;
  assert.equal(s.month, 7);
  // January 2027 is still inside the period that opened in July 2026, so the
  // 2027 award has not fallen yet and the current figure is July 2026's.
  assert.deepEqual(s.awards.map(a => a.year), [2024, 2025, 2026]);
  assert.equal(s.current, 90, "July 2026's award, still the current one in January");
  assert.equal(s.carried, 180);
  assert.deepEqual([s.next.year, s.next.month, s.next.amount], [2027, 7, 90]);

  const later = asPastor("2023-09-01", 2027, 7)!;
  assert.equal(later.total, 360, "and in July the fourth award lands");
});

test("nothing is due in the year somebody commences", () => {
  const s = asPastor("2026-02-01", 2026, 12)!;
  assert.deepEqual(s.awards, []);
  assert.equal(s.carried, 0);
  assert.equal(s.current, 0);
  assert.deepEqual([s.next.year, s.next.amount], [2027, 90]);
  assert.match(describeSchedule(s), /No increment due yet/);
});

test("the bands accumulate across a long service", () => {
  // Commenced 2000, first award 2001, so by January 2026 there are 26:
  // seven at 90, seven at 100, twelve at 110.
  const s = asPastor("2000-01-01", 2026, 1)!;
  assert.equal(s.awards.length, 26);
  assert.equal(s.total, 7 * 90 + 7 * 100 + 12 * 110);
  assert.equal(s.current, 110, "the twenty-sixth year is in the last band");
  assert.equal(s.carried, s.total - 110);
});

test("the award for the eighth year is the first at RM100", () => {
  const s = asPastor("2018-01-01", 2026, 1)!;
  const eighth = s.awards.find(a => a.serviceYear === 8)!;
  assert.deepEqual([eighth.year, eighth.amount], [2026, 100]);
  assert.equal(s.carried, 7 * 90, "and everything before it was at RM90");
});

test("an override moves the cycle without moving the amounts", () => {
  const forced = asPastor("2023-03-15", 2027, 1, 7)!;
  assert.equal(forced.month, 7, "a T&C-carved exception");
  assert.equal(forced.awards.length, 3, "January 2027 is inside the July 2026 period");
  assert.equal(forced.total, 270);
});

test("no commencement date is answered with silence, not a guess", () => {
  assert.equal(asPastor(null, 2027, 1), null);
  assert.equal(asPastor("not a date", 2027, 1), null);
  assert.match(describeSchedule(null), /no commencement date to count from/);
});

// ── Crossing between scales ────────────────────────────────────────
//
// A parish worker who becomes a pastor starts again at year 1. The
// commencement date cannot say so — it is still the day they joined as a
// parish worker, and the yearly sheet, the thirteenth month and the joining
// month all read it — so the crossing point is its own column.

test("the count starts at the crossing point, not at the commencement date", () => {
  // Joined as a parish worker in January 2023, became a pastor on 1 November
  // 2026. Counting from 2023 would put four awards on him and RM270 carried;
  // the first award is in fact his first, in July 2027.
  const crossed = incrementSchedule("2023-01-01", { year: 2027, month: 7 },
    { category: "PASTOR", countFrom: "2026-11-01" })!;
  assert.equal(crossed.month, 7, "November is in the second half, so July");
  assert.equal(crossed.awards.length, 1);
  assert.equal(crossed.carried, 0, "nothing carried — this is year 1 of this scale");
  assert.equal(crossed.current, 90);

  const uncrossed = asPastor("2023-01-01", 2027, 7);
  assert.equal(uncrossed.carried, 270, "and without it, the old count stands");
});

test("nothing is due before the crossing point", () => {
  const s = incrementSchedule("2023-01-01", { year: 2027, month: 1 },
    { category: "PASTOR", countFrom: "2026-11-01" })!;
  assert.deepEqual(s.awards, [], "January 2027 is before the July the count opens on");
  assert.deepEqual([s.next.year, s.next.month, s.next.amount], [2027, 7, 90]);
});

test("a blank crossing point is the ordinary case and changes nothing", () => {
  for (const countFrom of [null, undefined, ""]) {
    const s = incrementSchedule("2023-01-01", { year: 2027, month: 1 },
      { category: "PASTOR", countFrom })!;
    assert.equal(s.carried, 270, "counted from the commencement date, as before");
  }
});

test("every scale is stated once and its bands do not overlap", () => {
  // A guard on the tables themselves: somebody adding the parish workers'
  // scale should not be able to leave a year uncovered or covered twice.
  for (const [category, scale] of Object.entries(INCREMENT_SCALES)) {
    let previous = 0;
    for (const band of scale) {
      assert.ok(band.throughYear > previous, `${category}: each band ends after the one before`);
      previous = band.throughYear;
    }
    assert.equal(previous, Number.POSITIVE_INFINITY, `${category}: the last band never ends`);
  }
});

// ── Whose scale ────────────────────────────────────────────────────
//
// A parish worker is on a different scale and nobody has said what it is.
// The answer must be silence, not the pastors' figures: fifteen parish
// workers and ten HQ staff are on this payroll, and their keyed increments
// — 15, 20, 25, 27, 35, 60 — look nothing like 90, 100, 110.

test("the parish workers' scale runs on the same bands at its own figures", () => {
  const PW = INCREMENT_SCALES.PARISH_WORKER;
  assert.equal(incrementForYear(1, PW), 60);
  assert.equal(incrementForYear(7, PW), 60);
  assert.equal(incrementForYear(8, PW), 70);
  assert.equal(incrementForYear(14, PW), 70);
  assert.equal(incrementForYear(15, PW), 80);

  // Commenced March 2019, so by January 2027 there are eight awards: seven
  // at 60 and the eighth at 70.
  const s = incrementSchedule("2019-03-01", { year: 2027, month: 1 },
    { category: "PARISH_WORKER" })!;
  assert.equal(s.awards.length, 8);
  assert.equal(s.carried, 7 * 60);
  assert.equal(s.current, 70, "the eighth year opens the second band");
});

test("the bands are shared and the money is not", () => {
  // All three scales step at the same years, and the three of them keep the
  // same distance apart in every band. Worth pinning: the shared boundaries
  // are what let one `incrementForYear` serve every scale, and both facts
  // would stop being true unannounced if a fourth stepped somewhere else.
  for (const year of [1, 7, 8, 14, 15, 30]) {
    const pastor = incrementForYear(year, INCREMENT_SCALES.PASTOR);
    const hq = incrementForYear(year, INCREMENT_SCALES.HQ_STAFF);
    const parish = incrementForYear(year, INCREMENT_SCALES.PARISH_WORKER);
    assert.equal(pastor - hq, 10, `year ${year}: a pastor is ten above HQ staff`);
    assert.equal(hq - parish, 20, `year ${year}: HQ staff twenty above a parish worker`);
  }
});

test("every category on the payroll has a scale", () => {
  // The three the directory holds for people who are paid. A record whose
  // directory link is missing falls through to silence, which is the point
  // of the next test rather than a gap in this one.
  for (const category of ["PASTOR", "PARISH_WORKER", "HQ_STAFF"]) {
    assert.ok(scaleFor(category), `${category} has a scale`);
  }
});

test("HQ staff sit between the two, on the same bands", () => {
  const HQ = INCREMENT_SCALES.HQ_STAFF;
  assert.deepEqual([1, 7, 8, 14, 15].map(y => incrementForYear(y, HQ)), [80, 80, 90, 90, 100]);
  const s = incrementSchedule("2019-03-01", { year: 2027, month: 1 },
    { category: "HQ_STAFF" })!;
  assert.equal(s.awards.length, 8);
  assert.equal(s.carried, 7 * 80);
  assert.equal(s.current, 90);
});

test("a category with no scale recorded gets no figures", () => {
  for (const category of ["VOLUNTEER", "SOMETHING_NEW"]) {
    assert.equal(scaleFor(category), null, `${category} has no scale`);
    assert.equal(
      incrementSchedule("2018-01-01", { year: 2027, month: 1 }, { category }), null,
      `${category} is answered with silence, not with the pastors' scale`);
  }
});

test("no category at all is the same silence", () => {
  assert.equal(scaleFor(null), null);
  assert.equal(scaleFor(undefined), null);
  assert.equal(incrementSchedule("2018-01-01", { year: 2027, month: 1 },
    { category: null }), null);
});

test("a volunteer has no scale, because a volunteer is not paid", () => {
  assert.equal(scaleFor("VOLUNTEER"), null);
});

test("the pastors' scale is reached by its category and no other way", () => {
  assert.deepEqual(scaleFor("PASTOR"), PASTOR);
  assert.equal(scaleFor("pastor"), null, "the category is a key, not a word to match loosely");
});
