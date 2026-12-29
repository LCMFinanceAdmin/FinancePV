// Zooming a statement that is already fitted to a page.
//
// The preview draws each sheet at whatever scale lands it on one A4
// landscape page. That is the right default — it answers "will this print
// properly" — and it is too small to read a figure off. Zoom multiplies that
// fitted scale rather than replacing it, so 100% always means "the page as
// it will print" and everything else is relative to it.

/** Stops rather than a free multiplier: a zoom control wants to land on 100%. */
export const ZOOM_STOPS = [0.5, 0.65, 0.8, 1, 1.25, 1.5, 2, 2.5, 3] as const;

/** The fitted page, unzoomed: the statement at the size it prints. */
export const FIT: number = 1;

/**
 * What a statement is drawn at on screen, against the size it prints.
 *
 * A4 landscape is 1123 CSS pixels across, and a laptop window with the app's
 * own chrome down one side of it is not. The statement that overflowed was
 * then read through a horizontal scrollbar, a column at a time — and these
 * figures only mean anything across a row: the gross, the five things that
 * come off it, the net. Four fifths puts the whole row on the screen at once.
 *
 * A viewing size and nothing else. The sheet is still laid out at the page
 * width its fit implies, so what comes out of the printer is unchanged; and
 * since four fifths of five quarters is one, the 125% stop is exactly the
 * printed size for anyone who wants to check against it.
 */
export const SCREEN_ZOOM = 0.8;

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

// ── The keyboard ─────────────────────────────────────────────────────────

/**
 * The keys that zoom, and what each does.
 *
 * Here rather than in each window's key handler so that +, - and 0 do the
 * same thing in both of them. Asking first and applying second, rather than
 * one function doing both, because whether to swallow the keypress is known
 * from the key alone while what to do with it needs the zoom it finds -- and
 * the zoom it finds is only safe to read inside a state updater, which is no
 * place to be calling preventDefault.
 */
export function isZoomKey(key: string): boolean {
  return key === "+" || key === "=" || key === "-" || key === "_" || key === "0";
}

/** The same keys, applied to the zoom they found. An unrelated key is left alone. */
export function zoomForKey(key: string, zoom: number): number {
  if (key === "+" || key === "=") return zoomIn(zoom);
  if (key === "-" || key === "_") return zoomOut(zoom);
  if (key === "0") return SCREEN_ZOOM;
  return zoom;
}

/**
 * Whether a key event landed somewhere the user is typing.
 *
 * Every shortcut on these two windows needs the same answer first: a name
 * being typed into the jump-to box is a name, not a shortcut, and 0 in a
 * year field is a year.
 */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as (EventTarget & { tagName?: string; isContentEditable?: boolean }) | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "SELECT" || !!el.isContentEditable);
}
