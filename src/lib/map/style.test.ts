import { describe, expect, it } from 'vitest';
import {
	composeStyle,
	demEncoding,
	deriveStyle,
	drawsAnything,
	filledIn,
	hillshadePaint,
	hillshadeStyle,
	TERRAIN_SUFFIX,
	rasterPaint,
	rasterStyle,
	renderStyle,
	segmentRanges,
	styleFor
} from './style';
import { fontsUsed, forExport } from './style-code';
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { omt } from '@versatiles/style/omt';
import { protomaps } from '@versatiles/style/protomaps';
import type { LayerSpecification, StyleSpecification } from '@maplibre/maplibre-gl-style-spec';
import type { Appearance } from '../ipc/commands';
import type { VectorAppearance } from './style';

const BASE = 'http://127.0.0.1:8080';
const SOURCES = [{ name: 'berlin', tileUrl: `${BASE}/tiles/berlin/{z}/{x}/{y}` }];

function recipe(over: Record<string, unknown> = {}): VectorAppearance {
	return { type: 'vector', theme: 'colorful', recolor: {}, overrides: {}, ...over } as VectorAppearance;
}

/** The raster half of the union, for the cases that are about imagery. */
function raster(adjust: Record<string, unknown> = {}): Appearance {
	return { type: 'raster', adjust } as Appearance;
}

/** The inspector appearance: no theme, only the layer tree's changes (S11.2). */
function inspector(overrides: Record<string, unknown> = {}): Appearance {
	return { type: 'inspector', overrides } as Appearance;
}

describe('renderStyle', () => {
	it('renders a preset over the project’s own tiles', () => {
		const style = renderStyle(recipe(), SOURCES, BASE);
		expect(style).not.toBeNull();
		expect(style!.layers.length).toBeGreaterThan(100);
		expect(JSON.stringify(style!.sources)).toContain('/tiles/berlin/');
	});

	// Every pipeline tile goes through Studio's queue, or the status bar's count is of some of them
	// (S2.16). Glyphs and sprites do not: they are a handful of requests, not per-tile work.
	it('routes its tiles through the queue and its assets straight at the server', () => {
		const style = renderStyle(recipe(), SOURCES, BASE);
		expect(JSON.stringify(style.sources)).toContain('studio://');
		expect(style.glyphs).toContain('http://');
	});

	// G5 promises Studio works offline once its assets are installed, so nothing in a generated
	// style may point at versatiles.org - the builders' own default.
	it('serves glyphs and sprites from the embedded server, never the network', () => {
		const style = renderStyle(recipe(), SOURCES, BASE);
		expect(style.glyphs).toContain(BASE);
		expect(JSON.stringify(style.sprite)).toContain(BASE);
		const remote = JSON.stringify({ glyphs: style.glyphs, sprite: style.sprite });
		expect(remote).not.toContain('versatiles.org');
	});

	// A theme the builder does not know - a hand-edited file, or a build that had one this does not -
	// draws as the default rather than as nothing (S11.3).
	it('draws a theme it does not know as the default', () => {
		const unknown = renderStyle(recipe({ theme: 'no-such-theme' }), SOURCES, BASE);
		const plain = renderStyle(recipe(), SOURCES, BASE);
		expect(JSON.stringify(unknown.layers)).toEqual(JSON.stringify(plain.layers));
	});

	it('applies the recolouring rather than ignoring it', () => {
		const plain = renderStyle(recipe(), SOURCES, BASE);
		const dark = renderStyle(recipe({ recolor: { invertBrightness: true } }), SOURCES, BASE);
		expect(JSON.stringify(dark.layers)).not.toEqual(JSON.stringify(plain.layers));
	});

	// An unset field must be absent, not present-and-undefined: the builder tests some options for
	// presence, so `{ gamma: undefined }` is not the same as `{}`.
	it('an explicitly undefined adjustment changes nothing', () => {
		const plain = renderStyle(recipe(), SOURCES, BASE);
		const same = renderStyle(recipe({ recolor: { gamma: undefined, rotate: null } }), SOURCES, BASE)!;
		expect(JSON.stringify(same.layers)).toEqual(JSON.stringify(plain.layers));
	});
});

describe('layer overrides', () => {
	function layerNamed(style: ReturnType<typeof renderStyle>, id: string) {
		return style!.layers.find((layer) => layer.id === id) as Record<string, never> | undefined;
	}

	function anyLayerId(): string {
		return renderStyle(recipe(), SOURCES, BASE).layers[1].id;
	}

	it('hides a layer through layout.visibility, where MapLibre reads it', () => {
		const id = anyLayerId();
		const style = renderStyle(recipe({ overrides: { [id]: { visible: false } } }), SOURCES, BASE);
		expect(layerNamed(style, id)!.layout).toMatchObject({ visibility: 'none' });
	});

	it('merges paint so an override does not wipe the preset’s other properties', () => {
		const id = renderStyle(recipe(), SOURCES, BASE).layers.find(
			(l) => 'paint' in l && Object.keys((l as { paint: object }).paint ?? {}).length > 1
		)!.id;
		const before = layerNamed(renderStyle(recipe(), SOURCES, BASE), id)!.paint as Record<string, unknown>;
		const style = renderStyle(
			recipe({ overrides: { [id]: { paint: { 'fill-opacity': 0.25 } } } as never }),
			SOURCES,
			BASE
		);
		const after = layerNamed(style, id)!.paint as Record<string, unknown>;
		expect(after['fill-opacity']).toBe(0.25);
		for (const key of Object.keys(before)) {
			if (key !== 'fill-opacity') expect(after[key]).toEqual(before[key]);
		}
	});

	// Q76: layout merged as paint is, and `visibility` left to the eye.
	it('merges layout, with the eye winning over a visibility written there', () => {
		const id = renderStyle(recipe(), SOURCES, BASE).layers.find((l) => l.type === 'line')!.id;
		const style = renderStyle(
			recipe({
				overrides: { [id]: { visible: false, layout: { 'line-cap': 'round', visibility: 'visible' } } } as never
			}),
			SOURCES,
			BASE
		);
		expect(layerNamed(style, id)!.layout).toMatchObject({ 'line-cap': 'round', visibility: 'none' });
	});

	// #54's "and export": a label's size set in Studio is in the style.json that is written.
	it('carries a layout change into the exported style', () => {
		const id = renderStyle(recipe(), SOURCES, BASE).layers.find((l) => l.type === 'symbol')!.id;
		const style = renderStyle(
			recipe({ overrides: { [id]: { layout: { 'text-size': 14 } } } as never }),
			SOURCES,
			BASE
		)!;
		const exported = forExport(style).layers.find((l) => l.id === id) as { layout?: Record<string, unknown> };
		expect(exported.layout?.['text-size']).toBe(14);
		expect(validateStyleMin(forExport(style) as never)).toEqual([]);
	});

	it('leaves layers with no override exactly as the preset built them', () => {
		const id = anyLayerId();
		const plain = renderStyle(recipe(), SOURCES, BASE);
		const patched = renderStyle(recipe({ overrides: { [id]: { visible: false } } }), SOURCES, BASE)!;
		const untouched = plain.layers.filter((l) => l.id !== id);
		expect(JSON.stringify(patched.layers.filter((l) => l.id !== id))).toEqual(JSON.stringify(untouched));
	});
});

