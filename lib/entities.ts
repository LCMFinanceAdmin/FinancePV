// The bodies a voucher can be drawn on, and the account each is paid from.
//
// The stamp in the voucher's "For Office Use Only" box says which body and which
// bank a payment leaves. It was written out per body at each place a voucher is
// drawn — the submit form, the voucher page, the PDF — so BAM appeared in all
// three, LSC and HLE in one, and LGB in none. A body added next year would need
// finding in three files, and would be missed in two.
//
// One map, read by all three. The bank names match bank_accounts, which is where
// the paid archive gets them from (migrations 162 and 163).

export interface PvEntity {
  /** What the stamp reads — also the voucher number's prefix. */
  code: string;
  /** The account it is disbursed from. */
  bank: string;
  /** The body's name, for the header line above the title. */
  name: string;
  /** Set where the account is in another body's name — see migration 163. */
  registeredTo?: string;
}

export const PV_ENTITIES: Record<string, PvEntity> = {
  // The church itself, paid from Public Bank — HOME_BANK in lib/banks, and the
  // "Disbursement Account" of migration 033. It had no entry here because its
  // vouchers printed no stamp at all; the box simply said "Not labelled", which
  // named neither the body nor the account the money actually leaves.
  LCM: { code: "LCM", bank: "PBB",         name: "Lutheran Church in Malaysia" },
  BAM: { code: "BAM", bank: "MAYBANK",     name: "Building Asset Management" },
  LSC: { code: "LSC", bank: "RHB",         name: "Luther Study Centre" },
  HLE: { code: "HLE", bank: "MAYBANK",     name: "Highlands Lakeview Enterprises Sdn. Bhd." },
  LGB: { code: "LGB", bank: "HONG LEONG",  name: "Lutheran Garden Berhad", registeredTo: "LCM" },
};

/** The body a voucher's type names, or null where it names none. */
export const pvEntity = (pvType?: string | null): PvEntity | null =>
  pvType ? (PV_ENTITIES[pvType] ?? null) : null;

/** Where a voucher is drawn when nothing names a body: the church itself. */
export const DEFAULT_PV_ENTITY = PV_ENTITIES.LCM;

/**
 * What the "For Office Use Only" box stamps.
 *
 * The body the voucher's type names, else the one its stored label names, else
 * LCM. There is always an answer: a voucher is drawn on some body and leaves
 * some account, so a blank box — or the "Not labelled" that used to fill it —
 * was never the truth about the payment, only about what this system had
 * recorded. An ordinary LCM voucher is the common case, not a gap.
 */
export function pvStamp(pvType?: string | null, pvLabel?: string | null): PvEntity {
  const named = pvEntity(pvType);
  if (named) return named;
  // Labels predate this map and carry the code in front — "LSC - Luther Study
  // Centre", "LCM - PBB" in the 2026 import — so read it off and use it when
  // the body is one we know.
  const code = pvLabel?.split(" - ")[0]?.trim().toUpperCase();
  return (code ? PV_ENTITIES[code] : undefined) ?? DEFAULT_PV_ENTITY;
}
