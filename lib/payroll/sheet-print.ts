import { chooseScale } from "@/lib/payroll/fit-to-page";

/**
 * How the salary statement looks on paper.
 *
 * Lifted out of the employee page when the statement itself did, so that a
 * sheet printed from somebody's own page and the same sheet printed in a
 * stack of eighty-four carry the same rules. Keyed on .ys-sheet rather than
 * an id, because a stack has many of them.
 *
 * The type sizes deliberately sit OUTSIDE the print media query: the fit is
 * measured in beforeprint, and the browser has not switched to print styles
 * by then -- measuring 10px type and then printing 22px would answer the
 * wrong question entirely. What is on screen is therefore the page, scaled.
 */
export const SHEET_PRINT_CSS = `
      /* A stack waiting to be printed is laid out, so it can be measured, but
         off to the side where nobody sees it. Not display:none -- an element
         that is not laid out has no height to measure, and the fit below is
         the whole reason it is mounted early. */
      .ys-stack { position: absolute; left: -30000px; top: 0; }
      /* ── How the statement's tables look, on screen and on paper ──────────
         Kept here rather than on sixty className strings so the rules read as
         the decisions they are, and so one change lands everywhere at once. */

      /* Black gridlines, heavy enough to survive a grayscale photocopy. The
         app's stone-200 hairlines look right on a screen and all but vanish
         off a printer. */
      .ys-sheet table { border-collapse: collapse; }
      .ys-sheet table th,
      .ys-sheet table td { border: 1.5px solid #000 !important; }

      /* Everything sits centred in its cell, headings included, so a column
         and its heading line up. Both tables: the profile reads as a form
         once it is centred, and a statement whose two halves were aligned
         differently looked like two documents stapled together. */
      .ys-sheet table th,
      .ys-sheet table td { text-align: center !important; }

      /* -- Room to breathe --------------------------------------------------
         Five more pixels between every row, which is close to exactly the
         slack the page had left over.

         The horizontal padding goes the other way, down from 8px a side to 3.
         The months table is the widest thing on the sheet and was already
         within a whisker of the paper's edge, so that padding was the only
         width there was to give back -- and giving it back is what lets the
         figures themselves grow, by way of the fit step, which now scales up
         as well as down. */
      .ys-sheet table th,
      .ys-sheet table td { padding-top: 6.5px !important; padding-bottom: 6.5px !important; }
      .ys-sheet .ys-months th,
      .ys-sheet .ys-months td { padding-left: 3px !important; padding-right: 3px !important; }

      /* Ten pixels on every size. Written out rather than scaled, because
         each step here is a deliberate distance from the next -- a heading, a
         figure, a footnote -- and multiplying them would close those gaps up.

         This only fits because of the 3px horizontal padding above. At the
         8px it used to carry, a figure like 2,660.00 had nowhere to break and
         Chrome clipped the Net and Total LCM columns clean off the paper
         rather than wrapping them. The two changes are one change. */
      .ys-sheet table { font-size: 22px !important; }
      .ys-sheet table th { font-size: 21px !important; }
      .ys-sheet table td { font-size: 22px !important; }
      .ys-sheet table th div:first-child { font-size: 20px !important; }
      .ys-sheet table th div:last-child  { font-size: 18px !important; }

      /* The three lines of the header, each addressed by name rather than by
         position: the employee's name is positioned out of the flow now, and
         nth-child stopped meaning what it used to.

         Forty-five on the title is fifteen more than it was set at before it
         had to be read from across a desk, and the name sits at the thirty
         the title gave up. The sheet is laid out at about twice the size it
         prints at and then scaled to fit, so there is room for both on the
         line; a name long enough to reach the title wraps inside its third
         rather than pushing anything along. */
      .ys-sheet .ys-head .ys-head-org   { font-size: 21px !important; }
      .ys-sheet .ys-head .ys-head-title { font-size: 45px !important; }
      .ys-sheet .ys-head .ys-head-name  { font-size: 30px !important; }
      .ys-sheet .ys-caption { font-size: 22px !important; }
      /* The three explanatory blocks under the table were each set a few
         points below it, on the reasoning that a footnote is a footnote.
         On paper, after the sheet is scaled to fit, that put them at about
         ten pixels against the table's twelve -- and they are the part a
         reader has to read, where the table is a part they scan. Raised
         deliberately above the table: the figures are dense and tolerate
         being small, the prose explaining them does not. */
      .ys-sheet .ys-notes,
      .ys-sheet .ys-notes p { font-size: 28px !important; }
      /* Print scales the type and not the widths, so a block added without a
         rule here comes out at half the size of its own heading. */
      .ys-sheet .ys-revisions div,
      .ys-sheet .ys-revisions span { font-size: 29px !important; }
      .ys-sheet .ys-revisions .ys-rev-head { font-size: 27px !important; }
      /* The label column is sized for the 9.5px it wears on screen. Print
         scales the type and not the width, so "STATUTORY" ran straight under
         the first box; the column has to be restated at the size it is
         actually set in. */
      .ys-sheet .ys-revisions .ys-rev-lab {
        width: 200px !important;
        font-size: 27px !important;
      }
      /* The make-up block, which prints at the size of the notes around it
         rather than the 10px it wears on screen.
         
         Everything under this heading is restated for paper one class at a
         time — the table, the head, the captions, the revisions — because
         print scales the type and not the widths. A block added without a
         rule here does not come out slightly small; it comes out at half the
         size of its own heading, next to figures three times its height.
         The two fixed columns are restated for the same reason ys-rev-lab is:
         they are sized for the 10px they are set in on screen. */
      .ys-sheet .ys-makeup td { font-size: 27px !important; }
      .ys-sheet .ys-makeup .ys-mk-head { font-size: 25px !important; }
      .ys-sheet .ys-makeup .ys-mk-when { font-size: 25px !important; }
      /* No fixed widths here any more. They were sized for three columns of
         divs; the block is a table now, and a table sizes its own columns
         around labels that must not wrap. Forcing a width back on would
         reintroduce the very wrap the table was made to stop. */

      .ys-sheet .ys-signatures div { font-size: 21px !important; }
      /* The name is what identifies the sheet in a stack of printed ones, so
         it outgrows the line of type beside it rather than matching it. */
      .ys-sheet .ys-signatures .ys-sig-name { font-size: 28px !important; }

      /* The annual line is the one somebody looks for first. Black fill and
         white type carry that through a monochrome print, where the blue it
         used to wear came out the same mid-grey as every other heading. The
         allowance and deduction columns lose their green and red here too;
         the + and − in front of each figure is what says which is which
         once the colour has gone anyway. */
      .ys-sheet .ys-annual td {
        background: #000 !important;
        color: #fff !important;
        font-weight: 800 !important;
        border-color: #000 !important;
      }

      @media print {
      /* The sheet is wider than it is tall; asking for it sideways saves the
         user reaching for the Layout menu every time. */
      @page { size: A4 landscape; margin: 10mm; }

      .ys-print-off { display: none !important; }

      /* A stack being printed comes out from behind the window it was
         measured in, and each statement takes its own sheet of paper. */
      .ys-stack { position: static !important; left: auto !important; top: auto !important; }
      .ys-stack .ys-page { page-break-after: always; break-after: page; }
      .ys-stack .ys-page:last-child { page-break-after: auto; break-after: auto; }

      .ys-print-path {
        display: block !important;
        position: static !important;
        overflow: visible !important;
        width: auto !important; max-width: none !important;
        height: auto !important; max-height: none !important;
        margin: 0 !important; padding: 0 !important;
        background: #fff !important;
      }
      .ys-sheet {
        width: auto !important; max-width: none !important;
        padding: 0 !important; margin: 0 !important;
      }

      /* If it does run to a second page, break it somewhere a reader can
         follow: never through a row, never through the signatures, and with
         the column headings repeated above the months that carried over. */
      .ys-sheet thead { display: table-header-group; }
      .ys-sheet tr { break-inside: avoid; page-break-inside: avoid; }
      .ys-sheet .ys-keep { break-inside: avoid; page-break-inside: avoid; }

      /* Screen spacing is generous because there is no page to run out of.
         On paper it is the difference between one sheet and two. */
      .ys-sheet .ys-notes { margin-bottom: 8px !important; }
      .ys-sheet .ys-signatures { margin-top: 18px !important; }
      .ys-sheet .ys-sig-line { height: 34px !important; }

      /* Chrome drops background fills by default when printing. Without this
         the annual line prints as white-on-white — invisible. */
      .ys-sheet .ys-annual td { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      }
`;

