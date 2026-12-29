// The salary statement at the size the screen draws it, against the size it
// prints, so the trade can be looked at rather than argued about.
//
//   npm run preview:sheet-width
//
// WHY. The statement is A4 landscape -- 1123 pixels across -- and the window
// it is read in, with the app's own chrome beside it, often is not, so Finance
// was reading a row of figures through a horizontal scrollbar. Drawing it at
// four fifths puts the whole row on the screen and makes every figure on it a
// fifth smaller. Whether that is a good trade is a question about legibility,
// and legibility is not a thing a test can answer.
//
// This is the real components/payroll/yearly-sheet-view under the real
// lib/payroll/sheet-print stylesheet, drawn through the real
// lib/payroll/sheet-paper helpers. Nothing here is a copy of any of them.
//
// WHAT IT CANNOT SHOW. The fit -- the scale at which a particular statement
// lands on one page -- is measured in a browser against laid-out type, and
// there is no browser here. Two plausible fits are drawn instead and both are
// labelled: a short statement and a long one. The viewing size is what this
// page is about, and that part is exact.
//
// Invented people. Writes nothing to the project.

import { createElement as h, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { YearlySheetView } from "../components/payroll/yearly-sheet-view.tsx";
import { SHEET_PRINT_CSS } from "../lib/payroll/sheet-print.ts";
import { PAPER, paperStyle, sheetStyle } from "../lib/payroll/sheet-paper.ts";
import { FIT, SCREEN_ZOOM, zoomLabel } from "../lib/payroll/sheet-zoom.ts";
import {
  calcLine, grossBreakdownForMonth, grossForMonth, monthDays, type ContributionBand,
} from "../lib/payroll/calc.ts";
import type {
  PayrollEmployee, PayrollSalary, PayrollEmployeeCustomItem,
} from "../lib/types.ts";

const YEAR = 2026;

// One band, covering the invented wage. The real schedule is PERKESO's and
// lives in the database; this only has to be the right shape.
const BANDS: ContributionBand[] = [{
  wage_from: 3700, wage_to: 3800,
  socso_ee: 18.65, socso_er: 65.25, socso_er_over60: 46.6,
  eis: 7.45, skbbk: 27.95,
}];

const emp = {
  id: "preview", emp_no: "EMP-177", full_name: "ADELINE LOW HUI CHING",
  designation: "Pastor", ic_no: "700611065450", dob: "1970-06-11",
  date_commenced: "2022-04-01", confirmed_on: "2022-07-01",
  posting_type: "CHURCH", church_name: "Bangsar Lutheran Church", department: "",
  marital_status: "Married", spouse_working: false,
  is_pastor: true, is_orang_asli: false, employment_type: "PERMANENT",
  epf_voluntary_ee_amount: 0, skbbk_opted_out: false, increment_month_override: null,
  epf_no: "13033489", bank_name: "Malayan Banking Berhad", bank_acct: "112204146936",
} as unknown as PayrollEmployee;

const salary = {
  base_salary: 2130, increment_carried: 300, increment_current: 100,
  experience_bonus: 180, family_allowance: 120, stm_allowance: 0,
  effective_from: `${YEAR}-01-01`,
} as unknown as PayrollSalary;

// Two custom items: an allowance that is part of the gross, which the
// make-up block has to find there, and a deduction that is not, which only
// the block beside it can explain.
const item = (m: number, n: number, label: string,
              type: "allowance" | "deduction", amount: number, inGross: boolean) => ({
  id: `c${m}-${n}`, employee_id: "preview", year: YEAR, month: m,
  label, type, amount, in_gross: inGross, in_thirteenth: false,
  is_recurring: true, recur_until_year: null, recur_until_month: null,
  created_by: null, created_at: "",
} as PayrollEmployeeCustomItem);
const customItemsByMonth: Record<number, PayrollEmployeeCustomItem[]> = {};
for (let m = 1; m <= 12; m++) {
  customItemsByMonth[m] = [
    item(m, 1, "COLA", "allowance", 180, true),
    item(m, 2, "Welfare fund", "deduction", 25, false),
  ];
}

const monthLines = Array.from({ length: 12 }, (_, i) => {
  const month = i + 1;
  return calcLine({
    gross: grossForMonth(salary, emp.date_commenced, month, false, null,
      monthDays(emp.date_commenced, null, YEAR, month),
      { year: YEAR, effectiveFrom: salary.effective_from }),
    age: 56, month, payrollCategory: "HQ_STAFF", isOrangAsli: false,
    // A loan under repayment, a PTPTN deduction and a fortnight unpaid in
    // September: between them they fill every row the block beside the
    // make-up can draw.
    voluntaryEpf: 0, manualPcb: 0,
    eplDeduction: 280, ptptnDeduction: 120,
    unpaidLeave: { days: month === 9 ? 14 : 0, daysInMonth: new Date(YEAR, month, 0).getDate() },
    is13thMonth: false, bands: BANDS,
    customItems: [
      { label: "COLA", type: "allowance" as const, amount: 180, inGross: true },
      { label: "Welfare fund", type: "deduction" as const, amount: 25, inGross: false },
    ],
  });
});

const grossParts = Array.from({ length: 12 }, (_, i) => {
  const month = i + 1;
  return grossBreakdownForMonth(
    salary, emp.date_commenced, month, false, null,
    monthDays(emp.date_commenced, null, YEAR, month),
    { year: YEAR, effectiveFrom: salary.effective_from },
  );
});

// The awkward case rather than a tidy one, the way the other statement
// preview does it. A career older than the engagement being paid, so the
// profile carries the long "current engagement" note; a posting with no
// dates, which is how sixty-nine of the rows in production were entered.
// Both are text that wraps, and wrapping is what the narrowed bands above
// the table cost height to.
const postings = [
  { congregation: "Bangsar Lutheran Church", role: "Pastor", start_date: "2022-04-01", end_date: null, is_primary: true },
  { congregation: "Petaling Jaya Lutheran Church", role: "Assistant Pastor", start_date: "2012-06-01", end_date: "2022-03-31", is_primary: false },
  { congregation: "Kajang Lutheran Church", role: "Vicar", start_date: null, end_date: null, is_primary: false },
];

const sheetProps = {
  emp, year: YEAR, monthLines,
  thirteenth: monthLines[11], pcbArr: monthLines.map(l => l.pcb),
  customItemsByMonth, effMonth: 1, grossParts,
  qualificationLabel: "Bachelor of Divinity", qualificationAmount: 2130,
  ptptnClosing: null,
  adjustments: [] as never, loans: [] as never,
  dateJoined: "2012-06-01", postings,
  producedStamp: "28 Dec 2026, 09:00 AM",
};

/**
 * One drawn page.
 *
 * `fit` is the scale the measuring would have found for a statement of this
 * length; `zoom` is the viewing size on top of it. The visible width is the
 * paper's, times the zoom, whatever the fit -- the fit decides how small the
 * type inside it ends up, which is the thing worth looking at.
 */
const page = (fit: number, zoom: number, note: string) =>
  h("figure", { className: "m-0 mb-10" },
    h("figcaption", { className: "mb-2 text-xs text-stone-600" },
      h("b", null, `${zoomLabel(zoom)}`),
      ` — paper ${Math.round(PAPER.width * zoom)}px across, figures about `,
      h("b", null, `${(22 * fit * zoom).toFixed(1)}px`),
      ` · ${note}`),
    h("div", {
      className: "bg-white shadow-[0_2px_16px_rgba(22,51,94,0.18)]",
      // Clipped here and nowhere else. In the app the fit is measured, so
      // the sheet lands inside the paper; these fits are guesses, and a
      // statement spilling out of its page would otherwise be drawn over the
      // next panel down. What is cut off is the bottom of a guess, not a
      // page the app would ever draw.
      style: { ...paperStyle(zoom), overflow: "hidden" },
    }, h(YearlySheetView, { ...sheetProps, style: sheetStyle(fit, zoom) })));

// A short statement and a long one. The long one fits only at a smaller
// scale, which is where the type gets tight and the trade is real.
const body = renderToStaticMarkup(h(Fragment, null,
  h("h2", { className: "mb-3 mt-2 text-sm font-semibold text-stone-700" },
    "A statement that fits comfortably (fit 0.57)"),
  page(0.57, FIT, "the size it prints"),
  page(0.57, SCREEN_ZOOM, "the size the screen now draws it"),
  h("h2", { className: "mb-3 mt-2 text-sm font-semibold text-stone-700" },
    "A long one, squeezed harder onto its page (fit 0.45)"),
  page(0.45, FIT, "the size it prints"),
  page(0.45, SCREEN_ZOOM, "the size the screen now draws it"),
));

const html = `<!doctype html><meta charset="utf-8">
<title>Statement width</title>
<script src="https://cdn.tailwindcss.com"></script>
<style>${SHEET_PRINT_CSS}</style>
<body class="bg-stone-200 p-6">
<h1 class="mb-1 text-lg font-semibold text-stone-700">The statement, printed size against screen size</h1>
<p class="mb-6 max-w-3xl text-xs text-stone-600">The sheet is laid out at the page width its fit implies and then shrunk onto the drawn paper, so the layout is the printer's either way — only how big it is drawn changes. The window chrome is not here; judge the width against your own screen.</p>
${body}</body>`;

const dir = process.env.OUT_DIR
  ?? join(process.env.USERPROFILE ?? process.env.HOME ?? ".", "Downloads");
mkdirSync(dir, { recursive: true });
const out = join(dir, "sheet-width.html");
writeFileSync(out, html, "utf8");
console.log(out);
