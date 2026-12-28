// Finding one person in a stack of statements.
import test from "node:test";
import assert from "node:assert/strict";
import { searchPeople, soleMatch } from "@/lib/payroll/employee-search";

const PEOPLE = [
  { full_name: "ADELINE LOW HUI CHING", emp_no: "EMP-177" },
  { full_name: "ALVIN TAN WEI JIANH",   emp_no: "EMP-155" },
  { full_name: "AMELIA A/P JALI",       emp_no: "EMP-156" },
  { full_name: "LOW KAR MUN",           emp_no: "EMP-203" },
  { full_name: "WILLOW SIM",            emp_no: "EMP-214" },
];

const names = (q: string) => searchPeople(PEOPLE, q).map(m => m.person.full_name);

test("a name that starts with the query comes first", () => {
  assert.deepEqual(names("low"), ["LOW KAR MUN", "ADELINE LOW HUI CHING", "WILLOW SIM"]);
});

test("a word inside the name beats a letter buried in one", () => {
  // Malaysian names are commonly written surname first and the person known
  // by a later word. "hui" must find ADELINE LOW HUI CHING.
  assert.deepEqual(names("hui"), ["ADELINE LOW HUI CHING"]);
});

test("a slash in A/P does not hide the word after it", () => {
  assert.deepEqual(names("jali"), ["AMELIA A/P JALI"]);
});

test("an employee number is matched, and ranks above every name", () => {
  const hits = searchPeople(PEOPLE, "EMP-203");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].person.full_name, "LOW KAR MUN");
  assert.equal(hits[0].kind, "emp-no");
});

test("a partial employee number works — it is read off other documents", () => {
  assert.deepEqual(searchPeople(PEOPLE, "177").map(m => m.person.emp_no), ["EMP-177"]);
});

test("the match carries where the person sits in the stack", () => {
  // This is what lets picking a suggestion jump straight to that statement.
  assert.equal(searchPeople(PEOPLE, "WILLOW")[0].index, 4);
});

test("capitals and stray spaces do not matter", () => {
  assert.deepEqual(names("  AdElInE  "), ["ADELINE LOW HUI CHING"]);
});

test("an empty box offers nothing", () => {
  assert.deepEqual(searchPeople(PEOPLE, ""), []);
  assert.deepEqual(searchPeople(PEOPLE, "   "), []);
});

test("a person is offered once, however many ways they match", () => {
  const hits = searchPeople([{ full_name: "LOW LOW LOW", emp_no: "EMP-LOW" }], "low");
  assert.equal(hits.length, 1);
});

test("the list is capped", () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ full_name: `LOW ${i}`, emp_no: `E${i}` }));
  assert.equal(searchPeople(many, "low").length, 8);
  assert.equal(searchPeople(many, "low", 3).length, 3);
});

test("a record with no name at all does not crash the search", () => {
  const hits = searchPeople([{ full_name: null, emp_no: null }, PEOPLE[0]], "low");
  assert.deepEqual(hits.map(m => m.person.full_name), ["ADELINE LOW HUI CHING"]);
});

test("one match is a sole match; two are not", () => {
  assert.equal(soleMatch(PEOPLE, "hui")?.person.full_name, "ADELINE LOW HUI CHING");
  assert.equal(soleMatch(PEOPLE, "low"), null);
  assert.equal(soleMatch(PEOPLE, "nobody"), null);
});
