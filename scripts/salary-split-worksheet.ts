// Where a salary row disagrees with the earliest one about the base.
//
// A base salary is the figure somebody was appointed on. It does not move;
// what accumulates on top of it is the increment. Fifteen rows hold a base
// that differs from the earliest row on the same person, and they are not one
// problem but at least three:
//
//   The earliest row is an undecomposed import. A single gross was brought in
//   with everything sitting in the base, and a later row split it properly.
//   One person has both rows on the same date carrying the same gross, the
//   second being somebody fixing the first. Here the LATER row is already
//   right and the earliest one is the bad record.
//
//   The earliest row is a placeholder. Adding an employee writes a row with
//   every figure at zero, so the earliest base reads 0.00 and everything after
//   it looks like drift.
//
//   The base genuinely changed. A transfer, a re-grade, a revision. Nothing to
//   correct at all.
//
// No rule separates those. The reason text does, and a person reading it does,
// which is why this is a worksheet and not a migration. The suggestion column
// is only ever the earliest base; the column that gets keyed is the empty one
// beside it.
//
//   npm run worksheet:salary-splits -- <splits.json>

import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import ExcelJS from "exceljs";

const n = (v: unknown) => Number(v ?? 0);
const round2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

interface Row {
  emp_no: string; full_name: string;
  effective_from: string; earliest_from: string;
  earliest_base: number | string; earliest_reason: string;
  base_salary: number | string;
  increment_carried: number | string; increment_current: number | string;
  experience_bonus: number | string; family_allowance: number | string;
  stm_allowance: number | string;
  gross: number | string; drift: number | string;
  reason: string; rows_for_person: number | string;
}

/** What this row most likely is, from its own shape. A prompt, not a verdict. */
function reading(r: Row): string {
  const drift = n(r.drift);
  const sameDay = r.effective_from === r.earliest_from;
  if (n(r.earliest_base) === 0) {
    return "Earliest row is a zero placeholder from when the employee was added "
         + "-- it is not an appointment figure. This row is probably correct.";
  }
  if (sameDay && drift < 0) {
    return "Same date as the earliest row and the same gross: this looks like "
         + "somebody already splitting the imported lump. This row is probably correct.";
  }
  if (drift < 0 && /import/i.test(r.earliest_reason)) {
    return "Earliest row was imported with everything in the base. This row "
         + "looks like the proper split. Probably correct.";
  }
  if (drift < 0) {
    return "Base is lower than the earliest row. Check whether the earliest "
         + "row was ever a true appointment figure.";
  }
  return "Base is HIGHER than the earliest row. If that rise is accumulated "
       + "increment it belongs in Increment carried; if it is a real revision, "
       + "leave it.";
}

