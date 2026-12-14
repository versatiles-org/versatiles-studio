/**
 * What the features of one layer hold, where the map is looking (#44).
 *
 * **Each feature once.** A feature that crosses a tile's edge is in both tiles, and `queryRenderedFeatures`
 * answers with each piece: at zoom 4 a large country is a dozen of them, and would weigh a dozen times
 * in a median. So pieces are put back together by the feature's id - or, where a tile has none, by what
 * the feature says about itself, if any of that is text: a name or a key, which is what a table is
 * joined on. Two features alike in numbers only may well be two.
 */

import type { Map as MaplibreMap } from 'maplibre-gl';

/** What one feature says about itself. */
export type Properties = Record<string, unknown>;

/**
 * Why a layer has no features in view, and what to do about it.
 *
 * "Not in view" is true of all of them and helps with one: a layer that starts at zoom 9 is not found by
 * moving the map, and a hidden one not by anything the map can do.
 *
 * `tilesFrom` is the first zoom there are tiles for, which the layer and the source in a style do not say.
 */
export function whyNothing(map: MaplibreMap, layer: string, tilesFrom = 0): string {
	const found = map.getLayer(layer);
	if (!found || map.getLayoutProperty(layer, 'visibility') === 'none') {
		return 'The layer is hidden. Show it with the eye in its row, then read again.';
	}
	const first = Math.max(found.minzoom ?? 0, tilesFrom);
	if (map.getZoom() < first) return `The layer starts at zoom ${first}. Zoom in, then read again.`;
	if (map.getZoom() >= (found.maxzoom ?? Infinity)) {
		return `The layer ends at zoom ${found.maxzoom}. Zoom out, then read again.`;
	}
	if (!map.areTilesLoaded()) return 'The map is still loading. Read again in a moment.';
	return 'Nothing of this layer is in view. Move the map to it, then read again.';
}

export function featuresInView(map: MaplibreMap, layer: string): Properties[] {
	let found;
	try {
		found = map.queryRenderedFeatures({ layers: [layer] });
	} catch {
		return []; // no style yet, or one without this layer
	}
	const once = new Map<unknown, Properties>();
	for (const { id, properties } of found) {
		const named = Object.values(properties).some((value) => typeof value === 'string');
		once.set(id ?? (named ? JSON.stringify(properties) : Symbol()), properties);
	}
	return [...once.values()];
}