/**
 * Put the stylesheet in the document, once, however many sheets are open.
 *
 * Returns the release: the last caller to let go removes it. Two modals can
 * be open at the same time -- an employee's own statement over the top of the
 * directory's stack -- and whichever closed first used to take the rules away
 * from the one still on screen.
 */
let held = 0;
export function holdSheetCss(): () => void {
  if (held === 0) {
    const style = document.createElement("style");
    style.id = "ys-sheet-css";
    style.textContent = SHEET_PRINT_CSS;
    document.head.appendChild(style);
  }
  held++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    held--;
    if (held === 0) document.getElementById("ys-sheet-css")?.remove();
  };
}

/**
 * Print one element and nothing else.
 *
 * This used to hide the page with `visibility: hidden` and pull the sheet out
 * with `position: fixed`. Both were wrong for paper. A fixed box is fixed to
 * the PAGE, so the browser repeated the whole statement on every sheet that
 * came out -- and `visibility: hidden` only makes things invisible, it does
 * not reclaim the space they occupy, so the sheet had a page of the app's
 * chrome laid out underneath it.
 *
 * Instead: walk from the element up to <body> and `display: none` everything
 * hanging off that path, then flatten the path itself into plain blocks. What
 * is left is ordinary flowing content, which is the one thing that paginates
 * correctly.
 */