// **The layer tree is offered for every vector source**, not only for the ones a preset draws:
// `StylePane` gates it on the source being vector, not on the basis `styleFor` landed on. So an
// override made there has to reach the style whichever way that style was arrived at - otherwise
// the eye is a switch wired to nothing, and the recipe records a change the map never makes.
describe('overrides on every basis the layer tree is offered on', () => {
	// Not Shortbread names, so a preset over these draws nothing and has to fall back.
	const OWN = [
		{ name: 'roads', geometry: 'line' },
		{ name: 'parcels', geometry: 'polygon' }
	];
	const OWN_NAMES = OWN.map((layer) => layer.name);
	const SHORTBREAD = ['water_polygons', 'street_polygons', 'boundaries'];

	/** MapLibre would read these as MVT, one decode error per tile, if the source did not say. */
	it('declares MLT on the vector sources of both a theme and the inspector style', () => {
		const target = { kind: 'vectorShortbread' as const, tileFormat: 'mlt', layers: OWN, mountedLayers: SHORTBREAD };
		for (const appearance of [recipe(), inspector()]) {
			const { style } = styleFor(appearance, target, SOURCES, BASE);
			const vector = Object.values(style!.sources).filter((source) => source.type === 'vector');
			expect(vector.length).toBeGreaterThan(0);
			expect(vector.every((source) => 'encoding' in source && source.encoding === 'mlt')).toBe(true);
		}
	});

	/** Hides the first drawn layer of whatever `styleFor` picks, the way the tree's eye does. */
	function hideFirstLayer(appearance: 'colorful' | 'inspector', mountedLayers: string[]) {
		const target = { kind: 'vectorShortbread' as const, tileFormat: 'mvt', layers: OWN, mountedLayers };
		const plain = styleFor(appearance === 'inspector' ? inspector() : recipe(), target, SOURCES, BASE);
		// The tree lists the ids of the style on the map, so an override keys on those.
		const id = plain.style!.layers.find((layer) => 'source-layer' in layer)!.id;
		const overrides = { [id]: { visible: false } };
		const hidden = styleFor(
			appearance === 'inspector' ? inspector(overrides) : recipe({ overrides }),
			target,
			SOURCES,
			BASE
		);
		return { id, plain: plain.style!, basis: hidden.basis, hidden: hidden.style! };
	}

	const layerNamed = (style: StyleSpecification, id: string) =>
		style.layers.find((layer) => layer.id === id) as LayerSpecification & {
			layout?: Record<string, unknown>;
			paint?: Record<string, unknown>;
			minzoom?: number;
		};

	it('hides a layer of a preset style', () => {
		const { basis, hidden, id } = hideFirstLayer('colorful', SHORTBREAD);
		expect(basis).toBe('preset');
		expect(layerNamed(hidden, id).layout).toMatchObject({ visibility: 'none' });
	});

	it('hides a layer of the inspector style', () => {
		const { basis, hidden, id } = hideFirstLayer('inspector', OWN_NAMES);
		expect(basis).toBe('inspector');
		expect(layerNamed(hidden, id).layout).toMatchObject({ visibility: 'none' });
	});

	// The preset was asked for and drew nothing, so `deriveStyle` stood in. The tree still lists the
	// layers that produced, and the eyes on them still have to work.
	it('hides a layer of a fallback style', () => {
		const { basis, hidden, id } = hideFirstLayer('colorful', OWN_NAMES);
		expect(basis).toBe('fallback');
		expect(layerNamed(hidden, id).layout).toMatchObject({ visibility: 'none' });
	});

	// Visibility is only the eye. Colour, filter and zoom range ride the same override down the same
	// path, so one of them standing in for the rest is enough to know the path is connected.
	it('carries the rest of an override into the inspector style too', () => {
		const target = { kind: 'vectorShortbread' as const, tileFormat: 'mvt', layers: OWN, mountedLayers: OWN_NAMES };
		const plain = styleFor(inspector(), target, SOURCES, BASE).style!;
		const id = plain.layers.find((layer) => layer.type === 'line')!.id;
		const patched = styleFor(
			inspector({ [id]: { paint: { 'line-color': '#ff0000' }, minZoom: 7 } }),
			target,
			SOURCES,
			BASE
		).style!;
		expect(layerNamed(patched, id).paint!['line-color']).toBe('#ff0000');
		expect(layerNamed(patched, id).minzoom).toBe(7);
	});

	// Left in the old colour it is a net over the areas, and over those left out, where it is all there is.
	it('gives an outline the colours of its area, when those go by a value', () => {
		const target = { kind: 'vectorOther' as const, tileFormat: 'mvt', layers: OWN, mountedLayers: OWN_NAMES };
		const byValue = ['case', ['has', 'n'], ['step', ['get', 'n'], '#000000', 5, '#ffffff'], 'transparent'];
		const area = { 'derived:parcels': { paint: { 'fill-color': byValue } } };
		const outline = (overrides: object) => {
			const { style } = styleFor(inspector(overrides as never), target, SOURCES, BASE);
			expect(validateStyleMin(style!)).toEqual([]);
			return layerNamed(style!, 'derived:parcels:edge').paint!['line-color'];
		};
		expect(outline(area)).toEqual(byValue);
		expect(outline({ ...area, 'derived:parcels:edge': { paint: { 'line-color': '#ff0000' } } })).toBe('#ff0000');
		expect(outline({ 'derived:parcels': { paint: { 'fill-color': '#ff0000' } } })).toBe(outline({}));
	});

	it('draws contour lines with their heights, in whatever colour the lines are given', () => {
		const layers = [{ name: 'contours', geometry: 'line', contours: true }];
		const target = { kind: 'vectorOther' as const, tileFormat: 'mvt', layers, mountedLayers: ['contours'] };
		const drawn = (overrides: object = {}) => {
			const { style } = styleFor(inspector(overrides as never), target, SOURCES, BASE);
			expect(validateStyleMin(style!)).toEqual([]);
			return style!;
		};
		const heights = (overrides?: object) => layerNamed(drawn(overrides), 'derived:contours:labels');

		expect(drawn().layers.map((layer) => `${layer.id} ${layer.type}`)).toEqual([
			'derived:contours line',
			'derived:contours:labels symbol'
		]);
		// The bundled glyphs are the only ones sure to be there.
		expect(fontsUsed(drawn())).toEqual(['noto_sans_regular']);
		const own = heights().paint!['text-color'];

		const line = { 'derived:contours': { paint: { 'line-color': '#ff0000' } } };
		expect(heights(line).paint!['text-color']).toBe('#ff0000');
		const both = { ...line, 'derived:contours:labels': { paint: { 'text-color': '#0000ff' } } };
		expect(heights(both).paint!['text-color']).toBe('#0000ff');
		expect(heights({ 'derived:contours': { minZoom: 9 } }).paint!['text-color']).toBe(own);
	});

	// Goal #48's first check, and #47's case: contour lines from `dem_contour` made thin, faint and black
	// over another map - on the map, with their heights following, and in the style.json written out.
	it('draws contour lines thin, faint and black when told, and exports them so', () => {
		const layers = [{ name: 'contours', geometry: 'line', contours: true }];
		const target = { kind: 'vectorOther' as const, tileFormat: 'mvt', layers, mountedLayers: ['contours'] };
		const paint = { 'line-width': 0.5, 'line-opacity': 0.4, 'line-color': '#000000' };
		const { style } = styleFor(inspector({ 'derived:contours': { paint } } as never), target, SOURCES, BASE);
		const exported = forExport(style!);
		expect(validateStyleMin(exported)).toEqual([]);

		const named = (id: string) =>
			exported.layers.find((layer) => layer.id === id) as { paint: Record<string, unknown> };
		expect(named('derived:contours').paint).toMatchObject(paint);
		expect(named('derived:contours:labels').paint).toMatchObject({ 'text-color': '#000000', 'text-opacity': 0.4 });
	});

	it('leaves the layers nobody touched exactly as they were', () => {
		const { plain, hidden, id } = hideFirstLayer('inspector', OWN_NAMES);
		const others = (style: StyleSpecification) => JSON.stringify(style.layers.filter((l) => l.id !== id));
		expect(others(hidden)).toEqual(others(plain));
	});

	it('still validates as a style once an override is on it', () => {
		const { hidden } = hideFirstLayer('inspector', OWN_NAMES);
		expect(validateStyleMin(hidden)).toEqual([]);
	});
});

