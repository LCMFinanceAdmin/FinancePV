// Choosing the scale that puts a document on one page.
//
// The Employee Salary Statement is printed from the browser, and the markup it
// prints is the markup on screen. Whether it lands on one sheet of A4 is
// therefore a question about pixels, answered at print time by laying the
// sheet out at a scale and measuring it.
//
// Pulled out of the modal because the choosing is the part that was wrong and
// the measuring is the part that needs a browser. Here it is a pure function
// over "how tall is it at scale s", which is a thing a test can answer.
//
// What was wrong: the scan ran from 150% down to 40% in 5% steps and, if
// nothing fitted, applied NO scale at all. So the one document that genuinely
// needed shrinking — the one too tall at 40% — was printed at full size and
// ran over three pages. A floor is a limit on how small to go, not an
// instruction to give up; the sheet that hits it should come out at the floor.
//
// The statement has grown since that floor was set: PTPTN, the make-up block
// and the revision log all arrived afterwards, and each of them ate into the
// slack the 5% steps were tuned against.

export interface FitOptions {
  /** Smallest scale worth printing at. Below this the figures stop being read. */
  min?: number;
  /** Largest scale to try. Above 1 the sheet grows to fill a page it underfills. */
  max?: number;
  /** How close to the true answer to get before stopping. */
  precision?: number;
  /**
   * Pixels to keep in hand against a page that is measured and then moves.
   *
   * It does move. A sheet measured the instant it is laid out came back at
   * 718 against a 718 page, and two pixels taller once the fonts had settled
   * — and two pixels is a second sheet of paper with nothing on it. Rounding
   * between the browser's layout units and the printer's does the same thing.
   *
   * Cheap insurance: eight pixels off a 718-pixel page is about one percent
   * of the scale, which is invisible, against an outcome that is not.
   */
  safetyPx?: number;
}

const DEFAULTS = { min: 0.3, max: 1.5, precision: 0.01, safetyPx: 0 };

/**
 * The largest scale at which the document fits, or the floor if none does.
 *
 * `heightAt` lays the document out at that scale and returns its height in the
 * same units as `pageH`. It is called about a dozen times — a binary search
 * rather than the old descending scan, because each call forces a reflow and
 * 1% steps across that range would be 120 of them.
 *
 * Height is taken to fall as the scale falls. That is true of this document
 * and of any document whose width grows with its scale; it is worth writing
 * down because a binary search is only correct if it holds.
 *
 * Returning the floor rather than nothing is the whole point. A caller that is
 * handed 0 has to decide what to do about it and the old one decided wrong.
 */
export function chooseScale(
  heightAt: (scale: number) => number,
  pageH: number,
  opts: FitOptions = {},
): number {
  const { min, max, precision, safetyPx } = { ...DEFAULTS, ...opts };
  const budget = pageH - safetyPx;

  // The common case by far: it already fits at full size, or better than full
  // size. Checking the top first costs one layout and skips the search.
  if (heightAt(max) <= budget) return max;

  let lo = min;   // assumed to fit, or to be the best we will do
  let hi = max;   // known not to fit
  while (hi - lo > precision) {
    const mid = (lo + hi) / 2;
    if (heightAt(mid) <= budget) lo = mid; else hi = mid;
  }

  // lo is the answer unless even the floor was too tall, in which case it is
  // the floor and the document will paginate however it is printed. Printing
  // it at the floor still gives the fewest pages, which is what was asked for.
  return Number(lo.toFixed(4));
}

/**
 * Does the document fit at the scale chosen?
 *
 * Worth asking separately so a caller can say so rather than quietly producing
 * two pages. The statement's own answer to "it does not" is to print at the
 * floor anyway, but a caller that wants to warn somebody can.
 */
export function fitsAt(
  heightAt: (scale: number) => number,
  pageH: number,
  scale: number,
): boolean {
  return heightAt(scale) <= pageH;
}

/** A4 landscape, less margins, in CSS pixels at 96 to the inch. */
export function a4Landscape(marginMm = 10): { width: number; height: number } {
  return {
    width: ((297 - marginMm * 2) / 25.4) * 96,
    height: ((210 - marginMm * 2) / 25.4) * 96,
  };
}
