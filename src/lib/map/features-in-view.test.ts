import { describe, expect, it } from 'vitest';
import type { Map as MaplibreMap } from 'maplibre-gl';
import { featuresInView, whyNothing } from './features-in-view';

const map = (features: { id?: number; properties: Record<string, unknown> }[]) =>
	({ queryRenderedFeatures: () => features }) as unknown as MaplibreMap;

// A feature across a tile's edge is in both tiles, and would weigh twice in a median.
it('counts a feature once, by its id or by what it is called', () => {
	expect(
		featuresInView(
			map([
				{ id: 1, properties: { n: 5 } },
				{ id: 1, properties: { n: 5 } }
			]),
			'l'
		)
	).toHaveLength(1);
	const cell = { properties: { h3: '881f1d4887fffff', n: 5 } };
	expect(featuresInView(map([cell, { properties: { ...cell.properties } }]), 'l')).toHaveLength(1);
});

it('keeps two features that only have the same numbers', () => {
	expect(featuresInView(map([{ properties: { n: 5 } }, { properties: { n: 5 } }]), 'l')).toHaveLength(2);
});

it('finds nothing while the map has no such layer', () => {
	const refusing = {
		queryRenderedFeatures: () => {
			throw new Error('no style');
		}
	} as unknown as MaplibreMap;
	expect(featuresInView(refusing, 'l')).toEqual([]);
});

describe('why there is nothing', () => {
	const at = (zoom: number, over: object = {}) =>
		({
			getLayer: () => ({ source: 's', minzoom: 3, maxzoom: 12 }),
			getLayoutProperty: () => undefined,
			getZoom: () => zoom,
			areTilesLoaded: () => true,
			...over
		}) as unknown as MaplibreMap;

	// A grid of small cells has no tiles for a whole country, and moving the map does not find any.
	it('is the zoom, of the layer or of its tiles', () => {
		expect(whyNothing(at(6), 'l', 9)).toMatch('starts at zoom 9. Zoom in');
		expect(whyNothing(at(2), 'l')).toMatch('starts at zoom 3');
		expect(whyNothing(at(13), 'l')).toMatch('ends at zoom 12. Zoom out');
	});

	it('is the eye, or the map still loading, or where it looks', () => {
		expect(whyNothing(at(10, { getLayoutProperty: () => 'none' }), 'l')).toMatch('hidden');
		expect(whyNothing(at(10, { getLayer: () => undefined }), 'l')).toMatch('hidden');
		expect(whyNothing(at(10, { areTilesLoaded: () => false }), 'l')).toMatch('still loading');
		expect(whyNothing(at(10), 'l')).toMatch('Nothing of this layer is in view');
	});
});