async function main() {
  const file = process.argv[2];
  if (!file) { console.error("Pass the dumped rows JSON."); process.exit(1); }
  const rows = (JSON.parse(readFileSync(file, "utf8")) as Row[])
    .sort((a, b) => a.full_name.localeCompare(b.full_name));

  const wb = new ExcelJS.Workbook();
  wb.creator = "LCM Finance -- salary base splits";
  wb.created = new Date();
  const ws = wb.addWorksheet("Base vs earliest");

  ws.columns = [
    { header: "Employee", key: "name", width: 30 },
    { header: "Emp no", key: "no", width: 10 },
    { header: "Rows on record", key: "rows", width: 14 },
    { header: "Earliest row", key: "efrom", width: 13 },
    { header: "Earliest base", key: "ebase", width: 14 },
    { header: "Earliest reason", key: "ereason", width: 40 },
    { header: "This row", key: "from", width: 13 },
    { header: "Base now", key: "base", width: 12 },
    { header: "Increment carried", key: "carried", width: 17 },
    { header: "Increment this year", key: "current", width: 18 },
    { header: "Experience", key: "exp", width: 12 },
    { header: "Family", key: "fam", width: 11 },
    { header: "STM", key: "stm", width: 11 },
    { header: "Gross", key: "gross", width: 12 },
    { header: "Difference", key: "drift", width: 12 },
    { header: "CORRECT BASE ->", key: "correct", width: 18 },
    { header: "This row says", key: "reason", width: 46 },
    { header: "What it looks like", key: "reading", width: 62 },
  ];
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).alignment = { vertical: "middle", wrapText: true };
  ws.views = [{ state: "frozen", xSplit: 2, ySplit: 1 }];

  for (const r of rows) {
    ws.addRow({
      name: r.full_name, no: r.emp_no, rows: n(r.rows_for_person),
      efrom: r.earliest_from, ebase: n(r.earliest_base), ereason: r.earliest_reason || "--",
      from: r.effective_from, base: n(r.base_salary),
      carried: n(r.increment_carried), current: n(r.increment_current),
      exp: n(r.experience_bonus), fam: n(r.family_allowance), stm: n(r.stm_allowance),
      gross: round2(n(r.gross)), drift: round2(n(r.drift)),
      correct: null, reason: r.reason || "--", reading: reading(r),
    });
  }

  const col = ws.getColumn("correct");
  col.eachCell((cell, i) => {
    cell.fill = { type: "pattern", pattern: "solid",
                  fgColor: { argb: i === 1 ? "FFFFE08A" : "FFFFF7DC" } };
    if (i > 1) cell.border = { top: { style: "thin" }, bottom: { style: "thin" },
                               left: { style: "thin" }, right: { style: "thin" } };
  });
  for (const k of ["ebase","base","carried","current","exp","fam","stm","gross","drift","correct"]) {
    ws.getColumn(k).numFmt = "#,##0.00";
  }
  ws.getColumn("reading").alignment = { wrapText: true, vertical: "top" };
  ws.getColumn("ereason").alignment = { wrapText: true, vertical: "top" };
  ws.getColumn("reason").alignment = { wrapText: true, vertical: "top" };

  ws.addRow({});
  const notes = [
    "Fill in CORRECT BASE only where the base on this row is wrong. Leave it blank to accept the row as it stands.",
    "Whatever is keyed, the gross does not change: the difference moves between the base and Increment carried, nothing else.",
    "Three different things are mixed in here. An earliest row that was an import lump, or a zero placeholder written when the employee was added, is not an appointment figure -- in those cases the LATER row is the correct one and nothing needs doing.",
    "A base that is HIGHER than the earliest row is the case worth looking at: that is accumulated increment sitting in the base, unless it was a real revision.",
    "One row is not listed here. It was the one clear instance and has already been corrected, with the difference moved into Increment carried and the gross unchanged.",
  ];
  for (const t of notes) {
    const row = ws.addRow({ name: t });
    row.font = { italic: true };
  }

  const dir = process.env.OUT_DIR
    ?? join(process.env.USERPROFILE ?? process.env.HOME ?? ".", "Downloads");
  mkdirSync(dir, { recursive: true });
  const out = join(dir, "salary-base-splits.xlsx");
  await wb.xlsx.writeFile(out);

  console.log("\n" + out + "\n");
  console.log(rows.length + " rows where the base differs from the earliest row\n");
  let higher = 0, lower = 0, placeholder = 0;
  for (const r of rows) {
    const d = round2(n(r.drift));
    if (n(r.earliest_base) === 0) placeholder++;
    else if (d > 0) higher++; else lower++;
    console.log(
      r.emp_no.padEnd(9) + r.full_name.slice(0, 28).padEnd(29)
      + "earliest " + n(r.earliest_base).toFixed(2).padStart(9)
      + "  now " + n(r.base_salary).toFixed(2).padStart(9)
      + "  diff " + (d > 0 ? "+" : "") + d.toFixed(2).padStart(9)
      + "  gross " + round2(n(r.gross)).toFixed(2).padStart(9));
  }
  console.log("\n  base higher than the earliest row: " + higher + "  <-- the case worth looking at");
  console.log("  base lower:                        " + lower);
  console.log("  earliest row is a zero placeholder: " + placeholder);
  console.log("\nThe gross is never changed by any of this.");
}

main().catch(e => { console.error(e); process.exit(1); });
