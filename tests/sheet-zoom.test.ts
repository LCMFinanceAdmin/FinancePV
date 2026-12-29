import test from "node:test";
import assert from "node:assert/strict";
import {
  zoomIn, zoomOut, settle, zoomLabel, canZoomIn, canZoomOut,
  FIT, SCREEN_ZOOM, MIN_ZOOM, MAX_ZOOM, ZOOM_STOPS, isZoomKey, zoomForKey,
} from "@/lib/payroll/sheet-zoom";

test("zooming walks the stops and lands on 100%", () => {
  assert.equal(zoomIn(0.8), 1);
  assert.equal(zoomOut(1.25), 1);
});

test("the size a statement opens at is one of the stops", () => {
  // Otherwise the first press of either magnifier jumps somewhere the user
  // did not ask for, and the one that reads 80% cannot be got back to.
  assert.ok(ZOOM_STOPS.includes(SCREEN_ZOOM as (typeof ZOOM_STOPS)[number]));
  assert.equal(zoomLabel(SCREEN_ZOOM), "80%");
  // It is narrower than the paper, which is the whole point of it.
  assert.ok(SCREEN_ZOOM < FIT);
});

test("a stop lands exactly on the printed size", () => {
  // Four fifths of five quarters is one: somebody checking the preview
  // against a ruler has a stop that is life size, and it is not a rounding.
  assert.equal(SCREEN_ZOOM * 1.25, FIT);
  assert.equal(zoomIn(SCREEN_ZOOM), FIT);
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

// ── The keyboard ─────────────────────────────────────────────────────────
//
// Two windows answer these keys and they have to answer them the same way.

test("the zoom keys are the ones a browser's own zoom uses", () => {
  // Both halves of each pair: + and = share a key on most keyboards, and so
  // do - and _, so a user holding shift still means the same thing.
  for (const k of ["+", "=", "-", "_", "0"]) assert.ok(isZoomKey(k), k);
  for (const k of ["a", "Escape", "ArrowLeft", "f", "1"]) assert.equal(isZoomKey(k), false, k);
});

test("the keys move the zoom the way the buttons do", () => {
  assert.equal(zoomForKey("+", SCREEN_ZOOM), FIT);
  assert.equal(zoomForKey("=", SCREEN_ZOOM), FIT);
  assert.equal(zoomForKey("-", FIT), SCREEN_ZOOM);
  assert.equal(zoomForKey("_", FIT), SCREEN_ZOOM);
  // 0 is the way back, and it goes where a statement opens — not to the
  // printed size, which is a size nobody asked to be returned to.
  assert.equal(zoomForKey("0", 3), SCREEN_ZOOM);
});

test("a key that is not a zoom key leaves the zoom where it was", () => {
  // The handlers call this inside a state updater, so returning the zoom
  // unchanged rather than null is what keeps an unrelated key from blanking
  // it. Worth pinning: a null here would be a crash two files away.
  assert.equal(zoomForKey("ArrowRight", 1.5), 1.5);
  assert.equal(zoomForKey("Escape", SCREEN_ZOOM), SCREEN_ZOOM);
});
