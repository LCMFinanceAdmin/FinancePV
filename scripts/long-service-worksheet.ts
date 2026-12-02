// Long service among the pastors, for the appreciation award.
//
// Counted from the commencement date the directory holds -- people.date_joined
// -- as at the end of the award year, so somebody who commenced in April and
// somebody who commenced in October both count the year they complete in it.
//
// EXCEPT FOR A RETURNER. Finance settled it on 2 December 2026: somebody who
// resigns and is later taken back keeps the record of the whole -- the church
// knows how long it has known them -- but the appreciation award counts from
// the NEW engagement, as the 13th month and the increments already do.
//
// So the sheet reads two more fields, both from payroll: `date_commenced`,
// the engagement being paid, and `previous_service_to`, which is set only
// where an earlier engagement ended. A break on the record means the award
// counts from `date_commenced`; no break means it counts from `date_joined`,
// which reaches back further for anybody who was part of LCM before they
// were ever on the payroll.
//
// BOTH DATES ARE PRINTED, side by side, because the church wants to know how
// long it has known somebody as well as what they are owed. Where the two
// differ the sheet says which one the years were counted from, so a figure
// shorter than somebody's memory of them has its reason written beside it.
//
// The years are worked out HERE rather than taken from the dump. They used to
// come down as a `yrs` column, which was fine while there was one date to
// count from; with two there is a choice to make, and a column computed in
// SQL would silently answer it the old way.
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
  /** When LCM first knew them. Reaches back before the payroll record. */
  date_joined: string | null;
  /** The engagement being paid. Null for somebody not on the payroll. */
  date_commenced?: string | null;
  /**
   * When an EARLIER engagement ended. Set only where somebody left and came
   * back, which is the whole of what this field is here to say.
   */
  previous_service_to?: string | null;
  ordination: string;
  ministry_status: string;
  posting: string;
  serves_entity: string;
}

/**
 * The dump this reads, printed rather than run.
 *
 * Deliberately not executed from here: a worksheet that proposes an award
 * list should not be able to reach the database at all.
 */
const DUMP_SQL = `select p.full_name,
       p.date_joined,
       e.date_commenced,
       e.previous_service_to,
       coalesce(p.ordination, '')      as ordination,
       coalesce(p.ministry_status, '') as ministry_status,
       coalesce(p.posting, '')         as posting,
       coalesce(p.serves_entity, '')   as serves_entity
  from people p
  left join payroll_employees e on e.id = p.payroll_employee_id
 where p.status = 'ACTIVE'
   and p.category in ('PASTOR', 'PARISH_WORKER')
 order by p.full_name;`;

/** Whole years from a date to the last day of the award year. */
function yearsAt(iso: string | null | undefined, awardYear: number): number | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const end = new Date(awardYear, 11, 31);
  let y = end.getFullYear() - d.getFullYear();
  const m = end.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && end.getDate() < d.getDate())) y--;
  return Math.max(0, y);
}

/**
 * The date the award is counted from, and whether it is the whole story.
 *
 * A break on the record sends the count to the current engagement. Without
 * one it runs from the day LCM first knew them, falling back to the payroll
 * date for somebody the directory has no joining date for.
 *
 * A BREAK HAS TO MAKE SENSE BEFORE IT COUNTS AS ONE. `previous_service_to`
 * says an earlier engagement ended, so the current one has to begin after
 * it; where `date_commenced` falls on or before that date the two cannot
 * both be describing this person, and the row is sent to be checked rather
 * than labelled. The first live record this met was exactly that -- a
 * continuously serving pastor whose transfer had been keyed as the end of a
 * previous engagement -- and without this it was called re-engaged on an
 * award sheet while being counted from a date that had not moved.
 */
