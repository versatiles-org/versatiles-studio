/**
 * Asking for the glyphs again, after a font family was installed (#56).
 *
 * MapLibre keeps every glyph range it has loaded, the empty ones included - so a map that has already
 * drawn a Cyrillic label from the bundled Latin tier would go on drawing nothing. Setting the URL it
 * already has drops those ranges and lays the labels out anew, and leaves everything else in place.
 */

import type { Map as MaplibreMap } from 'maplibre-gl';

export function reloadGlyphs(map: MaplibreMap): void {
	try {
		const url = map.getGlyphs();
		if (url) map.setGlyphs(url);
	} catch {
		// MapLibre throws while a style is loading; there is one to ask about as soon as it has.
		map.once('style.load', () => reloadGlyphs(map));
	}
}
