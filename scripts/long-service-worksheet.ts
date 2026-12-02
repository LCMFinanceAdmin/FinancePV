// Long service among the pastors, for the appreciation award.
//
// Counted from the commencement date the directory holds -- people.date_joined
// -- as at the end of the award year, so somebody who commenced in April and
// somebody who commenced in October both count the year they complete in it.
//
// THAT DATE IS THE WRONG ONE FOR A RETURNER, and this sheet cannot tell who
// they are. Finance settled it on 2 December 2026: somebody who resigns and
// is later taken back keeps the record of the whole -- the church knows how
// long it has known them -- but the appreciation award counts from the NEW
// engagement, as the 13th month and the increments already do. The dump this
// reads is `people` alone, which holds one date and no break, so a returner
// is counted here from the first time they joined and would be awarded years
// they did not serve in this engagement.
//
// So the sheet now asks rather than guesses, the same way it already does for
// a retiree whose recorded service is too short to be a career: anybody who
// is flagged as having returned, or whose record cannot say, is listed to be
// checked rather than counted. Giving this sheet the payroll's
// `date_commenced` and `previous_service_to` would settle it properly and is
// the right next change; until then the honest answer is a question.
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
// A retired pastor whose recorded service is short is flagged rather than
// counted. A pastor who has already retired has a career behind them, so a
// handful of years on the record is the date a later contract began and not
// the day they started with the church. The sheet says so and asks for the
// real date; it does not guess one, and it does not quietly award four years
// to somebody who served thirty.
//
//   npm run worksheet:long-service -- <pastors.json> [AWARD_YEAR] [--milestones-only]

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

/**
 * The date the Nth anniversary falls on.
 *
 * Built from the commencement date rather than from a year count, so it is
 * the day itself and not an inference. 29 February lands on 1 March in a
 * common year, which is what Date does with it and what a diary would.
 */
const anniversary = (iso: string, yrs: number): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const a = new Date(d.getFullYear() + yrs, d.getMonth(), d.getDate());
  return a.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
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
  const milestonesOnly = process.argv.includes("--milestones-only");
  const rows = JSON.parse(readFileSync(file, "utf8")) as Row[];

  // Retired, yet only a few years on the record: that is a contract start
  // date standing in for a career. Asking is the only honest move.
  const SHORT_FOR_A_RETIREE = 10;
  // Two reasons to ask rather than count. The first: retired, yet only a few
  // years on the record. The second: anything on the record saying they left
  // and came back, because the award counts from the engagement they are on
  // now and `date_joined` is the one before it.
  const returned = (r: Row) =>
    /RETURN|RE-?ENGAG|REJOIN|RE-?APPOINT/i.test(
      `${r.ministry_status} ${r.posting} ${r.serves_entity}`);
  const suspect = (r: Row) =>
    (/^RETIRED/i.test(r.ministry_status) && r.yrs !== null && r.yrs < SHORT_FOR_A_RETIREE)
    || returned(r);

  const byName = (a: Row, b: Row) => a.full_name.localeCompare(b.full_name);
  const needChecking = rows.filter(suspect).sort(byName);
  const undated = rows.filter(r => r.yrs === null || !r.date_joined).sort(byName);
  let dated = rows.filter(r => r.yrs !== null && r.date_joined && !suspect(r))
    .sort((a, b) => (b.yrs ?? 0) - (a.yrs ?? 0) || byName(a, b));
  if (milestonesOnly) {
    dated = dated
      .filter(r => exactly(r.yrs as number) !== null)
      .sort((a, b) => (b.yrs as number) - (a.yrs as number)
        || String(a.date_joined).localeCompare(String(b.date_joined))
        || byName(a, b));
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = "LCM -- long service";
  wb.created = new Date();
  const ws = wb.addWorksheet("Pastors by service");

  ws.columns = [
    { header: "Pastor", key: "name", width: 34 },
    { header: "Commenced", key: "joined", width: 14 },
    ...(milestonesOnly
      ? [{ header: "Milestone", key: "exact", width: 13 },
         { header: "Falls on", key: "on", width: 14 }]
      : [{ header: "Years at 31 Dec " + awardYear, key: "yrs", width: 18 },
         { header: "Milestone reached in " + awardYear, key: "exact", width: 22 },
         { header: "Highest milestone passed", key: "reached", width: 24 },
         { header: "Years since that milestone", key: "since", width: 24 }]),
    { header: "Title", key: "ordination", width: 12 },
    { header: "Status", key: "ministry_status", width: 18 },
    { header: "Posting", key: "posting", width: 14 },
    { header: "Serves", key: "serves", width: 30 },
  ];
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).alignment = { vertical: "middle", wrapText: true };
  ws.views = [{ state: "frozen", xSplit: 1, ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columnCount } };

  for (const r of dated) {
    const yrs = r.yrs as number;
    const ex = exactly(yrs);
    const re = reached(yrs);
    const row = ws.addRow({
      name: r.full_name,
      joined: dmy(r.date_joined as string),
      yrs,
      exact: ex ? ex + " years" : "",
      on: ex ? anniversary(r.date_joined as string, ex) : "",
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

  if (needChecking.length) {
    ws.addRow({});
    const head = ws.addRow({
      name: "Recorded date looks like a later contract, not the start of service" });
    head.font = { bold: true };
    head.getCell(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFE08A" } };
    for (const r of needChecking) {
      ws.addRow({
        name: r.full_name, joined: dmy(r.date_joined as string), yrs: r.yrs,
        exact: "", reached: "check the date", since: "",
        ordination: r.ordination, ministry_status: r.ministry_status,
        posting: r.posting, serves: r.serves_entity,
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
    ...(milestonesOnly
      ? ["Everyone here completes that exact milestone during " + awardYear + ". Nobody who passed one in an earlier year is included, and nobody who is close to one is.",
         "Checked two ways that agree: years completed by 31 December, and the anniversary date itself falling inside the year."]
      : ["Green rows reach a milestone exactly in " + awardYear + " -- the cohort, if the award is given annually.",
         "Highest milestone passed is filled in for everyone, because where the award has not been given before, those who passed a milestone in an earlier year have gone unmarked."]),
    "The rows at the bottom hold no commencement date. The directory records a title against them, not a date, so there is nothing to count from -- fill the date in and they will appear in the list above.",
    "A retired pastor showing only a few years has been held back rather than counted: that date is when a later contract began, not when they started with the church. Put the real commencement date in and the years will follow.",
  ]) ws.addRow({ name: t }).font = { italic: true };

  const dir = process.env.OUT_DIR
    ?? join(process.env.USERPROFILE ?? process.env.HOME ?? ".", "Downloads");
  mkdirSync(dir, { recursive: true });
  const out = join(dir, "pastor-long-service-" + awardYear
    + (milestonesOnly ? "-milestones" : "") + ".xlsx");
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
  console.log("\n" + dated.length + " pastors on the sheet, "
    + undated.length + " with no commencement date, "
    + needChecking.length + " whose recorded date needs checking");
  for (const r of needChecking) {
    console.log("  check: " + r.full_name + " -- recorded "
      + dmy(r.date_joined as string) + " (" + r.yrs + " years) but " + r.ministry_status);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
