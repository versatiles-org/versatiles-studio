/**
 * The z/x/y tile grid as a GeoJSON source (A5, S1.7).
 *
 * Built in the main thread from the viewport rather than fetched: at any zoom the visible grid is a
 * few hundred rectangles, which is cheaper to generate than to request.
 */

import type { LngLatBounds } from 'maplibre-gl';

export interface GridFeature {
	type: 'Feature';
	geometry: { type: 'Polygon'; coordinates: [number, number][][] };
	properties: { label: string };
}

/**
 * Web Mercator tile x/y for a lon/lat at zoom `z`.
 *
 * Past ±180° is the world again, where the map repeats it: MapLibre reports a click there as 190°, and
 * the tile under it is the one at -170°.
 */
export function tileForLngLat(lng: number, lat: number, z: number): { x: number; y: number } {
	const n = 2 ** z;
	const x = Math.floor(((lng + 180) / 360) * n);
	const rad = (lat * Math.PI) / 180;
	const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
	const beyond = lng < -180 || lng > 180;
	return { x: beyond ? wrap(x, n) : clamp(x, 0, n - 1), y: clamp(y, 0, n - 1) };
}

/** West/north corner of a tile, in degrees. */
export function tileToLngLat(x: number, y: number, z: number): [number, number] {
	const n = 2 ** z;
	const lng = (x / n) * 360 - 180;
	const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
	return [lng, lat];
}

/**
 * Where the middle of one pixel of a tile is, in degrees, and written to the precision a pixel has
 * there - "47.42100°N 10.98530°E" - for the tile dialog's readout.
 *
 * **As many decimals as tell neighbouring pixels apart, and no more.** A pixel at zoom 14 of a
 * 512 px tile is about 0.00004° wide, so five decimals; at zoom 2 it is 0.7°, so one. More digits
 * than that would be precision the pixel does not have.
 */
export function pixelPosition(z: number, x: number, y: number, px: number, py: number, size: number): string {
	const [lng, lat] = tileToLngLat(x + (px + 0.5) / size, y + (py + 0.5) / size, z);
	const degrees = 360 / (2 ** z * size);
	const decimals = Math.min(8, Math.max(0, Math.ceil(-Math.log10(degrees))));
	const write = (value: number, positive: string, negative: string) =>
		`${Math.abs(value).toFixed(decimals)}°${value < 0 ? negative : positive}`;
	return `${write(lat, 'N', 'S')} ${write(lng, 'E', 'W')}`;
}

/**
 * The zoom level MapLibre asks a source for, at a given map zoom (A5).
 *
 * **MapLibre's own rule, not a guess.** `Transform.coveringZoomLevel` is
 * `(roundZoom ? round : floor)(zoom + log2(512 / tileSize))`, and there is no `devicePixelRatio`
 * anywhere in it - a retina screen is where this gets *noticed*, not where it comes from. Two things
 * move the answer:
 *
 * - **Tile size.** 512 is MapLibre's own unit, so a 256px source is asked for one level deeper. A
 *   pipeline ending in `raster_tile_resize tile_size=256` produces exactly that.
 * - **Rounding.** `RasterTileSource` sets `roundZoom = true` and `RasterDEMTileSource` inherits it;
 *   vector sources leave it false. So imagery changes level at the half, and vector at the whole.
 *
 * The grid drew `floor(zoom)` regardless, which is right for one of the four combinations. A grid
 * one level out is worse than no grid: it labels tiles that were never requested.
 *
 * `null` for a map with nothing of ours on it - there is no source to follow, so the map's own zoom
 * is the only answer available.
 */
export function requestedZoom(mapZoom: number, source: { type: string; tileSize?: number } | null | undefined): number {
	if (!source) return Math.max(0, Math.floor(mapZoom));
	const rounds = source.type === 'raster' || source.type === 'raster-dem';
	const shift = Math.log2(512 / (source.tileSize ?? 512));
	return Math.max(0, (rounds ? Math.round : Math.floor)(mapZoom + shift));
}

/** What `coveringLevels` needs to know about a source. */
export interface CoveringSource {
	type: string;
	tileSize?: number;
	minzoom?: number;
	maxzoom?: number;
}

/**
 * The zoom levels MapLibre draws these sources' tiles at, for a map zoom.
 *
 * [`requestedZoom`] per source, held to its range: past `maxzoom` the deepest tiles are drawn
 * overzoomed, and below `minzoom` nothing is asked for at all. MapLibre's own default `maxzoom` is
 * 22. A tile at any other level is one the map will not draw here - a request left over from the
 * zoom before, still on its way out.
 */
export function coveringLevels(mapZoom: number, sources: Iterable<CoveringSource>): number[] {
	const levels = new Set<number>();
	for (const source of sources) {
		const level = requestedZoom(mapZoom, source);
		if (level < (source.minzoom ?? 0)) continue;
		levels.add(Math.min(level, source.maxzoom ?? 22));
	}
	return [...levels].sort((a, b) => a - b);
}

/**
 * The middle of one tile, in degrees.
 *
 * Where a marker for that tile goes ([S2.16](../../../docs/history.md)). `tileToLngLat` takes the
 * fraction happily, so the centre is the corner half a tile along - which keeps the marker and the
 * grid reading the same projection rather than two spellings of it.
 */
export function tileCenter(x: number, y: number, z: number): [number, number] {
	return tileToLngLat(x + 0.5, y + 0.5, z);
}

/**
 * The four corners of one tile, as a GeoJSON ring.
 *
 * The grid's own. The pending tiles used to be shaded with these too, which is why this was written
 * to be shared; they are marked at their centre now (S2.16), and `tileCenter` is the half of that
 * agreement which survived.
 */
export function tileRing(x: number, y: number, z: number): [number, number][][] {
	const [w, n] = tileToLngLat(x, y, z);
	const [e, s] = tileToLngLat(x + 1, y + 1, z);
	return [
		[
			[w, n],
			[e, n],
			[e, s],
			[w, s],
			[w, n]
		]
	];
}

/**
 * Grid rectangles covering `bounds` at integer zoom `z`.
 *
 * Capped at 2048 tiles: past that the labels are unreadable anyway, and generating them stalls the
 * frame that draws them.
 */
export function gridFeatures(bounds: LngLatBounds, z: number): GridFeature[] {
	const nw = tileForLngLat(bounds.getWest(), bounds.getNorth(), z);
	const se = tileForLngLat(bounds.getEast(), bounds.getSouth(), z);
	// Columns are counted across the edge of the world, and each is drawn where its tile is: MapLibre
	// repeats what it draws in every copy, so none is needed twice.
	const n = 2 ** z;
	const first = Math.floor(((bounds.getWest() + 180) / 360) * n);
	const last = Math.max(first, Math.ceil(((bounds.getEast() + 180) / 360) * n) - 1);
	const columns = Math.min(n, last - first + 1);

	const features: GridFeature[] = [];
	const limit = 2048;

	for (let column = 0; column < columns && features.length < limit; column++) {
		const x = wrap(first + column, n);
		for (let y = nw.y; y <= se.y && features.length < limit; y++) {
			features.push({
				type: 'Feature',
				geometry: { type: 'Polygon', coordinates: tileRing(x, y, z) },
				properties: { label: `${z}/${x}/${y}` }
			});
		}
	}
	return features;
}

/** `x` as a column of a world `n` wide, however often it went round. */
function wrap(x: number, n: number): number {
	return ((x % n) + n) % n;
}

function clamp(v: number, lo: number, hi: number): number {
	return Math.min(hi, Math.max(lo, v));
}
