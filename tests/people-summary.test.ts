import test from "node:test";
import assert from "node:assert/strict";
import { summaryRow, summaryTotals, summaryCsv,
         type SummaryArgs, type SummaryRow } from "@/lib/payroll/people-summary";
import type { ContributionBand, RateConfig } from "@/lib/payroll/calc";

const RATES = {
  epf_ee_under60: 0.11, epf_er_under60: 0.16, epf_ee_over60: 0, epf_er_over60: 0.07,
  epf_ee_orang_asli: 0.11, epf_er_orang_asli: 0.13,
  socso_ee: 0.005, socso_er: 0.0175, socso_er_over60: 0.0125, socso_ceiling: 6000,
  eis_rate: 0.002, eis_ceiling: 6000,
  skbbk_ee: 0.0075, skbbk_ceiling: 6000, skbbk_from_month: 1,
  epf_wage_threshold: 5000, epf_er_under60_over_threshold: 0.15,
  epf_er_orang_asli_over_threshold: 0.12,
} as RateConfig;

// The real 2,700–2,800 band, as PERKESO prints it.
const BANDS = [{ wage_from: 2700, wage_to: 2800, socso_ee: 13.75, socso_er: 48.15,
  socso_er_over60: 34.4, eis: 5.5, skbbk: 20.65 }] as ContributionBand[];

const args = (o: Partial<SummaryArgs> = {}): SummaryArgs => ({
  person: {
    id: "a", emp_no: "EMP-177", full_name: "Someone", designation: "Pastor",
    posting: "Office", dob: "1986-01-01", is_orang_asli: false, is_foreigner: false,
    epf_foreigner_elected: false, epf_over60_contributing: false,
    epf_retiree_contract: false, skbbk_opted_out: false, epf_voluntary_ee_amount: null,
  },
  gross: 2800, payrollCategory: null, epl: 0, ptptn: 0, pcb: 0,
  age: 40, serviceMonths: 50,
  customItems: [], year: 2027, month: 1, rates: RATES, bands: BANDS, ...o });

test("the row is priced off PERKESO's schedule, not a percentage", () => {
  const r = summaryRow(args());
  assert.equal(r.socsoEe, 13.75, "the band, not 0.5% of 2,800");
  assert.equal(r.socsoEr, 48.15);
  assert.equal(r.eisEe, 5.5);
  assert.equal(r.skbbk, 20.65);
  assert.equal(r.epfEe, 308, "11% of 2,800");
});

test("net is gross less everything the employee pays", () => {
  const r = summaryRow(args({ pcb: 50, epl: 200, ptptn: 100 }));
  const taken = r.epfEe + r.socsoEe + r.eisEe + r.skbbk + r.pcb + r.epl + r.ptptn;
  assert.equal(r.net, Math.round((r.gross - taken) * 100) / 100);
  assert.equal(r.otherDeductions, 300, "EPL and PTPTN together");
});

test("employer cost is the gross plus the employer's own side", () => {
  const r = summaryRow(args());
  assert.equal(r.employerCost,
    Math.round((r.gross + r.epfEr + r.socsoEr + r.eisEr) * 100) / 100);
  assert.ok(r.employerCost > r.gross, "and it is more than the gross");
});

test("an opt-out shows no SKBBK but is otherwise unchanged", () => {
  const out = summaryRow(args({ person: { ...args().person, skbbk_opted_out: true } }));
  assert.equal(out.skbbk, 0);
  assert.equal(out.socsoEe, 13.75);
});

test("someone past 60 pays no employee SOCSO but still pays SKBBK", () => {
  // The Second Category row of the schedule carries SKBBK too.
  const old = summaryRow(args({ person: { ...args().person, dob: "1960-01-01" } }));
  assert.equal(old.socsoEe, 0);
  assert.equal(old.socsoEr, 34.4, "employment injury only");
  assert.equal(old.skbbk, 20.65);
});

test("totals add the rows up and count them", () => {
  const rows = [summaryRow(args()), summaryRow(args({ person: { ...args().person, id: "b" }, pcb: 25 }))];
  const t = summaryTotals(rows);
  assert.equal(t.people, 2);
  assert.equal(t.gross, 5600);
  assert.equal(t.pcb, 25);
  assert.equal(t.socsoEe, 27.5);
});

test("totals of nothing are zero, not NaN", () => {
  const t = summaryTotals([]);
  assert.equal(t.people, 0);
  assert.equal(t.gross, 0);
  assert.equal(t.net, 0);
});

test("the CSV has a header, every row, and a total line", () => {
  const rows = [summaryRow(args())];
  const csv = summaryCsv(rows, ["LCM payroll summary"]);
  const lines = csv.split("\r\n");
  assert.equal(lines[0], "LCM payroll summary");
  assert.ok(lines[2].startsWith("Emp No,Name"), lines[2]);
  assert.ok(lines[2].includes("Age,Service,Service (months)"), lines[2]);
  assert.ok(lines[3].includes("4y 2m"), "50 months reads as 4y 2m — " + lines[3]);
  assert.ok(lines[3].includes("EMP-177"), lines[3]);
  assert.ok(lines[lines.length - 1].includes("TOTAL (1)"), lines[lines.length - 1]);
});

test("a comma in a name does not shift every column after it", () => {
  const r: SummaryRow = { ...summaryRow(args()), name: "SIA YEW WEE, KELVIN" };
  const row = summaryCsv([r]).split("\r\n")[1];
  assert.ok(row.includes('"SIA YEW WEE, KELVIN"'), row);
  // Header and row must still agree on how many columns there are.
  const count = (s: string) => s.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).length;
  const header = summaryCsv([r]).split("\r\n")[0];
  assert.equal(count(row), count(header));
});

test("money is written to two decimals, so a spreadsheet reads it as money", () => {
  const row = summaryCsv([summaryRow(args({ gross: 2800 }))]).split("\r\n")[1];
  assert.ok(row.includes("2800.00"), row);
  assert.ok(row.includes("13.75"), row);
});