// Q78: the one rule the map draws by and the Layers pane marks by, so the two cannot disagree.
describe('filledIn', () => {
	const layer = (id: string, type: string, paint: object = {}) => ({ id, type, source: 's', paint }) as never;
	const byValue = ['match', ['get', 'kind'], 'a', '#ff0000', '#0000ff'];
	const area = layer('parcels', 'fill', { 'fill-color': byValue });
	const edge = layer('parcels:edge', 'line');
	const heights = layer('contours:labels', 'symbol');

	it('gives contour heights the colour of their line, unless they have their own', () => {
		const line = { contours: { paint: { 'line-color': '#ff0000' } } };
		expect(filledIn(heights, [heights], line)).toEqual([
			{ key: 'text-color', value: '#ff0000', follows: 'the colour of its contour lines' }
		]);
		expect(filledIn(heights, [heights], {})).toEqual([]);
		const own = { ...line, 'contours:labels': { paint: { 'text-color': '#00ff00' } } };
		expect(filledIn(heights, [heights], own)).toEqual([]);
	});

	// #47: fainter lines with labels as strong as before read as a mistake.
	it('gives contour heights the opacity of their line too, each giving way on its own', () => {
		const line = { contours: { paint: { 'line-color': '#ff0000', 'line-opacity': 0.4 } } };
		expect(filledIn(heights, [heights], line)).toEqual([
			{ key: 'text-color', value: '#ff0000', follows: 'the colour of its contour lines' },
			{ key: 'text-opacity', value: 0.4, follows: 'the opacity of its contour lines' }
		]);
		const own = { ...line, 'contours:labels': { paint: { 'text-opacity': 1 } } };
		expect(filledIn(heights, [heights], own).map(({ key }) => key)).toEqual(['text-color']);
	});

	it('gives an outline its area’s colours by value, unless it has its own', () => {
		expect(filledIn(edge, [area, edge], {})).toEqual([
			{ key: 'line-color', value: byValue, follows: 'the colours of its area' }
		]);
		expect(filledIn(edge, [layer('parcels', 'fill', { 'fill-color': '#ff0000' }), edge], {})).toEqual([]);
		expect(filledIn(edge, [area, edge], { 'parcels:edge': { paint: { 'line-color': '#00ff00' } } })).toEqual([]);
	});

	it('fills in nothing on any other layer', () => {
		expect(filledIn(area, [area, edge], {})).toEqual([]);
	});
});

describe('drawsAnything', () => {
	const style = renderStyle(recipe(), SOURCES, BASE);

	it('is true for the schema the presets are written against', () => {
		// Shortbread's own names, which is what `colorful` draws.
		expect(drawsAnything(style, ['water_polygons', 'street_motorway', 'boundaries'])).toBe(true);
	});

	it('is false for a container that names its layers something else', () => {
		expect(drawsAnything(style, ['parcels', 'zoning', 'my_layer'])).toBe(false);
	});

	// A raster source has no vector layers at all, and a preset has nothing to draw from it.
	it('is false when there are no layers to match', () => {
		expect(drawsAnything(style, [])).toBe(false);
	});

	it('needs only one layer in common to be worth drawing', () => {
		expect(drawsAnything(style, ['nothing_like_it', 'water_polygons'])).toBe(true);
	});
});

