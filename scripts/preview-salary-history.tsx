// The salary history, rendered so somebody can look at it.
//
//   npm run preview:salary-history
//
// It imports components/payroll/salary-history.tsx — the file My Salary
// renders — so a preview cannot drift from the page.
//
// Three cases, because each says something different:
//   · the real EMP-001 rows, which are what prompted this: two records, the
//     same base at both ends, and a gross that moved
//   · a revision that moved money between parts without moving the total
//   · somebody with allowances and several steps, so the wide table is seen
//
// Figures for the second and third are invented. The first is the shape of a
// real record, with the amounts as the database holds them.

import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { SalaryHistory } from "../components/payroll/salary-history.tsx";
import {
  salaryProgression, progressionSummary, type SalaryRow,
} from "../lib/payroll/salary-progression.ts";

const row = (o: Partial<SalaryRow> & { effective_from: string }): SalaryRow => ({
  base_salary: 0, increment_carried: 0, increment_current: 0,
  experience_bonus: 0, family_allowance: 0, stm_allowance: 0, ...o,
});

const CASES: { title: string; note: string; rows: SalaryRow[] }[] = [
  {
    title: "EMP-001 — the record that prompted this",
    note: "Two salary records, base RM4,000 on both. The old table compared the bases and "
      + "printed “no change”; the gross had gone from RM4,080 to RM4,340.",
    rows: [
      row({ id: "a", effective_from: "2023-04-03", base_salary: 4000, increment_carried: 80,
            reason: "Initial salary" }),
      row({ id: "b", effective_from: "2026-01-01", base_salary: 4000, increment_carried: 260,
            increment_current: 80,
            reason: "Base restored to the 2023 appointment figure of RM4,000; the RM100 the "
              + "September import had left in the base moved to accumulated increments. "
              + "Gross unchanged at RM4,340." }),
    ],
  },
  {
    title: "A revision that moved nothing",
    note: "Migration 291 took RM100 out of a base and put it in carried increments. The total "
      + "is untouched, and the row still says what moved inside it.",
    rows: [
      row({ id: "c", effective_from: "2025-01-01", base_salary: 4100, increment_carried: 240,
            reason: "September import" }),
      row({ id: "d", effective_from: "2026-01-01", base_salary: 4000, increment_carried: 340,
            reason: "Base restored to the appointment figure" }),
    ],
  },
  {
    title: "A pastor with allowances, over four steps",
    note: "The Allowances column appears only where somebody has one. Invented figures.",
    rows: [
      row({ id: "e", effective_from: "2022-01-01", base_salary: 3200, reason: "Initial salary" }),
      row({ id: "f", effective_from: "2023-01-01", base_salary: 3200, increment_carried: 90,
            experience_bonus: 550, reason: "Increment and experience recognised" }),
      row({ id: "g", effective_from: "2024-07-01", base_salary: 3200, increment_carried: 180,
            experience_bonus: 550, stm_allowance: 2060,
            reason: "Seconded to STM as a lecturer" }),
      row({ id: "h", effective_from: "2026-01-01", base_salary: 3200, increment_carried: 180,
            increment_current: 90, experience_bonus: 550, family_allowance: 450,
            stm_allowance: 2060, reason: "2026 increment; COLA agreed" }),
    ],
  },
];

const body = renderToStaticMarkup(
  h("div", null, ...CASES.map(c =>
    h("section", { key: c.title, style: { marginBottom: 40 } },
      h("h2", { style: { font: "600 15px/1.3 ui-sans-serif,system-ui", color: "#1c1917", margin: "0 0 2px" } }, c.title),
      h("p", { style: { font: "400 12px/1.5 ui-sans-serif,system-ui", color: "#78716c", margin: "0 0 12px", maxWidth: 760 } }, c.note),
      h("div", { style: { border: "1px solid #e3edf9", borderRadius: 14, overflow: "hidden", background: "#fff" } },
        h(SalaryHistory, {
          steps: salaryProgression(c.rows),
          summary: progressionSummary(c.rows),
        })),
    ))));

// Tailwind is not available outside the app, so the utilities the table uses
// are spelled out. Presentation only: the markup and the figures are the
// component's own.
const CSS = `
  :root { color-scheme: light }
  body { margin: 0; padding: 32px; background: #f5f5f4;
         font-family: ui-sans-serif, system-ui, sans-serif }
  main { max-width: 1080px; margin: 0 auto }
  table { border-collapse: collapse; width: 100%; font-size: 14px }
  .overflow-x-auto { overflow-x: auto }
  .px-3 { padding-left: 12px; padding-right: 12px }
  .px-5 { padding-left: 20px; padding-right: 20px }
  .py-2 { padding-top: 8px; padding-bottom: 8px }
  .py-2\\.5 { padding-top: 10px; padding-bottom: 10px }
  .py-3 { padding-top: 12px; padding-bottom: 12px }
  .text-left { text-align: left } .text-right { text-align: right }
  .text-xs { font-size: 12px } .text-sm { font-size: 14px }
  .text-\\[11px\\] { font-size: 11px }
  .font-semibold { font-weight: 600 } .font-bold { font-weight: 700 }
  .font-medium { font-weight: 500 } .font-normal { font-weight: 400 }
  .uppercase { text-transform: uppercase } .tracking-wide { letter-spacing: .025em }
  .tabular-nums { font-variant-numeric: tabular-nums }
  .whitespace-nowrap { white-space: nowrap }
  .align-top td, .align-top { vertical-align: top }
  .leading-relaxed { line-height: 1.625 }
  .text-stone-300 { color: #d6d3d1 } .text-stone-400 { color: #a8a29e }
  .text-stone-500 { color: #78716c } .text-stone-600 { color: #57534e }
  .text-stone-700 { color: #44403c } .text-stone-800 { color: #292524 }
  .text-green-600 { color: #16a34a } .text-green-700 { color: #15803d }
  .text-red-600 { color: #dc2626 }
  .bg-\\[\\#f5f9ff\\] { background: #f5f9ff }
  .border-b { border-bottom: 1px solid transparent }
  .border-t { border-top: 1px solid transparent }
  .border-\\[\\#e3edf9\\] { border-color: #e3edf9 }
  .border-\\[\\#eef4fc\\] { border-color: #eef4fc }
  tr.last\\:border-0:last-child { border-bottom: 0 }
`;

const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<title>Salary history — preview</title><style>${CSS}</style>
<main>
  <p style="font:400 12px/1.5 ui-sans-serif;color:#a8a29e;margin:0 0 24px">
    Rendered from components/payroll/salary-history.tsx — the same file My Salary renders.
  </p>
  ${body}
</main>`;

const dir = process.env.OUT_DIR
  ?? join(process.env.USERPROFILE ?? process.env.HOME ?? ".", "Downloads");
mkdirSync(dir, { recursive: true });
const out = join(dir, "salary-history.html");
writeFileSync(out, html, "utf8");

console.log(`\n${out}`);
for (const c of CASES) {
  const s = progressionSummary(c.rows)!;
  console.log(`  ${c.title}: ${s.from.gross.toFixed(2)} -> ${s.to.gross.toFixed(2)}`
    + ` (${s.change >= 0 ? "+" : ""}${s.change.toFixed(2)})`);
}
console.log();
