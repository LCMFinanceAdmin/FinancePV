// Who has been paid before, and how.
//
// Typing a bank account number is the slowest and most error-prone thing on
// the voucher form, and for most payments it is the same number as last time.
// This builds the list of payees out of the vouchers already filed, so it is
// never out of date and nobody has to maintain it.
//
// FROM VOUCHERS, NOT FROM A BOOK. There is a `payees` table in this database
// with ten rows and no reader. It would have to be granted to every signed-in
// account to be useful here, which would put every payee's bank account in
// front of everybody. Vouchers are already scoped by row-level security, so a
// suggestion built from them is honestly limited to the payments a person can
// already see — and it stays current without anybody curating it.
//
// AN ACCOUNT NUMBER IS A MONEY DECISION. That is the whole reason this file
// exists rather than a `.order("submitted_at").limit(1)` in the page. A payee
// paid into two different accounts over the years must not have the newer one
// filled in silently: the form says there is more than one and names them.
// Quietly choosing is how money reaches a closed account, or the wrong one.

export interface PastPayment {
  payee_name: string | null;
  payee_bank_name: string | null;
  payee_bank_acct: string | null;
  biller_code: string | null;
  payment_method: string | null;
  /** Any sortable stamp; the newest wins. */
  submitted_at: string | null;
}

export interface PayeeAccount {
  bank_name: string;
  bank_acct: string;
  lastPaid: string | null;
  times: number;
}

export interface KnownPayee {
  /** As it was last spelled, which is what the next voucher should carry. */
  name: string;
  bank_name: string;
  bank_acct: string;
  biller_code: string;
  payment_method: string;
  /** Vouchers to this payee, however they were spelled. */
  times: number;
  lastPaid: string | null;
  /**
   * Accounts other than the one above, newest first.
   *
   * Empty for almost everybody. Where it is not, the form must say so before
   * it fills anything in.
   */
  otherAccounts: PayeeAccount[];
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
/**
 * A name as it should be carried onto the next voucher.
 *
 * The newest spelling wins — it is the one somebody most recently thought
 * was right — but runs of spaces are closed up. "shell   malaysia" typed in
 * a hurry is the same name, and copying the hurry forward serves nobody.
 */
const tidyName = (v: string) => text(v).replace(/\s+/g, " ");
const key = (name: string) => text(name).toLowerCase().replace(/\s+/g, " ");
/** Spaces and dashes are typed inconsistently and are not part of the number. */
const acctKey = (v: string) => text(v).replace(/[\s-]/g, "");

const newer = (a: string | null, b: string | null) =>
  (a ?? "") > (b ?? "") ? a : b;

/**
 * The payees these vouchers know about, most recently paid first.
 *
 * A payee is one entry however the name was capitalised or spaced; the
 * spelling kept is the one on the newest voucher, because that is the one
 * somebody most recently thought was right.
 */
export function buildPayeeBook(rows: readonly PastPayment[]): KnownPayee[] {
  const groups = new Map<string, PastPayment[]>();
  for (const r of rows) {
    const k = key(r.payee_name ?? "");
    if (!k) continue;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(r);
  }

  const out: KnownPayee[] = [];
  for (const [, payments] of groups) {
    // Newest first, so the first non-empty value of anything is the latest.
    const sorted = [...payments].sort((a, b) =>
      (b.submitted_at ?? "").localeCompare(a.submitted_at ?? ""));
    /** The newest non-empty value of a field across this payee's vouchers. */
    const latest = (pick: (p: PastPayment) => string | null) =>
      text(sorted.map(pick).find(v => text(v)) ?? "");

    // Every distinct account this payee has been paid into.
    const accounts = new Map<string, PayeeAccount>();
    for (const p of sorted) {
      const acct = text(p.payee_bank_acct);
      if (!acct) continue;
      const k = acctKey(acct);
      const held = accounts.get(k);
      if (held) {
        held.times += 1;
        held.lastPaid = newer(held.lastPaid, p.submitted_at);
      } else {
        accounts.set(k, {
          bank_name: text(p.payee_bank_name), bank_acct: acct,
          lastPaid: p.submitted_at, times: 1,
        });
      }
    }
    const byRecency = [...accounts.values()].sort((a, b) =>
      (b.lastPaid ?? "").localeCompare(a.lastPaid ?? ""));
    const main = byRecency[0];

    out.push({
      name: tidyName(sorted[0].payee_name ?? ""),
      bank_name: main?.bank_name ?? latest(p => p.payee_bank_name),
      bank_acct: main?.bank_acct ?? "",
      biller_code: latest(p => p.biller_code),
      payment_method: latest(p => p.payment_method),
      times: sorted.length,
      lastPaid: sorted[0].submitted_at,
      otherAccounts: byRecency.slice(1),
    });
  }

  return out.sort((a, b) => (b.lastPaid ?? "").localeCompare(a.lastPaid ?? ""));
}

/**
 * The payees worth offering for what has been typed so far.
 *
 * A name that starts with the query comes before one that merely contains it:
 * somebody typing "Shell" means the one called Shell, not "Petronas (Shell
 * Card)". Nothing is offered for an empty box — a list of everybody is a
 * dropdown, and the field is free text for a reason.
 */
export function matchPayees(
  book: readonly KnownPayee[],
  query: string,
  limit = 6,
): KnownPayee[] {
  const q = key(query);
  if (!q) return [];
  const starts: KnownPayee[] = [], holds: KnownPayee[] = [];
  for (const p of book) {
    const n = key(p.name);
    if (n === q) continue;              // already typed in full
    if (n.startsWith(q)) starts.push(p);
    else if (n.includes(q)) holds.push(p);
  }
  return [...starts, ...holds].slice(0, limit);
}

/** The exact payee behind a name, if the vouchers know one. */
export function findPayee(
  book: readonly KnownPayee[],
  name: string,
): KnownPayee | null {
  const q = key(name);
  return q ? book.find(p => key(p.name) === q) ?? null : null;
}