describe('deriveStyle', () => {
	// Deliberately not Shortbread names - `buildings` is one, which is the whole difficulty this
	// function exists for: a container that shares a name or two with the schema still gets a nearly
	// empty map from a preset.
	const LAYERS = [
		{ name: 'roads', geometry: 'line' },
		{ name: 'parcels', geometry: 'polygon' },
		{ name: 'sensors', geometry: 'point' },
		{ name: 'mystery', geometry: 'unknown' }
	];

	const style = deriveStyle(LAYERS, SOURCES, BASE)!;

	it('draws every layer the tiles have', () => {
		const drawn = new Set(style.layers.map((l) => ('source-layer' in l ? l['source-layer'] : null)));
		for (const layer of LAYERS) expect(drawn).toContain(layer.name);
	});

	// The whole point: a preset over these tiles draws nothing, and this draws all of them.
	it('is what a preset cannot be for tiles it was not written for', () => {
		expect(
			drawsAnything(
				style,
				LAYERS.map((l) => l.name)
			)
		).toBe(true);
		expect(
			drawsAnything(
				renderStyle(recipe(), SOURCES, BASE),
				LAYERS.map((l) => l.name)
			)
		).toBe(false);
	});

	it('draws each geometry as something that can show it', () => {
		const kinds = (name: string) =>
			style.layers.filter((l) => 'source-layer' in l && l['source-layer'] === name).map((l) => l.type);
		expect(kinds('parcels')).toEqual(['fill', 'line']);
		expect(kinds('sensors')).toEqual(['circle']);
		expect(kinds('roads')).toEqual(['line']);
		// An unnamed geometry is drawn as all three.
		expect(kinds('mystery')).toEqual(['fill', 'line', 'circle']);
	});

	// The probe reads one tile, so a layer it did not see arrives as `unknown`. Drawn as a line alone,
	// its points were invisible and its polygons were outlines (#42).
	it('draws the points and the polygons of a layer the probe did not see', () => {
		const find = (id: string) => style.layers.find((l) => l.id === id) as { type: string; filter?: unknown };
		expect(find('derived:mystery:points')).toMatchObject({ type: 'circle', filter: ['==', '$type', 'Point'] });
		expect(find('derived:mystery')).toMatchObject({ type: 'fill', filter: ['==', '$type', 'Polygon'] });
	});

	// A colour is saved under the layer's id, and the probe answers differently once a crop moves the
	// tile it reads.
	it('names the fill and its edge the same, whether or not the probe saw the polygons', () => {
		const ids = (geometry: string) =>
			deriveStyle([{ name: 'grid', geometry }], SOURCES, BASE)!
				.layers.filter((l) => l.type !== 'circle')
				.map((l) => `${l.id} ${l.type}`);
		expect(ids('unknown')).toEqual(ids('polygon'));
	});

	// A layer of building footprints drawn over the roads hides them, which is the map this exists
	// to rescue you from.
	it('puts polygons under lines under points', () => {
		const at = (name: string) => style.layers.findIndex((l) => 'source-layer' in l && l['source-layer'] === name);
		expect(at('parcels')).toBeLessThan(at('mystery'));
		expect(at('mystery')).toBeLessThan(at('roads'));
		expect(at('roads')).toBeLessThan(at('sensors'));
	});

	it('gives a layer the same colour every time and its neighbour a different one', () => {
		const again = deriveStyle(LAYERS, SOURCES, BASE)!;
		expect(JSON.stringify(again.layers)).toEqual(JSON.stringify(style.layers));

		const colours = new Set(
			style.layers.map((l) => JSON.stringify(Object.values(('paint' in l ? l.paint : {}) ?? {})[0]))
		);
		expect(colours.size).toBeGreaterThan(2);
	});

	it('routes its tiles through the queue, like every other pipeline tile', () => {
		expect(JSON.stringify(style.sources)).toContain('studio://');
	});

	it('has nothing to derive from nothing', () => {
		expect(deriveStyle([], SOURCES, BASE)).toBeNull();
		expect(deriveStyle(LAYERS, [], BASE)).toBeNull();
	});
});

describe('styleFor', () => {
	const SHORTBREAD = ['water_polygons', 'street_polygons', 'boundaries'];
	const PLACES = [{ name: 'places', geometry: 'point' }];

	it('uses the preset when it draws these tiles', () => {
		const { style, basis } = styleFor(
			recipe(),
			{ kind: 'vectorShortbread', tileFormat: 'mvt', layers: PLACES, mountedLayers: SHORTBREAD },
			SOURCES,
			BASE
		);
		expect(basis).toBe('preset');
		expect(style!.layers.length).toBeGreaterThan(50);
	});

	// S6.2's whole point. Before this, a preset that matched no layer produced `null`, and the map
	// showed a bare background - for the most common thing the pipeline pane produces.
	it('derives when the preset would draw nothing', () => {
		const { style, basis } = styleFor(
			recipe(),
			{ kind: 'vectorShortbread', tileFormat: 'mvt', layers: PLACES, mountedLayers: ['places'] },
			SOURCES,
			BASE
		);
		expect(basis).toBe('fallback');
		expect(style).not.toBeNull();
		expect(style!.layers.some((layer) => 'source-layer' in layer && layer['source-layer'] === 'places')).toBe(true);
	});

	it('keeps the inspector style distinct from falling back to it', () => {
		const chosen = styleFor(
			inspector(),
			{ kind: 'vectorShortbread', tileFormat: 'mvt', layers: PLACES, mountedLayers: ['places'] },
			SOURCES,
			BASE
		);
		expect(chosen.basis).toBe('inspector');
	});

	// **The kind picks the editor** (S11.2). Tiles read as no schema are the inspector style whatever
	// the appearance says - even a theme that would have drawn them, had they been read as Shortbread.
	it('draws tiles read as "other" as the inspector style, whatever the appearance says', () => {
		const target = { kind: 'vectorOther' as const, tileFormat: 'mvt', layers: PLACES, mountedLayers: SHORTBREAD };
		expect(styleFor(recipe(), target, SOURCES, BASE).basis).toBe('inspector');
		expect(styleFor(inspector(), target, SOURCES, BASE).basis).toBe('inspector');
	});

	// Raster has no vector layers to derive from, and inventing something to draw would be worse
	// than the honest background. S6.3 and S6.6 are what fill this in.
	it('draws nothing when there are no layers to derive from', () => {
		const { style, basis } = styleFor(
			recipe(),
			{ kind: 'vectorShortbread', tileFormat: 'mvt', layers: [], mountedLayers: [] },
			SOURCES,
			BASE
		);
		expect(basis).toBe('none');
		expect(style).toBeNull();
	});

	it('reports `none` for the inspector style with nothing to draw', () => {
		const { basis } = styleFor(
			inspector(),
			{ kind: 'vectorShortbread', tileFormat: 'mvt', layers: [], mountedLayers: [] },
			SOURCES,
			BASE
		);
		expect(basis).toBe('none');
	});
});

/**
 * The presets are themes, and the tiles decide the builder: the same "Graybeard" is `osm()`, `omt()`
 * or `protomaps()` depending on what the source is.
 */
describe('styleFor over the other schemas', () => {
	const cases = [
		{ kind: 'vectorOpenMapTiles' as const, layers: omt.tileset.sourceLayers, maxzoom: 14 },
		{ kind: 'vectorProtomaps' as const, layers: protomaps.tileset.sourceLayers, maxzoom: 15 }
	];

	for (const { kind, layers, maxzoom } of cases) {
		const target = { kind, tileFormat: 'mvt', layers: [], mountedLayers: [...layers] };

		it(`draws a preset over ${kind} with that schema’s builder`, () => {
			const { style, basis } = styleFor(recipe({ theme: 'gray' }), target, SOURCES, BASE);
			expect(basis).toBe('preset');
			const used = new Set(style!.layers.flatMap((layer) => ('source-layer' in layer ? [layer['source-layer']] : [])));
			// Its layers read the schema's own source-layers, not Shortbread's.
			expect([...used].every((name) => layers.includes(name as string))).toBe(true);
			expect(used.has('water_polygons')).toBe(false);
		});

		it(`declares the extent ${kind} tiles have`, () => {
			const style = renderStyle(recipe(), SOURCES, BASE, kind === 'vectorProtomaps' ? 'protomaps' : 'openmaptiles');
			const source = Object.values(style!.sources)[0] as Record<string, unknown>;
			expect(source.maxzoom).toBe(maxzoom);
			expect(JSON.stringify(source)).toContain('/tiles/berlin/');
		});
	}
});

