// A saved starting point for a voucher.
//
// "Travel to Ministerium" is the same form every month: the same payee, the
// same ministry, the same two lines with only the date and the amount moving.
// A favourite is that form, kept by the person who files it, and poured back
// into a blank one.
//
// ONE DEFINITION, TWO DIRECTIONS. `capture` and `apply` are written beside
// each other on purpose. A favourite that saves a field the form will not
// fill, or fills one it never saved, is a bug nobody notices until somebody
// submits a voucher with last month's amount on it — so the list of fields
// lives in `FIELDS` below and both directions read it.
//
// A FAVOURITE FILLS WHAT IT HOLDS, AND NOTHING ELSE. There is no distinction
// here between "a favourite payee" and "a saved form": a favourite that knows
// only a payee fills only the payee block, and one that also knows a ministry
// and three lines fills those too. Two kinds would mean two pickers, two
// tables and a question at save time that nobody wants to answer; one kind
// with a name on it covers both, and `describe` says what each will do before
// it is used.
//
// WHAT IS NEVER SAVED. The date, the applicant, the signature, and the
// reference to an earlier voucher. The first three belong to the submission
// rather than to the habit, and a stale reference number pointing at last
// month's correction is worse than a blank one.

import type { PVLineItem } from "@/lib/types";

/** The form fields a favourite can carry, as named on the form. */
export interface FavouriteForm {
  payee_name: string;
  payment_method: string;
  payee_bank_name: string;
  payee_bank_acct: string;
  biller_code: string;
  ref_no: string;
  dept: string;
  ministry: string;
  project: string;
  purpose: string;
  line_items: PVLineItem[];
}

/** A row of `favourites`, which spells some of them differently. */
export interface FavouriteRow {
  id: string;
  name: string;
  owner_email: string;
  payee: string | null;
  method: string | null;
  payee_bank_name: string | null;
  payee_bank_acct: string | null;
  biller_code: string | null;
  ref_no: string | null;
  dept: string | null;
  ministry: string | null;
  project: string | null;
  purpose: string | null;
  amount: number | string | null;
  /** The line items, as JSON. The column predates this and is named for them. */
  categories_json: string | null;
  last_used?: string | null;
}

/**
 * The form field each column fills, and the other way round.
 *
 * The column names are the ones the table was created with two generations of
 * this app ago. Renaming them would be a migration whose only effect is to
 * make this map shorter, which is not a reason to touch a table.
 */
const FIELDS = [
  ["payee", "payee_name"],
  ["method", "payment_method"],
  ["payee_bank_name", "payee_bank_name"],
  ["payee_bank_acct", "payee_bank_acct"],
  ["biller_code", "biller_code"],
  ["ref_no", "ref_no"],
  ["dept", "dept"],
  ["ministry", "ministry"],
  ["project", "project"],
  ["purpose", "purpose"],
] as const satisfies readonly (readonly [keyof FavouriteRow, keyof FavouriteForm])[];

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** The lines worth keeping: a description or an amount, not a blank row. */
function keptLines(items: readonly PVLineItem[]): PVLineItem[] {
  return items
    .filter(i => text(i.description) !== "" || Number(i.amount) > 0)
    .map(i => ({
      description: text(i.description),
      // The amount is saved because most of these repeat at the same figure.
      // Where it does not, it is one field to change against a form that was
      // otherwise going to be typed from nothing.
      amount: Number(i.amount) || 0,
      ...(i.claim_code ? { claim_code: i.claim_code } : {}),
    }));
}

/** What to write when somebody saves the form they are looking at. */
export function capture(
  name: string,
  form: FavouriteForm,
  ownerEmail: string,
): Omit<FavouriteRow, "id"> & { categories_json: string } {
  const lines = keptLines(form.line_items ?? []);
  const row = {
    name: name.trim(),
    owner_email: ownerEmail.trim().toLowerCase(),
    amount: lines.reduce((t, l) => t + l.amount, 0),
    categories_json: JSON.stringify(lines),
  } as Omit<FavouriteRow, "id"> & { categories_json: string };
  for (const [col, field] of FIELDS) {
    (row as Record<string, unknown>)[col] = text(form[field]);
  }
  return row;
}

/** The lines a favourite carries, or none where it carries a date-only row. */
export function linesOf(fav: Pick<FavouriteRow, "categories_json">): PVLineItem[] {
  try {
    const parsed = JSON.parse(fav.categories_json ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((i): i is PVLineItem => !!i && typeof i === "object")
      .map(i => ({ description: text(i.description), amount: Number(i.amount) || 0,
                   ...(i.claim_code ? { claim_code: i.claim_code } : {}) }));
  } catch {
    // A row somebody edited by hand. Better an empty list than a crash on a
    // page whose whole job is to save somebody typing.
    return [];
  }
}

/**
 * The form, with the favourite poured into it.
 *
 * Only the fields the favourite actually holds are touched; a blank one leaves
 * whatever is already on the form, so picking a payee-only favourite does not
 * wipe a ministry somebody has already chosen.
 *
 * The date on each line is deliberately left empty. It is the one thing that
 * is never the same twice, and a date carried over from last month is the
 * kind of wrong that reads as right.
 */
export function apply<T extends FavouriteForm>(fav: FavouriteRow, form: T): T {
  const next = { ...form };
  for (const [col, field] of FIELDS) {
    const saved = text(fav[col]);
    if (saved) (next as Record<string, unknown>)[field] = saved;
  }
  const lines = linesOf(fav);
  if (lines.length > 0) {
    next.line_items = lines.map(l => ({ ...l, date: "" }));
  }
  return next;
}

/** One line saying what picking this will fill. */
export function describe(fav: FavouriteRow): string {
  const parts: string[] = [];
  if (text(fav.payee)) parts.push(text(fav.payee));
  const where = [text(fav.ministry), text(fav.project)].filter(Boolean).join(" · ");
  if (where) parts.push(where);
  const lines = linesOf(fav);
  if (lines.length > 0) {
    parts.push(`${lines.length} line${lines.length === 1 ? "" : "s"}`);
  }
  return parts.length ? parts.join(" — ") : "Nothing saved on it yet";
}

/**
 * Does this favourite carry anything at all?
 *
 * The payment method does not count. Every blank form opens on Online
 * Transfer, so a favourite holding only that would offer to fill in exactly
 * what is already there — a row in the list that does nothing when picked.
 */
export function isEmpty(row: Omit<FavouriteRow, "id" | "name" | "owner_email">): boolean {
  const anyField = FIELDS.some(([col]) =>
    col !== "method" && text(row[col as keyof typeof row]));
  return !anyField && linesOf(row as Pick<FavouriteRow, "categories_json">).length === 0;
}
