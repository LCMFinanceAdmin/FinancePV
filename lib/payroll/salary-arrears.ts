/**
 * What a salary revision made late left owing.
 *
 * A revision dated from the month it was decided, rather than the month it
 * should have run from, underpays every month in between. The difference is
 * not the uplift times the months: raising the gross moves EPF, SOCSO, EIS,
 * SKBBK and the tax with it, and the thirteenth month too where one is due.
 * Working it out by hand gets the gross right and the rest wrong.
 *
 * So it is not worked out at all. The year is built twice through the same
 * engine that prints the statement -- once from the records as they stand,
 * once from the records as they should have stood -- and the difference
 * between the two IS the arrears, every line of it, by construction.
 *
 * Nothing here writes. The caller decides what to do with the answer.
 */
import type { YearSheetEngine } from "@/lib/payroll/year-sheet-records";
import type { PayrollSalary } from "@/lib/types";

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const MONTH_LABEL = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** The figures of one month, or of the thirteenth. */
export interface ArrearsFigures {
  gross: number;
  epfEe: number; epfEr: number;
  socsoEe: number; socsoEr: number; skbbk: number;
  eisEe: number; eisEr: number;
  pcb: number;
  /** What reaches the employee. */
  net: number;
  /** Gross plus LCM's own contributions: what the payment really costs. */
  cost: number;
}

export interface ArrearsLine extends ArrearsFigures {
  label: string;
  /** 1-12, or 13 for the thirteenth month. */
  month: number;
}

export interface Arrears {
  /** Only the months that actually differ. A month that matches is not owed. */
  lines: ArrearsLine[];
  total: ArrearsFigures;
  /** What each body is owed, the employee and employer parts together. */
  remit: { epf: number; socso: number; eis: number; pcb: number };
}

const ZERO: ArrearsFigures = {
  gross: 0, epfEe: 0, epfEr: 0, socsoEe: 0, socsoEr: 0,
  skbbk: 0, eisEe: 0, eisEr: 0, pcb: 0, net: 0, cost: 0,
};

/** The shape a built line has, named loosely so both sheets satisfy it. */
type Line = {
  gross: number | string;
  epf: { ee: number | string; er: number | string };
  socso: { ee: number | string; er: number | string };
  eis: { ee: number | string; er: number | string };
  skbbk: number | string;
  pcb: number | string;
  net: number | string;
  totalLcmPayment: number | string;
};

function figuresOf(line: Line | null | undefined): ArrearsFigures {
  if (!line) return { ...ZERO };
  const n = (v: number | string) => Number(v) || 0;
  return {
    gross: n(line.gross),
    epfEe: n(line.epf.ee), epfEr: n(line.epf.er),
    socsoEe: n(line.socso.ee), socsoEr: n(line.socso.er),
    skbbk: n(line.skbbk),
    eisEe: n(line.eis.ee), eisEr: n(line.eis.er),
    pcb: n(line.pcb), net: n(line.net), cost: n(line.totalLcmPayment),
  };
}

const KEYS = Object.keys(ZERO) as (keyof ArrearsFigures)[];

function minus(after: ArrearsFigures, before: ArrearsFigures): ArrearsFigures {
  const out = { ...ZERO };
  for (const k of KEYS) out[k] = round2(after[k] - before[k]);
  return out;
}

function plus(a: ArrearsFigures, b: ArrearsFigures): ArrearsFigures {
  const out = { ...ZERO };
  for (const k of KEYS) out[k] = round2(a[k] + b[k]);
  return out;
}

const anything = (f: ArrearsFigures) => KEYS.some(k => Math.abs(f[k]) > 0.004);

/**
 * The salary records as they should have stood: the row in force at `from`,
 * rewritten with the figures it should have carried and dated from that day.
 *
 * The original rows are left in place behind it. A revision supersedes what
 * came before without erasing it, and the engine reads the latest row on or
 * before each month, so this is exactly the record somebody would have
 * written at the time.
 */
export function salariesAsRevised(
  salaries: readonly PayrollSalary[],
  from: string,
  shouldHaveBeen: Partial<PayrollSalary>,
): PayrollSalary[] | null {
  const inForce = [...salaries]
    .filter(s => s.effective_from <= from)
    .sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1))[0];
  if (!inForce) return null;
  return [
    { ...inForce, ...shouldHaveBeen, id: "would-have-been", effective_from: from },
    ...salaries,
  ];
}

/**
 * The difference between the year as it stands and the year as it should
 * have stood, month by month.
 *
 * `fromMonth` only trims the report: a month before the revision cannot
 * differ, and listing a row of dashes for it invites the reader to wonder
 * what it means.
 */
export function arrearsBetween(
  onRecord: YearSheetEngine,
  asItShouldHaveBeen: YearSheetEngine,
  fromMonth = 1,
): Arrears {
  const lines: ArrearsLine[] = [];
  let total = { ...ZERO };

  for (let m = fromMonth; m <= 12; m++) {
    const diff = minus(
      figuresOf(asItShouldHaveBeen.monthLines[m - 1] as Line | undefined),
      figuresOf(onRecord.monthLines[m - 1] as Line | undefined),
    );
    if (!anything(diff)) continue;
    lines.push({ ...diff, label: MONTH_LABEL[m - 1]!, month: m });
    total = plus(total, diff);
  }

  const thirteenth = minus(
    figuresOf(asItShouldHaveBeen.thirteenth as Line | null),
    figuresOf(onRecord.thirteenth as Line | null),
  );
  if (anything(thirteenth)) {
    lines.push({ ...thirteenth, label: "Thirteenth month", month: 13 });
    total = plus(total, thirteenth);
  }

  return {
    lines,
    total,
    remit: {
      epf: round2(total.epfEe + total.epfEr),
      // SKBBK is remitted to PERKESO alongside SOCSO, so it is counted there.
      socso: round2(total.socsoEe + total.socsoEr + total.skbbk),
      eis: round2(total.eisEe + total.eisEr),
      pcb: total.pcb,
    },
  };
}

/** The period a set of arrears lines covers, in words. */
export function arrearsPeriod(lines: readonly ArrearsLine[], year: number): string {
  const months = lines.filter(l => l.month <= 12);
  const hasThirteenth = lines.some(l => l.month === 13);
  const span = months.length === 0 ? ""
    : months.length === 1 ? `${months[0]!.label} ${year}`
    : `${months[0]!.label}\u2013${months[months.length - 1]!.label} ${year}`;
  if (!hasThirteenth) return span;
  return span ? `${span} and the ${year} thirteenth month` : `the ${year} thirteenth month`;
}
