import { expect, it } from 'vitest';
import type { Map as MaplibreMap } from 'maplibre-gl';
import { featuresInView } from './features-in-view';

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
