/**
 * Where the map is, as text: `z/lng/lat`, in the order of a tile's `z/x/y`.
 *
 * One format for the readout, the copy button beside it and the search field (`search.ts`), so what
 * is on screen is what is copied, and what is copied can be pasted back.
 */

/**
 * Zoom, longitude, latitude, in characters - as wide as `-2.0`, `-179.00000` and `-80.00000`. In a
 * monospaced face every location is then equally wide, so nothing beside it moves as the digits change.
 */
export const LOCATION_WIDTHS = [4, 10, 9];

/// A map zoomed out shows the world more than once, and a point on the next copy is at 190°.
export const wrapped = (lng: number) => (Math.abs(lng) <= 180 ? lng : ((((lng + 180) % 360) + 360) % 360) - 180);

/** The three numbers, which the readout gives `LOCATION_WIDTHS`. Five decimals is a metre at the equator - finer than any tile, coarser than noise. */
export function locationParts(zoom: number, { lng, lat }: { lng: number; lat: number }): string[] {
	return [zoom.toFixed(1), wrapped(lng).toFixed(5), lat.toFixed(5)];
}

/** For the clipboard: `12.4/13.40000/52.52000`. */
export const locationText = (zoom: number, at: { lng: number; lat: number }) => locationParts(zoom, at).join('/');

/** As far north and south as the map's projection goes. */
const MAX_LAT = 85.051129;

const limit = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** A longitude or latitude typed into the readout, kept on the map. */
export const limitLng = (lng: number) => limit(lng, -180, 180);
export const limitLat = (lat: number) => limit(lat, -MAX_LAT, MAX_LAT);

/** What someone typed as a number, with a decimal comma or a real minus sign too; `null` if it is none. */
export function readNumber(text: string): number | null {
	const plain = text.trim().replace(',', '.').replace('\u2212', '-');
	return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(plain) ? Number(plain) : null;
}

/**
 * How many degrees an arrow key moves the map: a power of ten, some two to twenty pixels at this zoom -
 * so a step is one to see, near the ground and far from it. Never finer than the readout shows.
 */
export const degreeStep = (zoom: number) =>
	Math.max(1e-5, 10 ** Math.floor(Math.log10((20 * 360) / (512 * 2 ** zoom))));
