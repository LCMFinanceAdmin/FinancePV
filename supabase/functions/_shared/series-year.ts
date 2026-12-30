/**
 * The year a voucher's number belongs to.
 *
 * The year it is DATED, not the year it happens to be drawn in. Arrears
 * agreed in December and paid in January are dated January, and a voucher
 * reading LCM-2026-030 with 1 January 2027 on its face is a voucher whose two
 * halves disagree -- the reader cannot tell which one the book should follow.
 *
 * In its own file, with nothing imported, so the edge function and the test
 * suite can both read it. _shared/supabase.ts pulls its client over the
 * network and Node cannot load it, which is how a rule this small would
 * otherwise have ended up with a second copy in a test, proving only that the
 * copy agrees with itself.
 */

/** Earliest and latest a voucher year may plausibly be. */
const FIRST = 2000;
const LAST = 2100;

export function seriesYear(onDate?: string | null, now: Date = new Date()): number {
  if (typeof onDate !== "string") return now.getFullYear();
  const year = Number(onDate.slice(0, 4));
  // A malformed date must never reach the series. LCM-NaN-001 would be drawn
  // once, collide with nothing, and sit in the ledger forever -- and every
  // later draw would make another, because NaN never matches the prefix it
  // counts from.
  if (!Number.isInteger(year) || year < FIRST || year > LAST) return now.getFullYear();
  return year;
}
