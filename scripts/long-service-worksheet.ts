// Long service among the pastors, for the appreciation award.
//
// Counted from the commencement date the directory holds -- people.date_joined
// -- as at the end of the award year, so somebody who commenced in April and
// somebody who commenced in October both count the year they complete in it.
//
// Two questions, and they are different:
//
//   Who reaches a milestone THIS year. The award cohort, if the award is given
//   annually from now on.
//
//   Who has ALREADY PASSED one. If this is the first time the award is given,
//   these people have gone unmarked -- three have passed forty years and one
//   has passed fifty-five.
//
// Both columns are filled in, because which one matters is the church's
// decision and not something to bury in a WHERE clause.
//
// Nobody without a commencement date is guessed at. The directory holds an
// ordination column but it carries a title -- REVEREND, PASTOR -- and not a
// date, so for those there is nothing to count from and they are listed at the
// bottom to be filled in rather than quietly dropped.
//
//   npm run worksheet:long-service -- <pastors.json> [AWARD_YEAR]

import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import ExcelJS from "exceljs";

const MILESTONES = [10, 15, 20, 25, 30, 35, 40, 45, 50] as const;

interface Row {
  full_name: string;
  date_joined: string | null;
  yrs: number | null;
  ordination: string;
  ministry_status: string;
  posting: string;
  serves_entity: string;
}

/** The milestone this many years lands exactly on, or null. */
const exactly = (yrs: number): number | null =>
  MILESTONES.includes(yrs as typeof MILESTONES[number]) ? yrs : null;

/** The highest milestone already reached, or null below ten years. */
const reached = (yrs: number): number | null => {
  const hit = MILESTONES.filter(m => yrs >= m);
  return hit.length ? hit[hit.length - 1] : null;
};

const dmy = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso
    : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};

async function main() {
  const file = process.argv[2];
  if (!file) { console.error("Pass the dumped pastors JSON."); process.exit(1); }
  const awardYear = Number(process.argv[3] ?? new Date().getFullYear());
  const rows = JSON.parse(readFileSync(file, "utf8")) as Row[];

  const dated = rows.filter(r => r.yrs !== null && r.date_joined)
    .sort((a, b) => (b.yrs ?? 0) - (a.yrs ?? 0) || a.full_name.localeCompare(b.full_name));
  const undated = rows.filter(r => r.yrs === null || !r.date_joined)
    .sort((a, b) => a.full_name.localeCompare(b.full_name));

  const wb = new ExcelJS.Workbook();
  wb.creator = "LCM -- long service";
  wb.created = new Date();
  const ws = wb.addWorksheet("Pastors by service");

  ws.columns = [
    { header: "Pastor", key: "name", width: 34 },
    { header: "Commenced", key: "joined", width: 14 },
    { header: "Years at 31 Dec " + awardYear, key: "yrs", width: 18 },
    { header: "Milestone reached in " + awardYear, key: "exact", width: 22 },
    { header: "Highest milestone passed", key: "reached", width: 24 },
    { header: "Years since that milestone", key: "since", width: 24 },
    { header: "Title", key: "ordination", width: 12 },
    { header: "Status", key: "ministry_status", width: 18 },
    { header: "Posting", key: "posting", width: 14 },
    { header: "Serves", key: "serves", width: 30 },
  ];
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).alignment = { vertical: "middle", wrapText: true };
  ws.views = [{ state: "frozen", xSplit: 1, ySplit: 1 }];

  for (const r of dated) {
    const yrs = r.yrs as number;
    const ex = exactly(yrs);
    const re = reached(yrs);
    const row = ws.addRow({
      name: r.full_name,
      joined: dmy(r.date_joined as string),
      yrs,
      exact: ex ? ex + " years" : "",
      reached: re ? re + " years" : "under 10",
      since: re ? yrs - re : "",
      ordination: r.ordination, ministry_status: r.ministry_status,
      posting: r.posting, serves: r.serves_entity,
    });
    if (ex) {
      // The award cohort. Marked so the list can be read across a table.
      row.eachCell(c => {
        c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD8F0D8" } };
        c.font = { bold: true };
      });
    }
  }

  if (undated.length) {
    ws.addRow({});
    const head = ws.addRow({ name: "No commencement date on record -- cannot be counted" });
    head.font = { bold: true };
    head.getCell(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFE08A" } };
    for (const r of undated) {
      ws.addRow({
        name: r.full_name, joined: "", yrs: "", exact: "", reached: "", since: "",
        ordination: r.ordination, ministry_status: r.ministry_status,
        posting: r.posting, serves: r.serves_entity,
      });
    }
  }

  ws.addRow({});
  for (const t of [
    "Counted from the commencement date in the directory, as at 31 December " + awardYear + ".",
    "Green rows reach a milestone exactly in " + awardYear + " -- the cohort, if the award is given annually.",
    "Highest milestone passed is filled in for everyone, because where the award has not been given before, those who passed a milestone in an earlier year have gone unmarked.",
    "The rows at the bottom hold no commencement date. The directory records a title against them, not a date, so there is nothing to count from -- fill the date in and they will appear in the list above.",
  ]) ws.addRow({ name: t }).font = { italic: true };

  const dir = process.env.OUT_DIR
    ?? join(process.env.USERPROFILE ?? process.env.HOME ?? ".", "Downloads");
  mkdirSync(dir, { recursive: true });
  const out = join(dir, "pastor-long-service-" + awardYear + ".xlsx");
  await wb.xlsx.writeFile(out);

  console.log("\n" + out + "\n");
  console.log("Reaching a milestone in " + awardYear + "\n");
  for (const m of [...MILESTONES].reverse()) {
    const hit = dated.filter(r => exactly(r.yrs as number) === m);
    if (!hit.length) continue;
    console.log("  " + String(m).padStart(2) + " years  "
      + hit.map(r => r.full_name + " (" + dmy(r.date_joined as string) + ")").join("; "));
  }
  const none = MILESTONES.filter(m => !dated.some(r => exactly(r.yrs as number) === m));
  console.log("\n  nobody at: " + none.join(", ") + " years");
  console.log("\n" + dated.length + " pastors counted, " + undated.length + " with no commencement date");
}

main().catch(e => { console.error(e); process.exit(1); });
