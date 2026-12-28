// The sheet of paper a salary statement is drawn on, and how big it is drawn.
//
// Both places that show a statement — an employee's own page and the
// directory's stack of eighty-five — draw the same thing: a white rectangle
// the size of A4 landscape with the sheet laid out inside it exactly as the
// printer will lay it out. The two used to compute that rectangle separately,
// three identical lines each, which is three lines too many for a measurement
// that has to agree between them.

import type { CSSProperties } from "react";
import { a4Landscape } from "@/lib/payroll/fit-to-page";

/** The 10mm the @page rule takes off every edge, in CSS pixels at 96 to the inch. */
export const MARGIN_PX = (10 / 25.4) * 96;

/** A4 landscape less those margins: 1047 by 718, the part that can be printed on. */
export const PRINTABLE = a4Landscape(10);

/** The whole sheet: 1123 by 794. */
export const PAPER = {
  width: PRINTABLE.width + MARGIN_PX * 2,
  height: PRINTABLE.height + MARGIN_PX * 2,
};

/**
 * The white rectangle, at a viewing size.
 *
 * `zoom` is the size it is drawn at against the size it prints: 1 is the
 * paper at life size, SCREEN_ZOOM is what a statement opens at.
 */
export function paperStyle(zoom: number): CSSProperties {
  return {
    width: PAPER.width * zoom,
    height: PAPER.height * zoom,
    padding: MARGIN_PX * zoom,
  };
}

/**
 * The statement inside it.
 *
 * `fitScale` is what the measuring found: the scale at which this particular
 * statement lands on one page. The sheet is laid out at the page width that
 * scale implies and then shrunk onto the drawn paper, so the layout — where
 * every column falls, where the table wraps — is the printer's layout and not
 * a second one arrived at by giving it a narrower box. Changing the viewing
 * size changes nothing about what comes out of the printer.
 */
export function sheetStyle(fitScale: number, zoom: number): CSSProperties {
  return {
    zoom: fitScale * zoom,
    width: PRINTABLE.width / fitScale,
    padding: 0,
  };
}
