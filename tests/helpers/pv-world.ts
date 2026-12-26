/**
 * The stand-in world a payment-voucher edge function runs against.
 *
 * Tables are plain arrays. `rpc` answers the one remote call the verification
 * path makes. `mail` and `push` record what would have gone out.
 */
export interface Row { [k: string]: unknown }

export const pvWorld: {
  tables: Record<string, Row[]>;
  user: { email: string } | null;
  /** Ministry + project pairs the signed-in caller may verify on the EXCO's behalf. */
  delegations: { email: string; ministry: string; project?: string | null }[];
  notifications: Row[];
  push: { to: string[]; title: string }[];
  /**
   * A second address to the account behind it, as resolve_role_email answers.
   *
   * Empty in almost every fixture, which is the ordinary case: an address is
   * its own account. Set it where a test is about somebody with two.
   */
  aliases: Record<string, string>;
} = { tables: {}, user: null, delegations: [], notifications: [], push: [], aliases: {} };

export function resetPv() {
  pvWorld.tables = {};
  pvWorld.user = null;
  pvWorld.delegations = [];
  pvWorld.notifications = [];
  pvWorld.push = [];
  pvWorld.aliases = {};
}

const norm = (v: unknown) => String(v ?? "").trim().toLowerCase();

/**
 * Tables that are simply empty when a test does not mention them.
 *
 * Every handler reads a few of these on its way to the thing being tested —
 * saved signatures, the voucher-number pool, the outbox. Requiring each test
 * to declare them would be noise, and the point of throwing on an unknown
 * table is to catch a query nobody expected, not this.
 */
const ALWAYS_PRESENT = [
  "user_security_credentials",
  "pv_number_pool",
  "notifications",
  // Marking a voucher paid asks both of these who the claim was for. Most
  // vouchers are nobody's claim, and a test about signatures should not have
  // to say so.
  "gm_claims",
  "purchase_requests",
];

/**
 * One term of a PostgREST `or=(...)` filter: "column.operator.value".
 *
 * Only eq and ilike, which is what the handlers use. The value is split off at
 * the second dot and never again, because an email address is full of dots and
 * is exactly what gets passed here.
 *
 * ilike is matched as case-insensitive equality. Postgres would also treat `_`
 * and `%` as wildcards, so the real database returns a superset of this — but
 * every caller filters exactly afterwards for that very reason, so a stub that
 * matched the wildcards would only be modelling a behaviour nothing relies on.
 */
function orTermMatches(row: Row, term: string): boolean {
  const first = term.indexOf(".");
  const second = term.indexOf(".", first + 1);
  if (first < 0 || second < 0) throw new Error(`the stub cannot read the filter "${term}"`);
  const column = term.slice(0, first);
  const op = term.slice(first + 1, second);
  const value = term.slice(second + 1);
  if (op !== "eq" && op !== "ilike") {
    throw new Error(`the stub knows nothing of the filter operator "${op}"`);
  }
  return norm(row[column]) === norm(value);
}

/** A query builder over pvWorld.tables, covering only the shapes these functions use. */
let rowCounter = 0;