export function isolateForPrint(el: HTMLElement) {
  for (let node: HTMLElement | null = el; node && node !== document.body; node = node.parentElement) {
    for (const sib of Array.from(node.parentElement?.children ?? [])) {
      if (sib !== node) sib.classList.add("ys-print-off");
    }
    if (node !== el) node.classList.add("ys-print-path");
  }
}

/** Undo it. */
export function releaseFromPrint() {
  for (const el of Array.from(document.querySelectorAll(".ys-print-off, .ys-print-path"))) {
    el.classList.remove("ys-print-off", "ys-print-path");
  }
}

/**
 * Size one sheet so it lands on a single page, and say what scale that took.
 *
 * Three things made an earlier version of this unreliable, and all three
 * showed up the moment a real record had more columns than a test one.
 *
 * It compared the sheet's width against the page. That number meant nothing:
 * the table is width:100%, so in print it fills the page whatever it holds,
 * while on screen it reports the width of the window it is sitting in. Every
 * sheet was being penalised for being in a wide window.
 *
 * It measured height at the screen's width and then applied a zoom. But
 * `zoom` changes the layout width too -- at 0.6 the sheet is laid out at 1/0.6
 * of the page and then scaled down -- so the height that was measured belonged
 * to a layout that was never going to be used.
 *
 * And when the answer came out below the floor it applied no zoom at all,
 * which is the opposite of what a floor is for: the sheet that was too big to
 * fit printed at full size and ran off the page.
 *
 * So: lay the sheet out at the width a scale will actually give it, and search
 * for the largest scale whose height lands on the page. The search itself is
 * lib/payroll/fit-to-page, where it can be tested.
 *
 * Nothing is left applied -- the caller decides whether the answer goes on the
 * element, through React or by hand.
 */
export function fitSheet(el: HTMLElement, pageW: number, pageH: number, safetyPx: number): number {
  if (!el.children.length) return 1;
  const prev = {
    zoom: el.style.zoom, width: el.style.width,
    maxWidth: el.style.maxWidth, padding: el.style.padding,
  };
  const heightAt = (scale: number) => {
    el.style.zoom = String(scale);
    // What the page will give it: width:auto at print means the page box, and
    // a zoomed box lays out at its visual width divided by the scale.
    // max-width has to go with it -- the sheet carries one for the screen, and
    // left in place it caps the measuring layout.
    el.style.maxWidth = "none";
    el.style.width = `${pageW / scale}px`;
    el.style.padding = "0";
    // getBoundingClientRect accounts for zoom, so this is the height the paper
    // will see. The element's own box, not the span of its children -- a span
    // starts at the first child's top and so drops any margin above it, and
    // the sheet's first block carries one.
    return el.getBoundingClientRect().height;
  };
  const chosen = chooseScale(heightAt, pageH, { min: 0.3, max: 1.5, safetyPx });
  // Measuring left the element at the last scale it tried.
  el.style.zoom = prev.zoom;
  el.style.width = prev.width;
  el.style.maxWidth = prev.maxWidth;
  el.style.padding = prev.padding;
  return chosen;
}
