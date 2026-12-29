"use client";

/**
 * The zoom on a salary statement: out, the current size, in.
 *
 * Both places that show a statement carry one -- the directory's stack and an
 * employee's own sheet -- and they have to agree about what the middle button
 * says, because what it says is a claim about paper. 100% is the page as it
 * prints. A statement opens at 80%, which is what fits a row of figures
 * across a laptop screen, and 125% is life size for anyone checking a column
 * against a ruler.
 *
 * The button between the magnifiers is the way back: a zoom arrived at by
 * pressing + four times needs one press to undo, not four.
 */
import { ZoomIn, ZoomOut } from "lucide-react";
import {
  SCREEN_ZOOM, zoomIn, zoomOut, zoomLabel, canZoomIn, canZoomOut,
} from "@/lib/payroll/sheet-zoom";

// The keys these buttons share with the two windows that carry them live in
// lib/payroll/sheet-zoom, with the rest of the zoom rules: this file holds
// JSX, and the test loader cannot read a file that does.

export function SheetZoomControl({ zoom, onChange }: {
  zoom: number;
  onChange: (zoom: number) => void;
}) {
  return (
    <div className="flex items-center rounded-lg border border-stone-200 bg-white">
      <button onClick={() => onChange(zoomOut(zoom))} disabled={!canZoomOut(zoom)}
        className="px-2 py-1.5 text-stone-500 hover:text-[#4a6da7] disabled:opacity-30"
        title="Zoom out (−)"><ZoomOut size={15} /></button>
      <button onClick={() => onChange(SCREEN_ZOOM)}
        className="min-w-[3.2rem] px-1 py-1.5 text-[12px] font-semibold text-stone-600 hover:text-[#4a6da7]"
        title="Back to the size it opens at (0). 125% is the printed size.">{zoomLabel(zoom)}</button>
      <button onClick={() => onChange(zoomIn(zoom))} disabled={!canZoomIn(zoom)}
        className="px-2 py-1.5 text-stone-500 hover:text-[#4a6da7] disabled:opacity-30"
        title="Zoom in (+)"><ZoomIn size={15} /></button>
    </div>
  );
}
