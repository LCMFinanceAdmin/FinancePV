// Zooming a statement that is already fitted to a page.
//
// The preview draws each sheet at whatever scale lands it on one A4
// landscape page. That is the right default — it answers "will this print
// properly" — and it is too small to read a figure off. Zoom multiplies that
// fitted scale rather than replacing it, so 100% always means "the page as
// it will print" and everything else is relative to it.

/** Stops rather than a free multiplier: a zoom control wants to land on 100%. */
export const ZOOM_STOPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3] as const;

/** The fitted page, unzoomed. */
export const FIT: number = 1;

export const MIN_ZOOM = ZOOM_STOPS[0];
export const MAX_ZOOM = ZOOM_STOPS[ZOOM_STOPS.length - 1];

const clamp = (z: number) => Math.min(Math.max(z, MIN_ZOOM), MAX_ZOOM);

/** The next stop above the current zoom, or the top if there is none. */
export function zoomIn(z: number): number {
  return ZOOM_STOPS.find(s => s > z + 1e-9) ?? MAX_ZOOM;
}

/** The next stop below, or the bottom. */
export function zoomOut(z: number): number {
  for (let i = ZOOM_STOPS.length - 1; i >= 0; i--) {
    if (ZOOM_STOPS[i] < z - 1e-9) return ZOOM_STOPS[i];
  }
  return MIN_ZOOM;
}

/** A zoom arrived at from anywhere — a saved value, a wheel — made safe. */
export function settle(z: number): number {
  return Number.isFinite(z) ? clamp(z) : FIT;
}

export const canZoomIn = (z: number) => z < MAX_ZOOM - 1e-9;
export const canZoomOut = (z: number) => z > MIN_ZOOM + 1e-9;

/** What to print on the button between the two magnifiers. */
export function zoomLabel(z: number): string {
  return `${Math.round(z * 100)}%`;
}