describe('styleFor and formats the map cannot read as vector', () => {
	const PLACES = [{ name: 'places', geometry: 'point' }];

	// S6.3 replaced this: raster used to be the case with no answer at all.
	it('draws imagery as a raster layer', () => {
		const { style, basis } = styleFor(
			recipe(),
			{ kind: 'rasterImage', tileFormat: 'png', layers: [], mountedLayers: [] },
			SOURCES,
			BASE
		);
		expect(basis).toBe('raster');
		expect(style!.layers).toHaveLength(1);
		expect(style!.layers[0].type).toBe('raster');
	});

	// Until S6.6 gives it hillshade, elevation is left to the container layer `preview` already
	// added - a raster style over it would claim to be adjusting something it does not understand.
	it('leaves elevation alone', () => {
		expect(
			styleFor(raster(), { kind: 'rasterDem', tileFormat: 'png', layers: [], mountedLayers: [] }, SOURCES, BASE).basis
		).toBe('none');
	});

	// The kind can be a guess or something set by hand; neither makes MapLibre able to decode `mvt`
	// as an image, so the format overrules it.
	it('refuses imagery over vector tiles', () => {
		expect(
			styleFor(raster(), { kind: 'rasterImage', tileFormat: 'mvt', layers: [], mountedLayers: [] }, SOURCES, BASE).basis
		).toBe('none');
	});

	// `bin` is the default variant upstream, so a container whose format could not be determined
	// lands there. Deriving over it would point a vector source at tiles MapLibre cannot decode.
	it('refuses to derive over an undetermined format', () => {
		expect(
			styleFor(
				recipe(),
				{ kind: 'rasterImage', tileFormat: 'bin', layers: PLACES, mountedLayers: ['places'] },
				SOURCES,
				BASE
			)
		).toEqual({ style: null, basis: 'none' });
	});
});

describe('rasterPaint', () => {
	it('says nothing when nothing was adjusted', () => {
		expect(rasterPaint({})).toEqual({});
	});

	it('passes through the properties that share MapLibre’s units', () => {
		expect(rasterPaint({ hue: 40, saturation: -0.5, contrast: 0.25, opacity: 0.8 })).toEqual({
			'raster-hue-rotate': 40,
			'raster-saturation': -0.5,
			'raster-contrast': 0.25,
			'raster-opacity': 0.8
		});
	});

	// One control, two endpoints: brightening lifts the floor, darkening lowers the ceiling, and
	// only the endpoint that moved is written.
	it('turns one brightness control into the endpoint that moved', () => {
		expect(rasterPaint({ brightness: 0.3 })).toEqual({ 'raster-brightness-min': 0.3 });
		expect(rasterPaint({ brightness: -0.25 })).toEqual({ 'raster-brightness-max': 0.75 });
		expect(rasterPaint({ brightness: 0 })).toEqual({});
	});

	it('clamps a brightness beyond the range rather than emitting it', () => {
		expect(rasterPaint({ brightness: 5 })).toEqual({ 'raster-brightness-min': 1 });
	});

	it('carries resampling, which is the control a scan wants', () => {
		expect(rasterPaint({ resampling: 'nearest' })).toEqual({ 'raster-resampling': 'nearest' });
	});
});

describe('segmentRanges', () => {
	const ids = ['a', 'b', 'c', 'd', 'e'];

	it('gives one whole range when nothing is cut', () => {
		expect(segmentRanges([null], ids)).toEqual([[0, 5]]);
	});

	it('cuts where the boundaries say', () => {
		expect(segmentRanges([null, 'c'], ids)).toEqual([
			[0, 2],
			[2, 5]
		]);
		expect(segmentRanges([null, 'b', 'd'], ids)).toEqual([
			[0, 1],
			[1, 3],
			[3, 5]
		]);
	});

	// A source's runs partition its layers: whatever the first one names, the layers before it have
	// to be drawn somewhere, and there is nowhere earlier than the beginning.
	it('starts the first run at the beginning whatever it names', () => {
		expect(segmentRanges(['c'], ids)).toEqual([[0, 5]]);
	});

	// A preset switch that dropped the layer somebody cut at. The run draws nothing, its layers stay
	// with the run before it, and the arrangement comes back if the preset does.
	it('collapses a boundary the style no longer has', () => {
		expect(segmentRanges([null, 'gone', 'd'], ids)).toEqual([
			[0, 3],
			[0, 0],
			[3, 5]
		]);
	});

	// Hand-edited or written by a bug: a run that went backwards would draw the same layers twice.
	it('collapses a boundary that does not move forward', () => {
		expect(segmentRanges([null, 'd', 'b'], ids)).toEqual([
			[0, 3],
			[3, 5],
			[0, 0]
		]);
	});
});

