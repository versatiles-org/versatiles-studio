/**
 * Where the map is, as text: `z/lng/lat`, in the order of a tile's `z/x/y`.
 *
 * One format for the readout, the copy button beside it and the search field (`search.ts`), so what
 * is on screen is what is copied, and what is copied can be pasted back.
 */

/** Zoom, longitude, latitude - as wide as `-2.0`, `-179.00000` and `-80.00000`. */
const WIDTHS = [4, 10, 9];

/// A map zoomed out shows the world more than once, and a point on the next copy is at 190°.
const wrapped = (lng: number) => (Math.abs(lng) <= 180 ? lng : ((((lng + 180) % 360) + 360) % 360) - 180);

/** The three numbers. Five decimals is a metre at the equator - finer than any tile, coarser than noise. */
function parts(zoom: number, { lng, lat }: { lng: number; lat: number }): string[] {
	return [zoom.toFixed(1), wrapped(lng).toFixed(5), lat.toFixed(5)];
}

/** For the clipboard: `12.4/13.40000/52.52000`. */
export const locationText = (zoom: number, at: { lng: number; lat: number }) => parts(zoom, at).join('/');

/**
 * For the readout: the same, each number padded on the left to the widest it can be. In a monospaced
 * face every location is then equally wide, so nothing beside it moves as the digits change.
 */
export const locationColumns = (zoom: number, at: { lng: number; lat: number }) =>
	parts(zoom, at).map((part, index) => part.padStart(WIDTHS[index]));
