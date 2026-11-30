// A personal claim whose lines each draw on their own entitlement.
//
// Until now a claim drew on exactly one: the "Which entitlement" picker chose
// it, the cap warning was checked against it, and `pvs.claim_category` carried
// it. That forced somebody with a dental bill and a book receipt in the same
// envelope to file two claims, and two claims is two approval chains for one
// errand.
//
// So the entitlement moved onto the line. The picker at the top is now only a
// default for new lines, and everything that used to be true of one claim is
// now true per line: which cap the money comes off, how much of it is left,
// and what the voucher says it was for.
//
// THE CAP IS THE POINT. A YEARLY entitlement has a ceiling, and the figure the
// claimant is shown has to be the figure Finance will apply. Summing a mixed
// claim against one cap overstates one allowance and hides the other, and the
// person only finds out when the voucher comes back. So the subtotal is taken
// per entitlement here, and migration 290 makes the database count the same
// way — the two must not disagree about the same claim.

/** Only what the arithmetic needs; the form's line carries more. */
export interface ClaimLine {
  /** The entitlement this line draws on. Empty where nobody has said yet. */
  claim_code?: string;
  amount: number;
  description?: string;
}

/** What the picker offers, cut down to the fields used here. */
export interface EntitlementRef {
  code: string;
  name: string;
  cap_amount?: number | null;
  remaining?: number | null;
}

const round2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** A line is only worth counting once somebody has put money on it. */
const counts = (l: ClaimLine) => Number(l.amount) > 0;

/**
 * What this claim takes from each entitlement, in the order the entitlements
 * are offered — so the notes under the picker read in the same order as the
 * picker itself rather than in the order the lines happened to be typed.
 */
export function entitlementTotals<E extends EntitlementRef>(
  lines: readonly ClaimLine[],
  entitlements: readonly E[],
): { ent: E; amount: number }[] {
  const by = new Map<string, number>();
  for (const l of lines) {
    if (!counts(l)) continue;
    const code = (l.claim_code ?? "").trim();
    if (!code) continue;
    by.set(code, round2((by.get(code) ?? 0) + Number(l.amount)));
  }
  return entitlements
    .filter(e => by.has(e.code))
    .map(e => ({ ent: e, amount: by.get(e.code) as number }));
}

/**
 * Money on a line that has not been told which allowance it comes off.
 *
 * Worth its own figure rather than being folded into a total: a claim that is
 * half untyped still shows a believable-looking subtotal for the half that is
 * typed, and nothing would say the other half is unaccounted for.
 */
export function untypedTotal(lines: readonly ClaimLine[]): number {
  return round2(lines
    .filter(l => counts(l) && !(l.claim_code ?? "").trim())
    .reduce((t, l) => t + Number(l.amount), 0));
}

/**
 * The single code to write on the voucher.
 *
 * `pvs.claim_category` is one column and cannot hold two answers, so for a
 * mixed claim it takes the entitlement the most money came off. It is a LABEL
 * from here on, not the arithmetic: once any line carries a code the database
 * counts the lines and ignores this column. It is kept because it is also what
 * marks a voucher as a personal claim at all, and a claim that stopped saying
 * so would disappear from every report that looks for one.
 */
export function predominantCode(lines: readonly ClaimLine[]): string | null {
  const by = new Map<string, number>();
  for (const l of lines) {
    if (!counts(l)) continue;
    const code = (l.claim_code ?? "").trim();
    if (!code) continue;
    by.set(code, round2((by.get(code) ?? 0) + Number(l.amount)));
  }
  let best: string | null = null;
  let bestAmount = -1;
  // First past the post, and ties go to the one entered first — Map keeps
  // insertion order, so this is stable rather than whichever way sort felt.
  for (const [code, amount] of by) {
    if (amount > bestAmount) { best = code; bestAmount = amount; }
  }
  return best;
}

/**
 * Why this claim cannot be submitted yet, or null.
 *
 * Only the entitlement question — the rest of the form has its own checks.
 */
export function untypedProblem(lines: readonly ClaimLine[]): string | null {
  const untyped = lines.filter(l => counts(l) && !(l.claim_code ?? "").trim());
  if (untyped.length === 0) return null;
  const total = untypedTotal(lines);
  return untyped.length === 1
    ? `One line of RM${total.toFixed(2)} has no entitlement against it. `
      + `Choose its Type, or remove the line.`
    : `${untyped.length} lines totalling RM${total.toFixed(2)} have no entitlement `
      + `against them. Choose a Type for each, or remove them.`;
}

/**
 * The line as it is stored: the entitlement kept as a code for the arithmetic,
 * and named in the description so every voucher, PDF and approval screen shows
 * it without any of them having to learn about entitlements.
 *
 * The same thing the travel claim does with Petrol and Mileage, for the same
 * reason — there is one structured field and a dozen places that render text.
 */
export function describeLine(line: ClaimLine, entitlements: readonly EntitlementRef[]): string {
  const code = (line.claim_code ?? "").trim();
  const text = (line.description ?? "").trim();
  if (!code) return text;
  const name = entitlements.find(e => e.code === code)?.name ?? code;
  // Already prefixed — re-submitting a loaded draft must not stack them up.
  if (text.toLowerCase().startsWith(`${name.toLowerCase()}:`)) return text;
  return text ? `${name}: ${text}` : name;
}
