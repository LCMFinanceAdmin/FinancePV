// Finding one person in a stack of eighty-five statements.
//
// Walking the stack with the arrow keys is fine for checking it through and
// useless for answering "what is Adeline on this year" — eighty-five presses
// in the worst case, and no way to know how far along she is. Typing a few
// letters of a name should land on her.
//
// Employee numbers are matched too. Finance reads them off other documents —
// a run, a bank file, an EA form — where the number is what is printed and
// the spelling of a name may not be.

export interface SearchablePerson {
  full_name?: string | null;
  emp_no?: string | null;
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const fold = (v: string) => text(v).toLowerCase().replace(/\s+/g, " ");

/**
 * Where a person's name matched, so the caller can tell a strong match from
 * a weak one without matching twice.
 */
export type MatchKind = "name-start" | "word-start" | "name-contains" | "emp-no";

export interface Match<T> {
  person: T;
  kind: MatchKind;
  /** Position in the list, so picking a suggestion can jump straight there. */
  index: number;
}

const RANK: Record<MatchKind, number> = {
  "emp-no": 0, "name-start": 1, "word-start": 2, "name-contains": 3,
};

/**
 * The people worth offering for what has been typed.
 *
 * Ordered by how the match was made, not alphabetically: somebody typing
 * "low" means LOW HUI CHING before ADELINE LOW, and both before anyone with
 * "low" buried inside a word. Within a kind the list's own order is kept,
 * because that is the order the statements are in.
 *
 * WORD STARTS MATTER HERE. Malaysian names are commonly written surname
 * first and the person is known by a later word — typing "hui" should find
 * ADELINE LOW HUI CHING. A plain "contains" would find her too, but ranked
 * below every incidental match, which is the wrong way round.
 */
export function searchPeople<T extends SearchablePerson>(
  people: readonly T[],
  query: string,
  limit = 8,
): Match<T>[] {
  const q = fold(query);
  if (!q) return [];

  const out: Match<T>[] = [];
  people.forEach((person, index) => {
    const name = fold(person.full_name ?? "");
    const no = fold(person.emp_no ?? "");

    if (no && no.includes(q)) { out.push({ person, kind: "emp-no", index }); return; }
    if (!name) return;
    if (name.startsWith(q)) { out.push({ person, kind: "name-start", index }); return; }
    // A word start: after a space, or after a hyphen or slash, which is how
    // A/P, A/L and double-barrelled names are written.
    if (name.split(/[\s/-]+/).some(w => w.startsWith(q))) {
      out.push({ person, kind: "word-start", index }); return;
    }
    if (name.includes(q)) out.push({ person, kind: "name-contains", index });
  });

  return out
    .sort((a, b) => RANK[a.kind] - RANK[b.kind] || a.index - b.index)
    .slice(0, limit);
}

/** The exact person behind a typed name, if there is exactly one. */
export function soleMatch<T extends SearchablePerson>(
  people: readonly T[], query: string,
): Match<T> | null {
  const hits = searchPeople(people, query, 2);
  return hits.length === 1 ? hits[0] : null;
}
