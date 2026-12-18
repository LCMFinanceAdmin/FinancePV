/**
 * How the salary statement writes things down.
 *
 * Six formatters that used to live inside the employee page. They moved here
 * when the statement itself moved out, so that the copy printed from an
 * employee's page and the copy printed from a stack of eighty-four say
 * "4,050.00", "01 Jul 2024" and "May–Dec" the same way.
 */
import { compressMonths } from "@/lib/payroll/adjustment-range";

/** A money figure, as Malaysia writes it: 4,050.00. No currency sign. */
export function num(n: number): string {
  return n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** 01 Jul 2024, or an em dash where nothing is on record. */
export function fmtDate(s: string | null): string {
  if (!s) return "\u2014";
  return new Date(s).toLocaleDateString("en-MY", { day: "2-digit", month: "short", year: "numeric" });
}

/** Age in whole years, counting the birthday that has not come round yet. */
export function ageFrom(dob: string | null): string {
  if (!dob) return "\u2014";
  const d = new Date(dob);
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--;
  return String(age);
}

export const MONTH_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec","13th"];

export function monthShort(m: number): string {
  return m === 13 ? "13th" : (MONTH_SHORT[m - 1] ?? String(m));
}

/**
 * The months a run covers, written the way somebody would say them: "May–Dec",
 * or "May–Jun, Aug" where there is a gap. The 13th month never joins a run.
 */
export function monthsLabel(months: readonly number[]): string {
  return compressMonths(months)
    .map(([a, b]) => (a === b ? monthShort(a) : `${monthShort(a)}\u2013${monthShort(b)}`))
    .join(", ");
}
