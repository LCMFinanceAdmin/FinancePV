import test from "node:test";
import assert from "node:assert/strict";
import {
  zoomIn, zoomOut, settle, zoomLabel, canZoomIn, canZoomOut,
  FIT, MIN_ZOOM, MAX_ZOOM,
} from "@/lib/payroll/sheet-zoom";

test("zooming walks the stops and lands on 100%", () => {
  assert.equal(zoomIn(0.75), 1);
  assert.equal(zoomOut(1.25), 1);
});

test("zoom stops at both ends rather than running away", () => {
  assert.equal(zoomIn(MAX_ZOOM), MAX_ZOOM);
  assert.equal(zoomOut(MIN_ZOOM), MIN_ZOOM);
  assert.equal(canZoomIn(MAX_ZOOM), false);
  assert.equal(canZoomOut(MIN_ZOOM), false);
  assert.equal(canZoomIn(FIT), true);
});

test("a zoom between two stops moves to the next one, not past it", () => {
  // A value can arrive from a pinch or a saved session.
  assert.equal(zoomIn(1.1), 1.25);
  assert.equal(zoomOut(1.1), 1);
});

test("a nonsense zoom settles on the fitted page", () => {
  assert.equal(settle(Number.NaN), FIT);
  // Infinity is not a zoom anybody meant; it is not clamped to the top,
  // it falls back to the fitted page like any other nonsense.
  assert.equal(settle(Infinity), FIT);
  // A real number out of range IS clamped — somebody meant small.
  assert.equal(settle(-5), MIN_ZOOM);
  assert.equal(settle(99), MAX_ZOOM);
  assert.equal(settle(1.25), 1.25);
});

test("the label reads as a percentage", () => {
  assert.equal(zoomLabel(1), "100%");
  assert.equal(zoomLabel(0.75), "75%");
  assert.equal(zoomLabel(2.5), "250%");
});