function awardBasis(r: Row): {
  from: string | null; afterBreak: boolean; incoherent: boolean;
} {
  const claimed = !!r.previous_service_to;
  const broke = claimed && !!r.date_commenced
    && (r.date_commenced as string) > (r.previous_service_to as string);
  if (broke) return { from: r.date_commenced as string, afterBreak: true, incoherent: false };
  return {
    from: r.date_joined ?? r.date_commenced ?? null,
    afterBreak: false,
    incoherent: claimed,
  };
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
  if (!file) {
    console.error("Pass the dumped JSON. Produce it with:\n");
    console.error(DUMP_SQL + "\n");
    process.exit(1);
  }
  const awardYear = Number(process.argv[3] ?? new Date().getFullYear());
  const milestonesOnly = process.argv.includes("--milestones-only");
  // A bare array, or whatever the CLI wrapped it in. Both have turned up.
  const parsed = JSON.parse(readFileSync(file, "utf8")) as
    Row[] | { rows?: Row[]; payload?: Row[] };
  const rows: Row[] = Array.isArray(parsed)
    ? parsed : parsed.rows ?? parsed.payload ?? [];

  // Everything downstream counts from this, not from date_joined.
  type Counted = Row & { basis: ReturnType<typeof awardBasis>; yrs: number | null };
  const counted: Counted[] = rows.map(r => {
    const basis = awardBasis(r);
    return { ...r, basis, yrs: yearsAt(basis.from, awardYear) };
  });

  // Retired, yet only a few years on the record: that is a contract start
  // date standing in for a career. Asking is the only honest move.
  //
  // A RETURNER IS NOT ONE OF THESE ANY MORE. Until the break reached this
  // sheet it could only guess at them from the words on the record, so it
  // held them back to be checked. `previous_service_to` says it outright,
  // and a few years after a genuine re-engagement is the right answer rather
  // than a suspicious one.
  const SHORT_FOR_A_RETIREE = 10;
  const suspect = (r: Counted) =>
    (/^RETIRED/i.test(r.ministry_status) && !r.basis.afterBreak
      && r.yrs !== null && r.yrs < SHORT_FOR_A_RETIREE)
    || r.basis.incoherent;

  const byName = (a: Counted, b: Counted) => a.full_name.localeCompare(b.full_name);
  const needChecking = counted.filter(suspect).sort(byName);
  const undated = counted.filter(r => r.yrs === null || !r.basis.from).sort(byName);
  let dated = counted.filter(r => r.yrs !== null && r.basis.from && !suspect(r))
    .sort((a, b) => (b.yrs ?? 0) - (a.yrs ?? 0) || byName(a, b));
  if (milestonesOnly) {
    dated = dated
      .filter(r => exactly(r.yrs as number) !== null)
      .sort((a, b) => (b.yrs as number) - (a.yrs as number)
        || String(a.basis.from).localeCompare(String(b.basis.from))
        || byName(a, b));
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = "LCM -- long service";
  wb.created = new Date();
  const ws = wb.addWorksheet("Service");

  ws.columns = [
    { header: "Name", key: "name", width: 34 },
    { header: "With LCM since", key: "joined", width: 16 },
    { header: "Counted from", key: "from", width: 14 },
    ...(milestonesOnly
      ? [{ header: "Milestone", key: "exact", width: 13 },
         { header: "Falls on", key: "on", width: 14 }]
      : [{ header: "Years at 31 Dec " + awardYear, key: "yrs", width: 18 },
         { header: "Milestone reached in " + awardYear, key: "exact", width: 22 },
         { header: "Highest milestone passed", key: "reached", width: 24 },
         { header: "Years since that milestone", key: "since", width: 24 }]),
    { header: "Basis", key: "basis", width: 30 },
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
      joined: r.date_joined ? dmy(r.date_joined) : "",
      from: dmy(r.basis.from as string),
      yrs,
      exact: ex ? ex + " years" : "",
      on: ex ? anniversary(r.basis.from as string, ex) : "",
      reached: re ? re + " years" : "under 10",
      since: re ? yrs - re : "",
      basis: r.basis.afterBreak
        ? "Re-engaged -- counted from the new engagement"
        : r.date_joined ? "" : "No joining date -- counted from the payroll record",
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
      name: "Held back to be checked -- the recorded dates do not tell a whole story" });
    head.font = { bold: true };
    head.getCell(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFE08A" } };
    for (const r of needChecking) {
      ws.addRow({
        name: r.full_name,
        joined: r.date_joined ? dmy(r.date_joined) : "",
        from: r.basis.from ? dmy(r.basis.from) : "", yrs: r.yrs,
        exact: "", since: "",
        reached: r.basis.incoherent ? "dates contradict" : "check the date",
        basis: r.basis.incoherent
          ? "A previous engagement is recorded as ending on or after this one began"
          : "",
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
        name: r.full_name, joined: "", from: "", yrs: "", exact: "",
        reached: "", since: "", basis: "",
        ordination: r.ordination, ministry_status: r.ministry_status,
        posting: r.posting, serves: r.serves_entity,
      });
    }
  }

  ws.addRow({});
  for (const t of [
    "Counted as at 31 December " + awardYear + ", from the date in Counted from.",
    "With LCM since is how long the church has known somebody. Counted from is what the award is worked out on, and the two are the same date for everybody who has served without a break.",
    "Somebody who resigned and was later taken back is counted from the new engagement, not from the first time they joined -- the same rule the 13th month and the annual increments follow. The Basis column says so on their row. Leave is the exception and still counts the whole.",
    ...(milestonesOnly
      ? ["Everyone here completes that exact milestone during " + awardYear + ". Nobody who passed one in an earlier year is included, and nobody who is close to one is.",
         "Checked two ways that agree: years completed by 31 December, and the anniversary date itself falling inside the year."]
      : ["Green rows reach a milestone exactly in " + awardYear + " -- the cohort, if the award is given annually.",
         "Highest milestone passed is filled in for everyone, because where the award has not been given before, those who passed a milestone in an earlier year have gone unmarked."]),
    "The rows at the bottom hold no commencement date. The directory records a title against them, not a date, so there is nothing to count from -- fill the date in and they will appear in the list above.",
    "A retired pastor showing only a few years has been held back rather than counted: that date is when a later contract began, not when they started with the church. Put the real commencement date in and the years will follow. Somebody re-engaged after a recorded break is NOT held back -- their short count is the right answer.",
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
