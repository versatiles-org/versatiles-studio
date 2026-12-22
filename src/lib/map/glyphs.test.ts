import { describe, expect, it } from 'vitest';
import type { Map as MaplibreMap } from 'maplibre-gl';
import { reloadGlyphs } from './glyphs';

const URL = 'http://127.0.0.1:1/assets/glyphs/{fontstack}/{range}.pbf';

/** A map whose style is loaded or not, and what its glyphs were set to. */
function fakeMap(url: string | null, loaded = true) {
	const set: string[] = [];
	let waiting: (() => void) | null = null;
	const map = {
		getGlyphs: () => {
			if (!loaded) throw new Error('Style is not done loading.');
			return url;
		},
		setGlyphs: (next: string) => void set.push(next),
		once: (_event: string, handler: () => void) => void (waiting = handler)
	};
	return {
		map: map as unknown as MaplibreMap,
		set,
		load: () => {
			loaded = true;
			waiting?.();
		}
	};
}

describe('asking for the glyphs again', () => {
	it('sets the URL the map already has, which drops what it kept', () => {
		const { map, set } = fakeMap(URL);
		reloadGlyphs(map);
		expect(set).toEqual([URL]);
	});

	it('leaves a style without glyphs without them', () => {
		const { map, set } = fakeMap(null);
		reloadGlyphs(map);
		expect(set).toEqual([]);
	});

	it('waits for a style that is still loading', () => {
		const { map, set, load } = fakeMap(URL, false);
		reloadGlyphs(map);
		expect(set).toEqual([]);
		load();
		expect(set).toEqual([URL]);
	});
});