describe('composeStyle', () => {
	const entry = (name: string, over: Record<string, unknown> = {}) => ({
		name,
		tileUrl: `${BASE}/tiles/${name}/{z}/{x}/{y}`,
		appearance: recipe(),
		kind: 'vectorShortbread' as const,
		tileFormat: 'mvt',
		layers: [{ name: 'places', geometry: 'point' }],
		mountedLayers: ['water_polygons', 'street_polygons', 'boundaries'],
		...over
	});

	// **The gesture the whole design exists for.** One source's layers in two runs, another source
	// between them - and the layers still appear once each, in their own order.
	describe('a source drawn in two places', () => {
		const cut = (name: string) => {
			const { style } = composeStyle([entry(name)], BASE);
			// The id a third of the way in, which is a boundary no test has to hard-code.
			return style!.layers[Math.floor(style!.layers.length / 3)].id;
		};

		it('lays each run where the order puts it, with nothing drawn twice', () => {
			const from = cut('osm');
			const { style } = composeStyle([entry('osm'), entry('data')], BASE, null, [
				{ source: 'osm', from: null },
				{ source: 'data', from: null },
				{ source: 'osm', from }
			]);

			const ids = style!.layers.map((layer) => layer.id);
			expect(new Set(ids).size).toBe(ids.length);

			const upper = ids.indexOf(`osm/${from}`);
			const data = ids.findIndex((id) => id.startsWith('data/'));
			expect(ids.indexOf('osm/background')).toBeLessThan(data);
			expect(data).toBeLessThan(upper);
		});

		// Splitting a source does not make its ids ambiguous, and re-prefixing on it would invalidate
		// every override in the recipe for a change that moved nothing.
		it('does not prefix ids just because one source has two runs', () => {
			const from = cut('osm');
			const { style } = composeStyle([entry('osm')], BASE, null, [
				{ source: 'osm', from: null },
				{ source: 'osm', from }
			]);
			expect(style!.layers.every((layer) => !layer.id.startsWith('osm/'))).toBe(true);
		});
	});

	describe('an eye that is closed', () => {
		it('keeps the row and leaves the layer out of the style', () => {
			const plain = composeStyle([entry('osm')], BASE);
			const hidden = composeStyle([entry('osm', { hidden: ['Labels'] })], BASE);

			expect(hidden.rows.length).toBe(plain.rows.length);
			expect(hidden.rows.filter((row) => row.hidden !== null).length).toBe(48);
			expect(hidden.style!.layers.length).toBe(plain.style!.layers.length - 48);
			expect(hidden.style!.layers.some((layer) => layer.id.startsWith('label-'))).toBe(false);
		});

		// The map has to agree with the tree: an eye from before v7 still leaves its layers off.
		it('leaves out what an eye stored under a folded category covers', () => {
			const { style } = composeStyle([entry('osm', { hidden: ['Points of interest'] })], BASE);
			expect(style!.layers.some((layer) => layer.id.startsWith('poi-'))).toBe(false);
			expect(style!.layers.some((layer) => layer.id.startsWith('label-'))).toBe(true);
		});

		it('says which eye did it, so the pane can offer to open that one', () => {
			const { rows } = composeStyle([entry('osm', { hidden: ['Labels/label/place'] })], BASE);
			const city = rows.find((row) => row.ownId === 'label-place-city')!;
			expect(city.hidden).toBe('Labels/label/place');
			expect(rows.find((row) => row.ownId === 'label-street-primary')!.hidden).toBeNull();
		});
	});

	/**
	 * **The tree writes the ids of the style it is shown, and overrides are matched before
	 * prefixing.** Show it the composed stack and the moment a second thing draws - a basemap is
	 * enough - every id it writes carries a `name/` that `styleFor` never sees, so every eye in the
	 * tree goes dead. Overrides also belong to one graph's recipe, so a tree over the whole stack
	 * writes the upper source's layers into the lower source's recipe ([Q51]).
	 */
	describe('the style each entry drew, for the pane that edits one of them', () => {
		it('hands back one style per entry, with the ids the overrides are keyed on', () => {
			const { bases } = composeStyle([entry('berlin'), entry('paris')], BASE);
			const own = bases.find((base) => base.name === 'berlin')!.style!;
			expect(own.layers.every((layer) => !layer.id.startsWith('berlin/'))).toBe(true);
		});

		it('applies an override written against those ids, however many sources are drawn', () => {
			const own = composeStyle([entry('berlin')], BASE).bases[0].style!;
			const id = own.layers.find((layer) => 'source-layer' in layer)!.id;
			const hide = { [id]: { visible: false } };

			// Alone, the composed style keeps the id as it was.
			const alone = composeStyle([entry('berlin', { appearance: recipe({ overrides: hide }) })], BASE).style!;
			expect(alone.layers.find((layer) => layer.id === id)).toMatchObject({ layout: { visibility: 'none' } });

			// Stacked, the id gains a prefix - and the same override still has to reach the layer.
			const stacked = composeStyle(
				[entry('berlin', { appearance: recipe({ overrides: hide }) }), entry('paris')],
				BASE
			).style!;
			expect(stacked.layers.find((layer) => layer.id === `berlin/${id}`)).toMatchObject({
				layout: { visibility: 'none' }
			});
		});

		// A basemap is a drawn entry like any other, which is what makes this the ordinary case
		// rather than the two-source one: switching one on used to kill every eye in the tree.
		it('is unaffected by a background being switched on', () => {
			const background = composeStyle([entry('basemap')], BASE).style!;
			const own = composeStyle([entry('berlin')], BASE, background).bases[0].style!;
			const id = own.layers.find((layer) => 'source-layer' in layer)!.id;
			const composed = composeStyle(
				[entry('berlin', { appearance: recipe({ overrides: { [id]: { visible: false } } }) })],
				BASE,
				background
			).style!;
			expect(composed.layers.find((layer) => layer.id === `berlin/${id}`)).toMatchObject({
				layout: { visibility: 'none' }
			});
		});
	});

	/**
	 * The bug this pair exists for: every builder - Studio's own and `@versatiles/style`'s -
	 * declares a source as a list of tile URLs and nothing else, so MapLibre asked for the whole
	 * world at every zoom. A Berlin extract answered three of four requests at z1 with a 404, and
	 * each of those took one of the tile queue's six slots ahead of a tile that exists.
	 */
	it('tells MapLibre where the tiles are, so it stops asking outside them', () => {
		const { style } = composeStyle([entry('berlin', { bbox: [13, 52, 14, 53], minZoom: 4, maxZoom: 14 })], BASE);

		const source = Object.values(style!.sources)[0] as Record<string, unknown>;
		expect(source.bounds).toEqual([13, 52, 14, 53]);
		expect([source.minzoom, source.maxzoom]).toEqual([4, 14]);
		// The tiles are still the builder's; this only adds what it left off.
		expect(source.tiles).toBeTruthy();
	});

	/**
	 * `@versatiles/style` declares bounds of the whole world and `maxzoom: 14` - true of Shortbread
	 * in general, false of any one extract. Overriding it is the point; inventing one where the
	 * container said nothing would be replacing its guess with ours.
	 */
	it('leaves a source alone when the container said nothing about its extent', () => {
		const { style } = composeStyle([entry('berlin')], BASE);
		const source = Object.values(style!.sources)[0] as Record<string, unknown>;
		expect(source.bounds).toEqual([-180, -85.0511287798066, 180, 85.0511287798066]);
		expect([source.minzoom, source.maxzoom]).toEqual([0, 14]);
	});

	it('keeps each source to its own extent when several are stacked', () => {
		const { style } = composeStyle(
			[entry('basemap', { bbox: [-10, 35, 30, 60] }), entry('places', { bbox: [13, 52, 14, 53] })],
			BASE
		);
		const sources = style!.sources as Record<string, Record<string, unknown>>;
		expect(sources.basemap.bounds).toEqual([-10, 35, 30, 60]);
		expect(sources.places.bounds).toEqual([13, 52, 14, 53]);
	});

	it('draws one source exactly as it did before', () => {
		const { style, bases } = composeStyle([entry('berlin')], BASE);
		expect(bases.map(({ name, basis }) => ({ name, basis }))).toEqual([{ name: 'berlin', basis: 'preset' }]);
		// Unprefixed, because every exported style and every stored override refers to these ids.
		expect(style!.layers.every((layer) => !layer.id.includes('/'))).toBe(true);
	});

	it('stacks two sources bottom-first', () => {
		const { style } = composeStyle([entry('basemap'), entry('places')], BASE);
		const first = style!.layers.findIndex((layer) => layer.id.startsWith('basemap/'));
		const second = style!.layers.findIndex((layer) => layer.id.startsWith('places/'));
		expect(first).toBeLessThan(second);
		expect(Object.keys(style!.sources).sort()).toEqual(['basemap', 'places']);
	});

	// Two vector sources on one preset produce identical ids; MapLibre keeps the first, so without
	// prefixing the upper source silently vanishes.
	it('prefixes ids only when more than one source draws', () => {
		const one = composeStyle([entry('solo')], BASE).style!;
		const two = composeStyle([entry('a'), entry('b')], BASE).style!;
		expect(two.layers.length).toBe(one.layers.length * 2);
		expect(new Set(two.layers.map((layer) => layer.id)).size).toBe(two.layers.length);
	});

	it('mixes a raster basemap under vector data', () => {
		const { style, bases } = composeStyle(
			[
				entry('satellite', { appearance: raster(), kind: 'rasterImage', tileFormat: 'png', mountedLayers: [] }),
				entry('places', { mountedLayers: ['places'] })
			],
			BASE
		);
		expect(bases.map((b) => b.basis)).toEqual(['raster', 'fallback']);
		expect(style!.layers[0].type).toBe('raster');
	});

	// A source that cannot draw must not take the stack down with it.
	it('skips a source that draws nothing and says which', () => {
		const { style, bases } = composeStyle(
			[entry('broken', { tileFormat: 'bin' }), entry('places', { mountedLayers: ['places'] })],
			BASE
		);
		expect(bases.map(({ name, basis }) => ({ name, basis }))).toEqual([
			{ name: 'broken', basis: 'none' },
			{ name: 'places', basis: 'fallback' }
		]);
		expect(Object.keys(style!.sources)).toEqual(['places']);
	});

	it('has no style when nothing in the stack draws', () => {
		expect(composeStyle([entry('broken', { tileFormat: 'bin' })], BASE).style).toBeNull();
	});

	it('is empty for an empty stack', () => {
		expect(composeStyle([], BASE)).toEqual({ style: null, bases: [], rows: [] });
	});
});

