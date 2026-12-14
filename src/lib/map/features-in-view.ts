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
