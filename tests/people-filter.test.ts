import test from "node:test";
import assert from "node:assert/strict";
import { matchesFilter, matchesTags, inRange, ageYearsAt, serviceMonthsAt,
         describeFilter, EMPTY_FILTER, ANY,
         type FilterablePerson, type PersonFacts, type PeopleFilter } from "@/lib/payroll/people-filter";

const who = (o: Partial<FilterablePerson> = {}): FilterablePerson => ({
  status: "ACTIVE", employer_id: "lcm", is_pastor: false, is_staff: true,
  employment_type: "PERMANENT", posting_type: "OFFICE", epf_retiree_contract: false, ...o });
const facts = (o: Partial<PersonFacts> = {}): PersonFacts =>
  ({ gross: 3000, age: 40, serviceMonths: 60, haystack: "someone emp-001",
    contributesEpf: true, ...o });
const f = (o: Partial<PeopleFilter> = {}): PeopleFilter => ({ ...EMPTY_FILTER, ...o });
const ON = new Date("2026-12-18T00:00:00");

test("age is whole years, and a birthday not yet reached is a year younger", () => {
  assert.equal(ageYearsAt("1980-12-17", ON), 46, "birthday yesterday");
  assert.equal(ageYearsAt("1980-12-18", ON), 46, "birthday today");
  assert.equal(ageYearsAt("1980-12-19", ON), 45, "birthday tomorrow");
  assert.equal(ageYearsAt(null, ON), null);
  assert.equal(ageYearsAt("not a date", ON), null);
});

test("service is whole months, and the day of the month counts", () => {
  assert.equal(serviceMonthsAt("2026-12-18", ON), 0, "started today");
  assert.equal(serviceMonthsAt("2026-11-18", ON), 1);
  assert.equal(serviceMonthsAt("2026-11-19", ON), 0, "a day short of the month");
  assert.equal(serviceMonthsAt("2016-12-18", ON), 120, "ten years");
  assert.equal(serviceMonthsAt(null, ON), null);
});

test("a range with neither end set matches everything, blanks included", () => {
  assert.equal(inRange(5, ANY), true);
  assert.equal(inRange(null, ANY), true);
});

test("a blank fails any range that is set", () => {
  // The same reasoning that sorts an empty record last. Somebody with no date
  // of birth is not aged nought, and "under 30" must not collect them.
  assert.equal(inRange(null, { min: null, max: 30 }), false);
  assert.equal(inRange(null, { min: 30, max: null }), false);
});

test("ranges are inclusive at both ends", () => {
  assert.equal(inRange(3000, { min: 3000, max: 4000 }), true);
  assert.equal(inRange(4000, { min: 3000, max: 4000 }), true);
  assert.equal(inRange(2999.99, { min: 3000, max: 4000 }), false);
  assert.equal(inRange(4000.01, { min: 3000, max: 4000 }), false);
  assert.equal(inRange(9000, { min: 3000, max: null }), true, "open top");
  assert.equal(inRange(10, { min: null, max: 3000 }), true, "open bottom");
});

test("no tags selected means the tags do not filter", () => {
  assert.equal(matchesTags(who({ is_pastor: false, is_staff: false }), facts(), []), true);
});

test("tags in the SAME group widen each other", () => {
  // "Pastor and Staff" is one question with two answers: both rolls.
  const pastor = who({ is_pastor: true, is_staff: false });
  const staff = who({ is_pastor: false, is_staff: true });
  for (const p of [pastor, staff])
    assert.equal(matchesTags(p, facts(), ["PASTOR", "STAFF"]), true);
  assert.equal(matchesTags(who({ is_pastor: false, is_staff: false }), facts(),
    ["PASTOR", "STAFF"]), false);
});

test("tags in DIFFERENT groups narrow each other", () => {
  // The question this was built for: the pastors who have stopped paying
  // EPF. Plain OR answered it with every pastor AND everybody retired.
  const pastorNoEpf = who({ is_pastor: true });
  const pastorPaying = who({ is_pastor: true });
  const staffNoEpf = who({ is_pastor: false, is_staff: true });
  const tags = ["PASTOR", "NO_EPF"] as const;
  assert.equal(matchesTags(pastorNoEpf, facts({ contributesEpf: false }), tags), true);
  assert.equal(matchesTags(pastorPaying, facts({ contributesEpf: true }), tags), false,
    "a pastor still contributing is not wanted");
  assert.equal(matchesTags(staffNoEpf, facts({ contributesEpf: false }), tags), false,
    "and neither is a non-pastor who has stopped");
});

test("a retiree contract and the EPF question are different chips", () => {
  // One person holds the flag and is 69 — under the pastoral retirement
  // age — while four others have simply passed 70. Both stop paying EPF;
  // only one of them is on a retiree contract.
  const flagged = who({ epf_retiree_contract: true });
  const justOld = who({ epf_retiree_contract: false });
  assert.equal(matchesTags(flagged, facts({ contributesEpf: false }), ["RETIREE"]), true);
  assert.equal(matchesTags(justOld, facts({ contributesEpf: false }), ["RETIREE"]), false);
  assert.equal(matchesTags(justOld, facts({ contributesEpf: false }), ["NO_EPF"]), true);
});

test("an unknown age does not count as having stopped paying EPF", () => {
  assert.equal(matchesTags(who(), facts({ contributesEpf: null }), ["NO_EPF"]), false);
});

test("ticking Resigned shows former staff even while the toggle says Active", () => {
  // Otherwise the tag returns nothing under the default toggle and reads as
  // broken rather than as empty.
  const gone = who({ status: "RESIGNED" });
  assert.equal(matchesFilter(gone, facts(), f({ status: "ACTIVE", tags: ["RESIGNED"] }), false), true);
  assert.equal(matchesFilter(gone, facts(), f({ status: "ACTIVE" }), false), false,
    "and without the tag it is still hidden");
});

test("the ranges combine rather than replace one another", () => {
  const p = who({ is_pastor: true });
  const yes = f({ tags: ["PASTOR"], salary: { min: 2000, max: 4000 },
                  age: { min: 35, max: 55 }, service: { min: 24, max: null } });
  assert.equal(matchesFilter(p, facts(), yes, false), true);
  assert.equal(matchesFilter(p, facts({ age: 60 }), yes, false), false, "age out");
  assert.equal(matchesFilter(p, facts({ gross: 9000 }), yes, false), false, "salary out");
  assert.equal(matchesFilter(p, facts({ serviceMonths: 6 }), yes, false), false, "service out");
  assert.equal(matchesFilter(who(), facts(), yes, false), false, "not a pastor");
});

test("search still works, and is case and space insensitive", () => {
  const h = facts({ haystack: "adeline low hui ching emp-177 pastor" });
  assert.equal(matchesFilter(who(), h, f({ search: "  ADELINE " }), false), true);
  assert.equal(matchesFilter(who(), h, f({ search: "emp-177" }), false), true);
  assert.equal(matchesFilter(who(), h, f({ search: "nobody" }), false), false);
});

test("the description says what was asked for, in the units asked", () => {
  const d = describeFilter(f({ salary: { min: 3000, max: 5000 },
    age: { min: 50, max: null }, service: { min: 30, max: null } }));
  assert.ok(d.some(s => s.includes("RM3,000") && s.includes("RM5,000")), d.join(" | "));
  assert.ok(d.some(s => s.includes("50") && s.includes("above")), d.join(" | "));
  assert.ok(d.some(s => s.includes("2y 6m")), "30 months reads as 2y 6m — " + d.join(" | "));
});
