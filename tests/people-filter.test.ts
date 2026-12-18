import test from "node:test";
import assert from "node:assert/strict";
import { matchesFilter, hasAnyTag, inRange, ageYearsAt, serviceMonthsAt,
         describeFilter, EMPTY_FILTER, ANY,
         type FilterablePerson, type PersonFacts, type PeopleFilter } from "@/lib/payroll/people-filter";

const who = (o: Partial<FilterablePerson> = {}): FilterablePerson => ({
  status: "ACTIVE", employer_id: "lcm", is_pastor: false, is_staff: true,
  employment_type: "PERMANENT", posting_type: "OFFICE", epf_retiree_contract: false, ...o });
const facts = (o: Partial<PersonFacts> = {}): PersonFacts =>
  ({ gross: 3000, age: 40, serviceMonths: 60, haystack: "someone emp-001", ...o });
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
  assert.equal(hasAnyTag(who({ is_pastor: false, is_staff: false }), []), true);
});

test("several tags select ANY of them, not all", () => {
  // "either retired, resigned, Contract, Pastor, Staff" -- a contract pastor
  // and a permanent staff member are both wanted by Pastor + Staff.
  const pastor = who({ is_pastor: true, is_staff: false });
  const staff = who({ is_pastor: false, is_staff: true });
  for (const p of [pastor, staff]) assert.equal(hasAnyTag(p, ["PASTOR", "STAFF"]), true);
  assert.equal(hasAnyTag(who({ is_pastor: false, is_staff: false }), ["PASTOR", "STAFF"]), false);
});

test("retiree is the retired-contract flag, not a status", () => {
  // There is no RETIRED status in the schema. Migration 304's flag is what
  // EPF reads, and it is what this tag means.
  assert.equal(hasAnyTag(who({ epf_retiree_contract: true }), ["RETIREE"]), true);
  assert.equal(hasAnyTag(who({ epf_retiree_contract: false }), ["RETIREE"]), false);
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
