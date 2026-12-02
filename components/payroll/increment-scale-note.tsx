// What the increment scale says, under the boxes somebody types into.
//
// Its own file so that scripts/preview-employee-modal.tsx can render it with
// a schedule of its choosing. Left inside the form, a static render could
// only ever show one of its branches: the form seeds its revision date from
// the commencement date, and on that date nobody has been awarded anything
// yet, so the "no award due" line was the only one anybody could look at.
//
// It states and does not act. The boxes keep whatever Finance types; where
// the keyed figures and the scale disagree, the note says so and stops.

import { scaleFor, type IncrementSchedule } from "@/lib/payroll/increment-scale";

/** How a directory category reads in a sentence. */
const CATEGORY_LABEL: Record<string, string> = {
  PASTOR: "a pastor", PARISH_WORKER: "a parish worker",
  HQ_STAFF: "HQ staff", VOLUNTEER: "a volunteer",
};

const MONTH = (m: number) => (m === 1 ? "January" : "July");
const rm = (v: number) => `RM${v.toLocaleString("en-MY")}`;

export function IncrementScaleNote({
  schedule, category, hasCommencementDate, keyedCarried, keyedCurrent,
}: {
  schedule: IncrementSchedule | null;
  /** The directory category, which is what decides whose scale applies. */
  category: string | null;
  hasCommencementDate: boolean;
  /** What is in the carried box now, so a difference can be pointed at. */
  keyedCarried: number;
  keyedCurrent: number;
}) {
  // Every way of having nothing to say, each said out loud.
  //
  // Returning null for any of them leaves a blank where every other record
  // shows figures, and a blank reads as "nothing is due" when what it means
  // is that nobody has told the app enough to work it out. The categories on
  // the payroll all have a scale now, so the quiet failure left is a record
  // whose directory link is missing — which is precisely the one that would
  // otherwise say nothing at all.
  if (!schedule) {
    const why =
      !category
        ? <>no directory category on this record. The scale turns on it &mdash; a
            pastor, a parish worker and HQ staff are on three different ones &mdash;
            so there is nothing to read until the payroll record is linked to
            the directory.</>
      : !scaleFor(category)
        ? <>none recorded for {CATEGORY_LABEL[category] ?? category.toLowerCase().replace(/_/g, " ")}.
            One category&rsquo;s scale is never shown against another&rsquo;s, so key these
            from the paper record.</>
      : !hasCommencementDate
        ? <>no commencement date on this record, so the cycle and the award
            cannot be worked out.</>
        : null;
    if (!why) return null;
    return (
      <p className={`sm:col-span-3 -mt-1 text-[11px] leading-relaxed ${
        hasCommencementDate && category && scaleFor(category) ? "text-stone-500" : "text-amber-700"}`}>
        <span className="font-semibold">Scale</span> &mdash; {why}
      </p>
    );
  }

  const { awards, carried, current, next } = schedule;
  const matches = keyedCarried === carried && keyedCurrent === current;

  return (
    <p className="sm:col-span-3 -mt-1 text-[11px] leading-relaxed text-stone-500">
      <span className="font-semibold text-stone-600">Scale</span>
      {awards.length === 0 ? (
        <> &mdash; no award due yet. The first falls in {MONTH(next.month)} {next.year},
          at {rm(next.amount)} a month.</>
      ) : (
        <> &mdash; {awards.length} award{awards.length === 1 ? "" : "s"} by then:{" "}
          <span className="tabular-nums font-medium text-stone-600">{rm(carried)}</span> carried
          and <span className="tabular-nums font-medium text-stone-600">{rm(current)}</span> for
          the current year. Next {rm(next.amount)} in {MONTH(next.month)} {next.year}.</>
      )}
      {awards.length > 0 && !matches && (
        <span className="text-amber-700"> The boxes say something else, which may well be
          right &mdash; the scale is shown, never applied.</span>
      )}
    </p>
  );
}
