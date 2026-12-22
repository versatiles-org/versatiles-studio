import { describe, expect, it } from 'vitest';
import type { LngLatBounds } from 'maplibre-gl';
import {
	coveringLevels,
	gridFeatures,
	pixelPosition,
	requestedZoom,
	tileCenter,
	tileForLngLat,
	tileRing,
	tileToLngLat
} from './tile-grid';

// Web Mercator arithmetic is easy to get subtly wrong, so these check against values that can be
// verified by hand rather than against whatever the implementation happens to produce.
describe('tileForLngLat', () => {
	it('puts the whole world in tile 0/0 at z0', () => {
		expect(tileForLngLat(0, 0, 0)).toEqual({ x: 0, y: 0 });
		expect(tileForLngLat(-179, 80, 0)).toEqual({ x: 0, y: 0 });
	});

	it('splits the world into quadrants at z1', () => {
		expect(tileForLngLat(-90, 45, 1)).toEqual({ x: 0, y: 0 }); // NW
		expect(tileForLngLat(90, 45, 1)).toEqual({ x: 1, y: 0 }); // NE
		expect(tileForLngLat(-90, -45, 1)).toEqual({ x: 0, y: 1 }); // SW
		expect(tileForLngLat(90, -45, 1)).toEqual({ x: 1, y: 1 }); // SE
	});

	it('finds the known tile for Berlin at z14', () => {
		// 52.52 N, 13.405 E - the canonical OSM slippy-map tile.
		expect(tileForLngLat(13.405, 52.52, 14)).toEqual({ x: 8802, y: 5373 });
	});

	it('clamps rather than escaping the pyramid at the edges', () => {
		const { x, y } = tileForLngLat(180, -85.05, 4);
		expect(x).toBeLessThanOrEqual(15);
		expect(y).toBeLessThanOrEqual(15);
	});
});

describe('tileToLngLat', () => {
	it('returns the north-west corner', () => {
		expect(tileToLngLat(0, 0, 0)).toEqual([-180, expect.closeTo(85.051, 2)]);
	});

	it('round-trips with tileForLngLat', () => {
		for (const z of [1, 8, 14]) {
			const tile = tileForLngLat(13.405, 52.52, z);
			const [w, n] = tileToLngLat(tile.x, tile.y, z);
			const [e, s] = tileToLngLat(tile.x + 1, tile.y + 1, z);
			// The corner the tile came from must lie inside the box it maps back to.
			expect(w).toBeLessThanOrEqual(13.405);
			expect(e).toBeGreaterThan(13.405);
			expect(s).toBeLessThanOrEqual(52.52);
			expect(n).toBeGreaterThan(52.52);
		}
	});
});

describe('tileCenter', () => {
	// The whole world is one tile at z0, and its middle is the origin.
	it('is the middle of the tile', () => {
		expect(tileCenter(0, 0, 0)).toEqual([0, 0]);
	});

	// Half a tile east and south of its own corner, whatever the zoom - the check that catches a
	// centre computed by averaging degrees, which Mercator does not allow for latitude.
	it('sits inside its own ring', () => {
		const [lng, lat] = tileCenter(3, 5, 4);
		const ring = tileRing(3, 5, 4)[0];
		const lngs = ring.map(([x]) => x);
		const lats = ring.map(([, y]) => y);
		expect(lng).toBeGreaterThan(Math.min(...lngs));
		expect(lng).toBeLessThan(Math.max(...lngs));
		expect(lat).toBeGreaterThan(Math.min(...lats));
		expect(lat).toBeLessThan(Math.max(...lats));
	});
});

/**
 * The four combinations, at a zoom whose fraction matters: 14.6 is past the half, which is where
 * rounding and flooring part company. Only the first row is what the grid used to draw for all of
 * them.
 */