describe('hillshade', () => {
	const shade = (over: Record<string, unknown> = {}) => ({ ...over }) as never;

	it('reads the encoding the container declares', () => {
		expect(demEncoding('dem/mapbox')).toBe('mapbox');
		expect(demEncoding('dem/terrarium')).toBe('terrarium');
	});

	// Nothing published says how VersaTiles packs elevation, and MapLibre's `custom` needs three
	// channel factors and a shift. A guess would draw convincing relief of the wrong mountains.
	it('refuses an encoding it cannot decode', () => {
		expect(demEncoding('dem/versatiles')).toBeNull();
		expect(demEncoding(null)).toBeNull();
		expect(demEncoding('rgb')).toBeNull();
	});

	describe('terrain', () => {
		const dem = (name: string, terrain?: boolean) =>
			({
				name,
				kind: 'rasterDem',
				tileFormat: 'png',
				tileSchema: 'dem/mapbox',
				tileUrl: `http://127.0.0.1:1/${name}/{z}/{x}/{y}`,
				layers: [],
				mountedLayers: [],
				appearance: { type: 'hillshade', shade: { terrain } }
			}) as never;
		const compose = (...entries: never[]) => composeStyle(entries, BASE).style!;

		it('raises the ground by default, from a source of its own', () => {
			const style = compose(dem('alps'));
			expect(style.terrain).toEqual({ source: `alps${TERRAIN_SUFFIX}` });
			expect(style.sources[`alps${TERRAIN_SUFFIX}`]).toEqual(style.sources.alps);
			// Sharing it would draw the hillshade from tiles a zoom level coarser.
			expect(style.layers.find((layer) => layer.type === 'hillshade')).toMatchObject({ source: 'alps' });
		});

		it('adds nothing when switched off', () => {
			const style = compose(dem('alps', false));
			expect(style.terrain).toBeUndefined();
			expect(Object.keys(style.sources)).toEqual(['alps']);
		});

		it('takes the topmost of several, which is the last of a bottom-first stack', () => {
			const style = compose(dem('lower'), dem('upper'));
			expect(style.terrain).toEqual({ source: `upper${TERRAIN_SUFFIX}` });
			expect(Object.keys(style.sources).sort()).toEqual(['lower', 'upper', `upper${TERRAIN_SUFFIX}`]);
		});

		it('skips one that is switched off for the next one down', () => {
			expect(compose(dem('lower'), dem('upper', false)).terrain).toEqual({ source: `lower${TERRAIN_SUFFIX}` });
		});
	});

	it('draws relief from a declared encoding', () => {
		const style = hillshadeStyle(shade(), 'dem/terrarium', SOURCES)!;
		expect(style.layers[0].type).toBe('hillshade');
		expect((style.sources.berlin as { type: string; encoding: string }).encoding).toBe('terrarium');
	});

	// The container may not say, or may say something unusable - so the recipe can.
	it('lets the recipe settle an encoding the container does not', () => {
		expect(hillshadeStyle(shade(), 'dem/versatiles', SOURCES)).toBeNull();
		const chosen = hillshadeStyle(shade({ encoding: 'mapbox' }), 'dem/versatiles', SOURCES)!;
		expect((chosen.sources.berlin as { encoding: string }).encoding).toBe('mapbox');
	});

	it('emits only the settings that were touched', () => {
		expect(hillshadePaint(shade())).toEqual({});
		expect(hillshadePaint(shade({ exaggeration: 0.8, direction: 200, shadow: '#102030' }))).toEqual({
			'hillshade-exaggeration': 0.8,
			'hillshade-illumination-direction': 200,
			'hillshade-shadow-color': '#102030'
		});
	});

	it('goes through styleFor when the source is elevation', () => {
		const { style, basis } = styleFor(
			{ type: 'hillshade', shade: {} } as never,
			{ kind: 'rasterDem', tileFormat: 'png', tileSchema: 'dem/mapbox', layers: [], mountedLayers: [] },
			SOURCES,
			BASE
		);
		expect(basis).toBe('hillshade');
		expect(style!.layers[0].type).toBe('hillshade');
	});

	// Without a usable encoding the container layer `preview` already added stays - the encoded
	// colours, which are wrong as a map but honest as a picture.
	it('draws nothing when the encoding is unknown', () => {
		expect(
			styleFor(
				{ type: 'hillshade', shade: {} } as never,
				{ kind: 'rasterDem', tileFormat: 'png', tileSchema: 'dem/versatiles', layers: [], mountedLayers: [] },
				SOURCES,
				BASE
			).basis
		).toBe('none');
	});
});