export function pvQuery(table: string) {
  const eqs: Record<string, unknown> = {};
  /** Array columns: every value must be present in the row's array. */
  const containsAll: [string, unknown[]][] = [];
  const likes: [string, string][] = [];
  const inLists: [string, unknown[]][] = [];
  /** Each .or() call is one group of "column.op.value" terms; any may match. */
  const orGroups: string[][] = [];
  const isNull: string[] = [];
  let sort: { column: string; ascending: boolean } | null = null;
  let limit: number | null = null;
  let patch: Row | null = null;
  let inserted: Row[] | null = null;

  const rows = (): Row[] => {
    const src = pvWorld.tables[table] ?? (ALWAYS_PRESENT.includes(table) ? [] : undefined);
    if (!src) throw new Error(`the stub knows nothing of the table "${table}"`);
    const out = src.filter(r =>
      Object.entries(eqs).every(([c, v]) => norm(r[c]) === norm(v)) &&
      containsAll.every(([c, vs]) => {
        const held = Array.isArray(r[c]) ? (r[c] as unknown[]) : [];
        return vs.every(v => held.some(h => norm(h) === norm(v)));
      }) &&
      // A trailing % is the prefix form the voucher series uses; without one
      // the pattern is the whole value, which is how an address is matched.
      likes.every(([c, pattern]) => pattern.endsWith("%")
        ? norm(r[c]).startsWith(norm(pattern.slice(0, -1)))
        : norm(r[c]) === norm(pattern)) &&
      inLists.every(([c, vs]) => vs.some(v => norm(v) === norm(r[c]))) &&
      orGroups.every(terms => terms.some(t => orTermMatches(r, t))) &&
      isNull.every(c => r[c] === null || r[c] === undefined));
    if (sort) {
      const { column, ascending } = sort;
      out.sort((a, b) => (norm(a[column]) < norm(b[column]) ? -1 : norm(a[column]) > norm(b[column]) ? 1 : 0) * (ascending ? 1 : -1));
    }
    return limit === null ? out : out.slice(0, limit);
  };

  /** Apply a pending insert, once, and hand back what was written. */
  const flushInsert = (): Row[] | null => {
    if (!inserted) return null;
    const written = inserted.map(r => ({ id: `row-${++rowCounter}`, ...r }));
    inserted = null;
    if (table === "notifications") pvWorld.notifications.push(...written);
    else (pvWorld.tables[table] ??= []).push(...written);
    return written;
  };

  const q = {
    select: () => q,
    order: (column?: string, opts?: { ascending?: boolean }) => {
      if (column) sort = { column, ascending: opts?.ascending !== false };
      return q;
    },
    eq: (c: string, v: unknown) => { eqs[c] = v; return q; },
    contains: (c: string, vs: unknown[]) => { containsAll.push([c, vs]); return q; },
    in: (c: string, vs: unknown[]) => { inLists.push([c, vs]); return q; },
    or: (expr: string) => { orGroups.push(expr.split(",")); return q; },
    like: (c: string, pattern: string) => { likes.push([c, pattern]); return q; },
    // ilike: the same, and `norm` has been lowercasing both sides all along,
    // so the difference postgres draws between them does not arise here.
    // Added because the beneficiary's role is looked up with one -- the
    // address has been lowercased by then and user_roles.email need not be.
    ilike: (c: string, pattern: string) => { likes.push([c, pattern]); return q; },
    is: (c: string, v: unknown) => { if (v === null) isNull.push(c); return q; },
    limit: (n: number) => { limit = n; return q; },
    upsert: (rowsIn: Row | Row[]) => { inserted = Array.isArray(rowsIn) ? rowsIn : [rowsIn]; return q; },
    update: (p: Row) => { patch = p; return q; },
    insert: (rowsIn: Row | Row[]) => { inserted = Array.isArray(rowsIn) ? rowsIn : [rowsIn]; return q; },
    // insert(...).select(...).single() is how a row is written and read back,
    // so a pending insert is applied here rather than waiting for an await on
    // the builder itself.
    single: async () => {
      const wrote = flushInsert();
      if (wrote) return { data: wrote[0] ?? null, error: null };
      const r = rows()[0] ?? null;
      return { data: r, error: r ? null : { message: "no rows" } };
    },
    maybeSingle: async () => {
      const wrote = flushInsert();
      if (wrote) return { data: wrote[0] ?? null, error: null };
      return { data: rows()[0] ?? null, error: null };
    },
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
      if (inserted) {
        flushInsert();
        return Promise.resolve({ error: null }).then(res, rej);
      }
      if (patch) {
        for (const r of rows()) Object.assign(r, patch);
        return Promise.resolve({ error: null }).then(res, rej);
      }
      return Promise.resolve({ data: rows(), error: null }).then(res, rej);
    },
  };
  return q;
}

export function pvClient() {
  return {
    from: pvQuery,
    rpc: async (name: string, args: Record<string, unknown>) => {
      // resolve_role_email: which account is behind this address?
      //
      // The directory answers it so that a person's second address does not
      // look like a different person to the guards that ask "is the signer
      // the payee?". The stub has no alias table: every address is its own
      // account, which is what the fixtures mean and what the guards then
      // compare. Without this the function threw, and three tests about who
      // may not sign reported a 500 rather than the 403 they were checking.
      if (name === "resolve_role_email") {
        const login = String(args.p_login ?? "").trim().toLowerCase();
        const alias = pvWorld.aliases?.[login];
        return { data: alias ? alias.trim().toLowerCase() : login };
      }
      // is_delegated_verifier: has the EXCO handed this budget line to them?
      if (name !== "is_delegated_verifier") {
        throw new Error(`the stub knows nothing of the function "${name}"`);
      }
      const hit = pvWorld.delegations.some(d =>
        norm(d.email) === norm(args.p_email) &&
        norm(d.ministry) === norm(args.p_ministry) &&
        // No project on the delegation means the whole ministry.
        (!d.project || norm(d.project) === norm(args.p_project)));
      return { data: hit };
    },
    auth: {
      getUser: async () => ({
        data: { user: pvWorld.user },
        error: pvWorld.user ? null : { message: "no session" },
      }),
    },
  };
}