describe('requestedZoom', () => {
	it('follows the map for a 512px vector source', () => {
		expect(requestedZoom(14.6, { type: 'vector', tileSize: 512 })).toBe(14);
		expect(requestedZoom(14.2, { type: 'vector' })).toBe(14);
	});

	// 512 is MapLibre's unit, so half-size tiles are asked for one level deeper.
	it('goes a level deeper for a 256px source', () => {
		expect(requestedZoom(14.6, { type: 'vector', tileSize: 256 })).toBe(15);
		expect(requestedZoom(14.2, { type: 'vector', tileSize: 256 })).toBe(15);
	});

	// `RasterTileSource` sets roundZoom, so imagery changes level at the half rather than the whole.
	it('rounds for imagery rather than flooring', () => {
		expect(requestedZoom(14.6, { type: 'raster' })).toBe(15);
		expect(requestedZoom(14.2, { type: 'raster' })).toBe(14);
		expect(requestedZoom(14.6, { type: 'raster-dem' })).toBe(15);
	});

	it('compounds the two', () => {
		expect(requestedZoom(14.6, { type: 'raster', tileSize: 256 })).toBe(16);
	});

	it('never goes below the top of the pyramid', () => {
		expect(requestedZoom(0, { type: 'vector' })).toBe(0);
		expect(requestedZoom(-2, { type: 'raster', tileSize: 512 })).toBe(0);
	});

	// Nothing of ours on the map: the map's own zoom is the only answer there is.
	it('falls back to the map zoom with no source to follow', () => {
		expect(requestedZoom(14.6, null)).toBe(14);
	});
});

/** Where a pixel of a tile is, for the tile dialog's readout. */
describe('pixelPosition', () => {
	// Zoom 1, a tile two pixels wide: the middle of pixel (0, 1) of tile 1/0 is a quarter of a tile
	// east of the meridian and three quarters down the northern tile - 45° E, 40.98° N. Its twin on
	// tile 0/1 is seven eighths of the way down the map, at 79.17° S.
	it('names the middle of the pixel, with each hemisphere', () => {
		expect(pixelPosition(1, 1, 0, 0, 1, 2)).toBe('41°N 45°E');
		expect(pixelPosition(1, 0, 1, 0, 1, 2)).toBe('79°S 135°W');
	});

	// At zoom 14, a pixel of a 512 px tile is about 0.00004° wide: five decimals tell neighbours apart.
	it('writes as many decimals as a pixel has there', () => {
		const berlin = pixelPosition(14, 8800, 5373, 0, 0, 512);
		expect(berlin).toMatch(/^52\.\d{5}°N 13\.\d{5}°E$/);
		expect(pixelPosition(14, 8800, 5373, 1, 0, 512)).not.toBe(berlin);
		expect(pixelPosition(2, 2, 1, 100, 100, 256)).toMatch(/^\d+\.\d°N \d+\.\d°E$/);
	});
});

describe('coveringLevels', () => {
	it('is the requested level of each source, once', () => {
		const vector = { type: 'vector' };
		const raster256 = { type: 'raster', tileSize: 256 };
		expect(coveringLevels(5.2, [vector, vector, raster256])).toEqual([5, 6]);
	});

	it('stops at a source’s deepest level, which the map draws overzoomed', () => {
		expect(coveringLevels(12, [{ type: 'vector', maxzoom: 9 }])).toEqual([9]);
	});

	it('is nothing above a source’s shallowest level, where nothing is asked for', () => {
		expect(coveringLevels(3, [{ type: 'vector', minzoom: 5 }])).toEqual([]);
	});
});

describe('where the map repeats the world', () => {
	it('finds the tile a click past the edge is on', () => {
		expect(tileForLngLat(190, 0.1, 3)).toEqual(tileForLngLat(-170, 0.1, 3));
		expect(tileForLngLat(-190, 0.1, 3)).toEqual(tileForLngLat(170, 0.1, 3));
		expect(tileForLngLat(180, 0.1, 3).x).toBe(7);
	});

	const view = (west: number, east: number) =>
		({ getWest: () => west, getEast: () => east, getNorth: () => 10, getSouth: () => 1 }) as LngLatBounds;
	const columns = (west: number, east: number, z: number) => [
		...new Set(gridFeatures(view(west, east), z).map((feature) => Number(feature.properties.label.split('/')[1])))
	];

	it('draws the grid on both sides of the antimeridian', () => {
		expect(columns(170, 190, 3)).toEqual([7, 0]);
	});

	it('draws every tile once, however many worlds are in view', () => {
		expect(columns(-500, 500, 2).sort()).toEqual([0, 1, 2, 3]);
		expect(columns(-180, 180, 1)).toEqual([0, 1]);
	});
});