describe('the background sits under the stack', () => {
	const entry = (name: string) => ({
		name,
		tileUrl: `${BASE}/tiles/${name}/{z}/{x}/{y}`,
		appearance: recipe(),
		kind: 'vectorShortbread' as const,
		tileFormat: 'mvt',
		layers: [],
		mountedLayers: ['water_polygons', 'street_polygons', 'boundaries']
	});

	const background = () => renderStyle(recipe(), [{ name: 'osm', tileUrl: 'https://example/{z}/{x}/{y}' }], BASE)!;

	// The regression this fixes: S6.2 gave nearly every source something to draw, so the old
	// "a styled recipe wins" rule meant the background was never reachable.
	it('draws under a stack that also draws', () => {
		const { style } = composeStyle([entry('places')], BASE, background());
		const bg = style!.layers.findIndex((layer) => layer.id.startsWith('background/'));
		const data = style!.layers.findIndex((layer) => layer.id.startsWith('places/'));
		expect(bg).toBeGreaterThanOrEqual(0);
		expect(bg).toBeLessThan(data);
	});

	// Both come from the same builders, so their ids and source keys are identical - the reason it
	// goes through the same prefixing as any other pair of sources rather than being merged by hand.
	it('keeps its layers and source distinct from an identical preset', () => {
		const { style } = composeStyle([entry('places')], BASE, background());
		expect(new Set(style!.layers.map((l) => l.id)).size).toBe(style!.layers.length);
		expect(Object.keys(style!.sources).sort()).toEqual(['background', 'places']);
	});

	// Alone it is a single source, so it keeps the builder's own key and ids - the same rule every
	// other lone source follows, and the reason an exported single-source style is unchanged.
	it('is the whole style when nothing else draws', () => {
		const { style } = composeStyle([], BASE, background());
		expect(Object.keys(style!.sources)).toHaveLength(1);
		expect(style!.layers.length).toBeGreaterThan(50);
		expect(style!.layers.every((layer) => !layer.id.includes('/'))).toBe(true);
	});

	it('changes nothing when there is none', () => {
		const withNone = composeStyle([entry('places')], BASE, null);
		expect(withNone.style!.layers.every((layer) => !layer.id.includes('/'))).toBe(true);
	});
});

/**
 * Every style Studio builds, checked against MapLibre's own specification.
 *
 * **The tests above assert what a style contains; this asserts that MapLibre would accept it.** They
 * are different questions, and only the second catches a misspelled paint property, a layer pointing
 * at a source that is not there, or a source missing a field - none of which a shape assertion sees,
 * and all of which are a blank map at runtime.
 *
 * Worth having because `rasterStyle`, `hillshadeStyle` and `composeStyle`'s merging are hand-written
 * against a specification, rather than produced by a builder that already knows it.
 */
describe('what MapLibre would accept', () => {
	const valid = (style: unknown) => validateStyleMin(style as never).map((error) => error.message);

	const entry = (name: string, over: Record<string, unknown> = {}) => ({
		name,
		tileUrl: `${BASE}/tiles/${name}/{z}/{x}/{y}`,
		appearance: recipe(),
		kind: 'vectorShortbread' as const,
		tileFormat: 'mvt',
		layers: [{ name: 'places', geometry: 'point' }],
		mountedLayers: ['water_polygons', 'street_polygons', 'boundaries'],
		...over
	});

	it('accepts a preset over its own tiles', () => {
		expect(valid(renderStyle(recipe(), SOURCES, BASE))).toEqual([]);
	});

	it('accepts a derived style', () => {
		for (const geometry of ['point', 'line', 'polygon', 'unknown']) {
			expect(valid(deriveStyle([{ name: 'places', geometry }], SOURCES, BASE)), geometry).toEqual([]);
		}
	});

	// One property a layer cannot have and MapLibre refuses the whole style: a blank map, for a colour
	// chosen while the layer was drawn as something else.
	it('accepts a derived style with a colour from when its layer was another type', () => {
		const drawn = (geometry: string, overrides: Record<string, unknown>) => {
			const { style } = styleFor(
				inspector(overrides),
				{ kind: 'vectorOther', tileFormat: 'mvt', layers: [{ name: 'grid', geometry }], mountedLayers: ['grid'] },
				SOURCES,
				BASE
			);
			expect(valid(style)).toEqual([]);
			return Object.fromEntries(style!.layers.map((layer) => [layer.id, layer.paint as Record<string, unknown>]));
		};
		const red = { 'derived:grid': { paint: { 'line-color': '#f00' } } };
		expect(drawn('line', red)['derived:grid']['line-color']).toBe('#f00');
		expect(drawn('unknown', red)['derived:grid:edge']['line-color']).toBe('#f00');
		expect(drawn('unknown', red)['derived:grid']).not.toHaveProperty('line-color');
		// The line's own colour is the later word, and what nothing can take is left out.
		const both = { ...red, 'derived:grid:edge': { paint: { 'line-color': '#00f' } } };
		expect(drawn('polygon', both)['derived:grid:edge']['line-color']).toBe('#00f');
		expect(drawn('point', red)['derived:grid']).not.toHaveProperty('line-color');
	});

	it('accepts imagery, adjusted every way the pane can adjust it', () => {
		const style = rasterStyle(
			{ hue: 40, saturation: -0.5, contrast: 0.25, brightness: 0.3, opacity: 0.8, resampling: 'nearest' },
			SOURCES,
			BASE
		);
		expect(valid(style)).toEqual([]);
	});

	it('accepts hillshade, adjusted every way the pane can adjust it', () => {
		const style = hillshadeStyle(
			{
				exaggeration: 0.8,
				direction: 200,
				altitude: 60,
				shadow: '#102030',
				highlight: '#ffffff',
				accent: '#204060'
			} as never,
			'dem/terrarium',
			SOURCES
		);
		expect(valid(style)).toEqual([]);
	});

	// The merge renames layer ids *and* source keys, and a rename that missed a layer's `source`
	// would leave it pointing at a key that no longer exists - which is a blank map, not an error.
	it('accepts a stack of several sources, whose renaming must stay consistent', () => {
		const { style } = composeStyle(
			[
				entry('satellite', { appearance: raster(), kind: 'rasterImage', tileFormat: 'png', mountedLayers: [] }),
				entry('basemap'),
				entry('places', { mountedLayers: ['places'] })
			],
			BASE
		);
		expect(valid(style)).toEqual([]);
	});

	it('accepts a background composed under the stack', () => {
		const background = renderStyle(recipe(), [{ name: 'osm', tileUrl: 'https://example/{z}/{x}/{y}' }], BASE);
		const { style } = composeStyle([entry('places', { mountedLayers: ['places'] })], BASE, background);
		expect(valid(style)).toEqual([]);
	});
});
