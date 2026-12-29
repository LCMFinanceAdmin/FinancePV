// How much of the page each block of the salary statement takes.
//
// Here rather than in either renderer because this is precisely the kind of
// decision the two have drifted on before: the printed sheet gained the
// service line, the EPF number and the bank while the attachment an employee
// received still showed a date commenced and nothing else. A number that has
// to agree between two drawings of one document is written down once.
//
// Only the HTML reads these as CSS. The PDF reaches the same places its own
// way -- its months table is fixed point widths that have always summed to
// about three quarters of the page -- so what it takes from here is the
// head width, and the comment beside its column table says where the other
// number went.

/**
 * The months table.
 *
 * Stretched to fill the page, twelve columns of eight-character figures
 * carried about seventy points of air each, and a row read left to right --
 * the gross, the five things that come off it, the net -- was read across
 * four inches of nothing.
 *
 * A target rather than a cap, and it costs nothing: a figure has nowhere to
 * break, so the columns simply close up and the sheet's height does not
 * move. A statement carrying EPL, PTPTN, unpaid days and custom columns
 * needs more than this and takes it, because no browser lays a table out
 * narrower than the figures in it.
 */
export const MONTHS_WIDTH = "75%";

/**
 * The profile and the postings, above the table.
 *
 * Label-and-value rather than figures: across A4 landscape a label sat four
 * inches from the thing it labelled, and reading "Bank" and the account
 * number as one fact meant crossing the page.
 *
 * Narrower than the table below them, and unlike the table it is not free.
 * These wrap at every space, so room taken off them comes back as height,
 * and the sheet is fitted to its page by shrinking the type -- which means
 * width taken off these two is paid for by every figure in the table getting
 * smaller. Measured on a real sheet: at two thirds it costs 37 pixels of
 * 1295, about 3% off the fitted scale, and wraps the bank account and the
 * service line. That is where it stops being a good trade.
 */
export const HEAD_WIDTH = "65%";
