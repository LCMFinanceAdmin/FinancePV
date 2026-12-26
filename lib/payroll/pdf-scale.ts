/**
 * Shrinking a PDF statement until it lands on one page.
 *
 * The printed sheet does this in the browser: it is laid out at the width the
 * page will give it, measured, and zoomed to whatever scale makes it fit --
 * lib/payroll/sheet-print, fitSheet. A PDF has no layout to measure before it
 * is drawn, so the same answer is reached the other way round: draw it, count
 * the pages, and draw it again smaller until one page is all there is.
 *
 * It matters because the statement is not a fixed size. Somebody with four
 * postings, a corrected year and a loan has half a page more on theirs than
 * somebody who has been in the same church since 2019 -- and until this, the
 * long one simply ran onto a second sheet that said "Page 2 of 2" and carried
 * the signature block alone.
 *
 * Counting is pdf-lib, which is already here, rather than pdfjs: the page
 * count is all that is wanted and pdf-lib gives it without a worker.
 */
import type { ReactElement } from "react";
import type { DocumentProps } from "@react-pdf/renderer";

/**
 * Style properties worth scaling. Everything else -- colours, borders, flex
 * directions, percentage widths -- is left exactly as it was.
 *
 * Percentages are left because they are already relative, and the table's
 * fixed column widths are left because the table should still fill the page
 * at any scale: it is the type and the spacing between rows that give the
 * height back, not the width of the columns.
 */
const SCALABLE = new Set([
  "fontSize", "lineHeight", "letterSpacing", "gap", "rowGap", "columnGap", "borderRadius",
  "width", "height", "minWidth", "maxWidth", "minHeight", "maxHeight", "flexBasis",
  "top", "right", "bottom", "left",
  "padding", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
  "paddingHorizontal", "paddingVertical",
  "margin", "marginTop", "marginRight", "marginBottom", "marginLeft",
  "marginHorizontal", "marginVertical",
]);

/** "3 6" and "2.5 2" — @react-pdf's shorthand for padding and margin. */
const SPACE_LIST = /^-?\d*\.?\d+(\s+-?\d*\.?\d+)*$/;

const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * The same stylesheet, drawn smaller.
 *
 * `skip` names rules to leave alone. The page rule is always one of them in
 * practice: its padding is the paper's margin, and shrinking that while the
 * table's columns stay at their fixed widths would push the table off the
 * edge rather than fit more onto the page.
 */
export function scaleStyles<T extends Record<string, Record<string, unknown>>>(
  base: T, k: number, skip: readonly string[] = [],
): T {
  if (k === 1) return base;
  const leave = new Set(skip);
  const out: Record<string, Record<string, unknown>> = {};
  for (const [name, rules] of Object.entries(base)) {
    if (leave.has(name)) { out[name] = rules; continue; }
    const next: Record<string, unknown> = {};
    for (const [prop, value] of Object.entries(rules)) {
      if (!SCALABLE.has(prop)) { next[prop] = value; continue; }
      if (typeof value === "number") { next[prop] = round(value * k); continue; }
      if (typeof value === "string" && SPACE_LIST.test(value.trim())) {
        next[prop] = value.trim().split(/\s+/).map(part => round(Number(part) * k)).join(" ");
        continue;
      }
      next[prop] = value;
    }
    out[name] = next;
  }
  return out as T;
}

export interface OnePageResult {
  blob: Blob;
  /** The scale it took. 1 means it fitted as drawn. */
  scale: number;
  /** Pages it came to. Above 1 means even the floor was not enough. */
  pages: number;
}

/**
 * Draw the document at the largest scale that still comes to one page.
 *
 * Four renders at worst and one in the common case: a statement that fits as
 * drawn is returned straight away, and only one that does not is searched
 * for. The floor is tried before the search, because if the smallest allowed
 * does not fit either then nothing between will, and there is no sense
 * drawing it three more times to find that out.
 *
 * A statement that will not fit even at the floor comes back at the floor
 * rather than at full size: a second page is then a real second page of
 * content, not a signature block adrift.
 */
export async function renderOnOnePage(
  make: (scale: number) => ReactElement<DocumentProps>,
  opts: { min?: number; steps?: number } = {},
): Promise<OnePageResult> {
  const min = opts.min ?? 0.55;
  const steps = opts.steps ?? 3;
  const { pdf } = await import("@react-pdf/renderer");
  const { PDFDocument } = await import("pdf-lib");

  const draw = async (scale: number): Promise<OnePageResult> => {
    const blob = await pdf(make(scale)).toBlob();
    const pages = (await PDFDocument.load(await blob.arrayBuffer())).getPageCount();
    return { blob, scale, pages };
  };

  const full = await draw(1);
  if (full.pages <= 1) return full;

  const floor = await draw(min);
  if (floor.pages > 1) return floor;

  let best = floor;
  let lo = min, hi = 1;
  for (let i = 0; i < steps; i++) {
    const mid = round((lo + hi) / 2);
    const got = await draw(mid);
    if (got.pages <= 1) { best = got; lo = mid; } else { hi = mid; }
  }
  return best;
}
