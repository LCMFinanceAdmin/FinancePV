// Who is in the batch.
//
// Pulled out of the picker so it can be tested: the component is JSX, and
// these are the rules that decide how many statements come out of a printer.
// Getting them wrong is not a layout bug.
//
// EVERYONE IS NULL, NOT A SET OF EVERYBODY. The default has to survive the
// list changing underneath it. Held as a set, somebody added by the filter
// behind the window would arrive unticked and be left out of the batch in
// silence -- which is the exact failure this screen exists to prevent. Held
// as null, the default means "whoever is on the list", and only a deliberate
// tick turns it into named people.

export interface Pickable {
  id: string;
  /** False for somebody with no salary on record: nothing to print. */
  printable: boolean;
}

/** Null means everyone; otherwise the named ones, ignoring any that cannot print. */
export function chosenCount(people: readonly Pickable[], selected: ReadonlySet<string> | null): number {
  const can = people.filter(p => p.printable);
  return selected === null ? can.length : can.filter(p => selected.has(p.id)).length;
}

export function isChosen(p: Pickable, selected: ReadonlySet<string> | null): boolean {
  return p.printable && (selected === null || selected.has(p.id));
}

/**
 * Fold a set that happens to hold everybody back to null.
 *
 * Without this, ticking the last person back on leaves a set that looks the
 * same and behaves differently -- it would stop following the list. The
 * default is a state, not a coincidence, so it is restored explicitly.
 */
function settle(next: Set<string>, people: readonly Pickable[]): Set<string> | null {
  const can = people.filter(p => p.printable);
  return next.size === can.length && can.every(p => next.has(p.id)) ? null : next;
}

/** The set as it stands, spelled out, ready to be changed. */
function explicit(people: readonly Pickable[], selected: ReadonlySet<string> | null): Set<string> {
  return new Set(selected === null ? people.filter(p => p.printable).map(p => p.id) : selected);
}

/** Tick one person on or off. Somebody with nothing to print cannot be ticked. */
export function toggleOne(
  people: readonly Pickable[], selected: ReadonlySet<string> | null, id: string,
): Set<string> | null {
  const person = people.find(p => p.id === id);
  if (!person?.printable) return selected === null ? null : new Set(selected);
  const next = explicit(people, selected);
  if (next.has(id)) next.delete(id); else next.add(id);
  return settle(next, people);
}

/**
 * All or none of a subset -- what is on screen when a search has narrowed
 * the list. "None" against three shown names means those three, not a
 * cleared batch, which is what somebody searching for a name expects.
 */
export function setMany(
  people: readonly Pickable[], selected: ReadonlySet<string> | null,
  shown: readonly Pickable[], on: boolean,
): Set<string> | null {
  const next = explicit(people, selected);
  for (const p of shown) {
    if (!p.printable) continue;
    if (on) next.add(p.id); else next.delete(p.id);
  }
  return settle(next, people);
}
