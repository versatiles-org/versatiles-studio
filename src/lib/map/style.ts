/**
 * Turning a recipe into a MapLibre style (S4.2, [Q36]).
 *
 * The core stores what the style is made from; this is where it becomes one. `@versatiles/style` is
 * a JavaScript library, so the generator was always going to live on this side - [Q36] makes that
 * the design rather than an accident, by keeping the 125 kB it produces out of the core entirely.
 *
 * Here rather than in a directory of its own, beside `background.ts` and `default-style.ts`: this
 * is about the map, and `lib/styles` next door is the CSS design tokens.
 *
 * **Assets come from the embedded server, never from the network.** The builders default to
 * versatiles.org for glyphs and sprites; Studio has both bundled (Q9, S0.6), and G5 promises it
 * works offline. `background.ts` makes the same substitution for the same reason.
 *
 * [Q36]: ../../../docs/decisions.md
 */

import type { ExpressionSpecification, StyleSpecification, LayerSpecification } from 'maplibre-gl';
import type {
	Appearance,
	DemEncoding,
	Hillshade,
	LayerOverride,
	RasterAdjust,
	Segment,
	SourceKind
} from '../ipc/commands';
import {
	build,
	localAssets,
	recolorOptions,
	schemaOf,
	spriteAt,
	themeOrDefault,
	tileset,
	type Schema
} from './builders';
import { hiddenBy } from './categories';
import { throughQueue } from './tile-queue';
import { renderableAs, vectorEncoding } from './tile-format';
import { CONTOUR } from '../styles/tokens';

/** The themed half of [`Appearance`], which is what a theme and a layer tree need. */
export type VectorAppearance = Extract<Appearance, { type: 'vector' }>;

/** One graph, as the style will name it. */
export interface StyleSource {
	/** The graph's name - its server mount, its `style.json` source and its `.vpl` file ([Q32]). */
	name: string;
	/** Where its tiles come from. */
	tileUrl: string;
}

/**
 * Builds the style a themed appearance describes over the given sources.
 *
 * A theme name the builder does not know draws as the default theme - see `themeOrDefault`.
 */
export function renderStyle(
	appearance: VectorAppearance,
	sources: StyleSource[],
	serverBaseUrl: string,
	schema: Schema = 'shortbread'
): StyleSpecification {
	// The first source is what the theme's own layers draw from. A theme knows one schema and one
	// source; naming several is S4.4's problem, not this function's.
	const tiles = tileset(schema, sources.length > 0 ? [throughQueue(sources[0].tileUrl)] : []);
	const style = build(
		themeOrDefault(schema, appearance.theme),
		{ tiles, ...localAssets(serverBaseUrl) },
		recolorOptions(appearance.recolor),
		schema
	);
	return withOverrides(style, appearance.overrides);
}

/**
 * Applies one layer's patch, or returns the layer untouched.
 *
 * Paint is *merged* and filter is *replaced*, which is the difference between the two: a paint
 * override says "this property, not that one" and leaves the rest of the preset's work in place,
 * while half a filter expression is not a filter.
 */
function applyOverride(layer: LayerSpecification, patch: LayerOverride | undefined): LayerSpecification {
	if (!patch) return layer;

	const next = { ...layer } as LayerSpecification & {
		paint?: Record<string, unknown>;
		filter?: unknown;
		layout?: Record<string, unknown>;
		minzoom?: number;
		maxzoom?: number;
	};

	if (patch.paint) next.paint = { ...(next.paint ?? {}), ...(patch.paint as Record<string, unknown>) };
	// Before `visible`, which owns `visibility` and so wins over a layout that names it (Q76).
	if (patch.layout) next.layout = { ...(next.layout ?? {}), ...(patch.layout as Record<string, unknown>) };
	if (patch.filter !== undefined && patch.filter !== null) next.filter = patch.filter;
	if (patch.minZoom !== undefined && patch.minZoom !== null) next.minzoom = patch.minZoom;
	if (patch.maxZoom !== undefined && patch.maxZoom !== null) next.maxzoom = patch.maxZoom;
	if (patch.visible !== undefined && patch.visible !== null) {
		// `visibility` is a layout property in MapLibre, not a top-level field - setting it anywhere
		// else is ignored silently, which looks exactly like a broken checkbox.
		next.layout = { ...(next.layout ?? {}), visibility: patch.visible ? 'visible' : 'none' };
	}

	return next as LayerSpecification;
}

/**
 * A style with the recipe's per-layer changes on it.
 *
 * **Every basis the layer tree is offered on has to come through here.** The tree is shown for any
 * vector source, not only for the ones a preset draws, so an eye closed over a derived style has to
 * close a layer just as it does over `colorful`. It did not: `renderStyle` applied the overrides and
 * `deriveStyle` - which is handed layers and sources, and never sees a recipe - could not. The eyes
 * were switches wired to nothing, and the recipe recorded changes the map never made ([Q51]).
 */
function withOverrides(style: StyleSpecification, overrides: VectorAppearance['overrides']): StyleSpecification {
	if (Object.keys(overrides).length === 0) return style;
	return { ...style, layers: style.layers.map((layer) => applyOverride(layer, overrides[layer.id])) };
}

/** The layer type a paint property belongs to, which MapLibre puts at the front of its name. */
function ownerOf(property: string): string | undefined {
	return ['fill-extrusion', 'fill', 'line', 'circle', 'heatmap'].find((type) => property.startsWith(`${type}-`));
}

/**
 * The changes to a derived style, each on the layer whose type it is for.
 *
 * **The first layer of a tile layer takes its type from the probe**, and a probe can come to another
 * answer once the pipeline is edited. A `line-color` saved for `derived:roads` then names a fill - and
 * MapLibre does not skip a property a layer cannot have, it refuses the whole style. So the colour goes
 * to the tile layer's own line, unless that has one already, and one that nothing can take is left out.
 */
function byType(style: StyleSpecification, overrides: VectorAppearance['overrides']): VectorAppearance['overrides'] {
	const paintOf = (layer: LayerSpecification) => Object.entries((overrides[layer.id]?.paint ?? {}) as object);
	const tileLayer = (layer: LayerSpecification) => ('source-layer' in layer ? layer['source-layer'] : null);

	const out: VectorAppearance['overrides'] = {};
	for (const layer of style.layers) {
		const handed = style.layers
			.filter((other) => other.type !== layer.type && tileLayer(other) === tileLayer(layer))
			.flatMap(paintOf)
			.filter(([property]) => ownerOf(property) === layer.type);
		const own = paintOf(layer).filter(([property]) => (ownerOf(property) ?? layer.type) === layer.type);
		const patch = overrides[layer.id];
		if (!patch && handed.length === 0) continue;
		out[layer.id] = { ...patch, paint: Object.fromEntries([...handed, ...own]) } as LayerOverride;
	}
	return out;
}

/** A value Studio fills in on a layer, and what it follows (Q78). */
export interface Filled {
	key: string;
	value: unknown;
	/** What the value is taken from, as the property table says it: "follows …". */
	follows: string;
}

/**
 * The values a rule of Studio's fills in on this layer, if any (Q78).
 *
 * **Two rules, one answer for the map and the table.** The map draws what this returns, and the Layers
 * pane marks the same row as filled in, so the two cannot disagree about which value is whose. Each
 * stays a default: a layer given the property itself keeps it.
 *
 * A contour line's heights take the line's colour and opacity, because a label is read as part of the
 * line it is on - fainter lines under labels as strong as before read as a mistake (#47).
 *
 * An area's outline takes the area's colours where those are by value (#44). An area and its outline are
 * two layers in one colour; five colours on the first and the old one on the second is a net over the
 * map, and over the features without a value - which are left out - the net is all there is.
 *
 * `layers` is the style as drawn, overrides applied, since an area's colours by value are an override.
 */
export function filledIn(
	layer: LayerSpecification,
	layers: LayerSpecification[],
	overrides: VectorAppearance['overrides']
): Filled[] {
	const paintOf = (id: string) => (overrides[id]?.paint ?? {}) as Record<string, unknown>;
	if (layer.type === 'symbol' && layer.id.endsWith(LABELS)) {
		const line = paintOf(layer.id.slice(0, -LABELS.length));
		const own = paintOf(layer.id);
		const follow = (from: string, key: string, what: string): Filled[] =>
			line[from] === undefined || own[key] !== undefined
				? []
				: [{ key, value: line[from], follows: `the ${what} of its contour lines` }];
		return [...follow('line-color', 'text-color', 'colour'), ...follow('line-opacity', 'text-opacity', 'opacity')];
	}
	if (layer.type === 'line' && layer.id.endsWith(EDGE)) {
		const areaId = layer.id.slice(0, -EDGE.length);
		const area = layers.find((each) => each.id === areaId && each.type === 'fill')?.paint as
			Record<string, unknown> | undefined;
		const colours = area?.['fill-color'];
		if (!Array.isArray(colours) || paintOf(layer.id)['line-color'] !== undefined) return [];
		return [{ key: 'line-color', value: colours, follows: 'the colours of its area' }];
	}
	return [];
}

/** A derived style with the values Studio fills in ([`filledIn`]). */
function filled(style: StyleSpecification, overrides: VectorAppearance['overrides']): StyleSpecification {
	const layers = style.layers.map((layer) => {
		const fills = filledIn(layer, style.layers, overrides);
		if (fills.length === 0) return layer;
		const paint = { ...layer.paint, ...Object.fromEntries(fills.map(({ key, value }) => [key, value])) };
		return { ...layer, paint } as LayerSpecification;
	});
	return { ...style, layers };
}

/** What the id of a derived area's outline ends in, after the area's own. */
const EDGE = ':edge';

/** What the id of the heights on contour lines ends in, after the lines' own. */
const LABELS = ':labels';

/**
 * The paint an adjustment means, with everything untouched left out
 * ([S6.3](../../../docs/history.md), D11).
 *
 * **Omitted, not defaulted.** A property set to its own default renders identically but exports a
 * style full of values nobody chose, and D8's output is meant to be a file someone can read.
 */
export function rasterPaint(adjust: RasterAdjust): Record<string, unknown> {
	const paint: Record<string, unknown> = {};

	if (adjust.hue != null) paint['raster-hue-rotate'] = adjust.hue;
	if (adjust.saturation != null) paint['raster-saturation'] = adjust.saturation;
	if (adjust.contrast != null) paint['raster-contrast'] = adjust.contrast;
	if (adjust.opacity != null) paint['raster-opacity'] = adjust.opacity;
	if (adjust.resampling != null) paint['raster-resampling'] = adjust.resampling;

	// **One control, two endpoints.** MapLibre remaps the input range onto `brightness-min` and
	// `-max`, so brightening means lifting the floor and darkening means lowering the ceiling.
	// Writing only the endpoint that moved keeps the other at its default rather than restating it.
	if (adjust.brightness != null && adjust.brightness !== 0) {
		const amount = Math.max(-1, Math.min(1, adjust.brightness));
		if (amount > 0) paint['raster-brightness-min'] = amount;
		else paint['raster-brightness-max'] = 1 + amount;
	}

	return paint;
}

/**
 * A style that draws one raster source, adjusted (S6.3, D11).
 *
 * No glyphs and no sprite: nothing here draws text or an icon, and naming assets a style never
 * reaches for would put two more requests on every map that shows a photograph.
 */
export function rasterStyle(
	adjust: RasterAdjust,
	sources: StyleSource[],
	_serverBaseUrl: string
): StyleSpecification | null {
	const source = sources[0];
	if (!source) return null;

	const paint = rasterPaint(adjust);
	return {
		version: 8,
		sources: { [source.name]: { type: 'raster', tiles: [throughQueue(source.tileUrl)] } },
		layers: [
			{
				id: `${source.name}:raster`,
				type: 'raster',
				source: source.name,
				...(Object.keys(paint).length > 0 ? { paint } : {})
			}
		]
	} as StyleSpecification;
}

/**
 * The MapLibre encoding a container's schema means, or `null` when there is none it can decode.
 *
 * **`dem/versatiles` deliberately returns `null`.** MapLibre knows `mapbox`, `terrarium` and a
 * `custom` unpacking defined by three channel factors and a shift - and nothing published says what
 * those are for VersaTiles' own encoding. Guessing would draw convincing relief of the wrong
 * mountains, which is worse than drawing none and saying why.
 */
export function demEncoding(tileSchema: string | null | undefined): DemEncoding | null {
	switch (tileSchema?.toLowerCase()) {
		case 'dem/mapbox':
			return 'mapbox';
		case 'dem/terrarium':
			return 'terrarium';
		default:
			return null;
	}
}

/**
 * The paint a hillshade means, with everything untouched left out (S6.6, D12).
 */
export function hillshadePaint(shade: Hillshade): Record<string, unknown> {
	const paint: Record<string, unknown> = {};
	if (shade.exaggeration != null) paint['hillshade-exaggeration'] = shade.exaggeration;
	if (shade.direction != null) paint['hillshade-illumination-direction'] = shade.direction;
	if (shade.altitude != null) paint['hillshade-illumination-altitude'] = shade.altitude;
	if (shade.shadow) paint['hillshade-shadow-color'] = shade.shadow;
	if (shade.highlight) paint['hillshade-highlight-color'] = shade.highlight;
	if (shade.accent) paint['hillshade-accent-color'] = shade.accent;
	return paint;
}

/**
 * What a terrain's source is called, after the source of the relief it raises.
 *
 * **Two sources over the same tiles, as `@versatiles/style` has.** MapLibre loads a terrain source's
 * tiles one zoom level coarser, so a hillshade sharing it would be drawn from half the resolution.
 * A colon because a graph name cannot hold one, so this cannot collide with a graph called `x-terrain`.
 */
export const TERRAIN_SUFFIX = ':terrain';

/**
 * A style that draws one elevation source as relief (S6.6, D12).
 *
 * Returns `null` when the encoding is unknown - the recipe may say, and otherwise the container's
 * schema does. Neither saying anything is the case that has to draw nothing: a `raster-dem` source
 * with the wrong encoding produces relief that looks right and is not.
 *
 * **`terrain` names the relief's own source, and that is only a request.** The map has one ground and
 * MapLibre needs a second source for it, so [`composeStyle`] decides which entry gets it and adds the
 * source then - see `TERRAIN_SUFFIX`.
 */
export function hillshadeStyle(
	shade: Hillshade,
	tileSchema: string | null | undefined,
	sources: StyleSource[]
): StyleSpecification | null {
	const source = sources[0];
	const encoding = shade.encoding ?? demEncoding(tileSchema);
	if (!source || !encoding) return null;

	const paint = hillshadePaint(shade);
	return {
		version: 8,
		sources: {
			[source.name]: { type: 'raster-dem', tiles: [throughQueue(source.tileUrl)], encoding }
		},
		...(shade.terrain === false ? {} : { terrain: { source: source.name } }),
		layers: [
			{
				id: `${source.name}:hillshade`,
				type: 'hillshade',
				source: source.name,
				...(Object.keys(paint).length > 0 ? { paint } : {})
			}
		]
	} as StyleSpecification;
}

/**
 * Which route produced the style on the map ([S6.2](../../../docs/history.md)).
 *
 * The pane says which, because "your preset is not what you are looking at" is not something to
 * leave someone to work out from the map.
 */
export type StyleBasis =
	/** The chosen preset draws these tiles. */
	| 'preset'
	/** The inspector style: the tiles are read as no schema a builder knows, and every layer they
	 *  contain is drawn in a colour of its own ([S11.2](../../../docs/history.md)). */
	| 'inspector'
	/** A preset was chosen, could not draw these tiles, and the inspector layers stood in for it. */
	| 'fallback'
	/** Drawn as imagery, with whatever adjustment the recipe carries (S6.3). */
	| 'raster'
	/** Drawn as relief from elevation data (S6.6). */
	| 'hillshade'
	/** Nothing draws - an unknown DEM encoding, or a container with no layers to derive from. */
	| 'none';

/**
 * The style to draw, and how it was arrived at ([S6.2](../../../docs/history.md)).
 *
 * **A preset that draws nothing is not an answer.** The six are written against Shortbread's layer
 * names, so pointing one at a `from_csv` result matched no `source-layer` and the map fell back to a
 * bare background - the most common thing the pipeline pane produces, rendered as though the style
 * pane were broken. Deriving from the layers the probe actually found is the answer that was already
 * written and already tested; it was just not reachable unless someone picked it by hand.
 *
 * Raster still returns `none`: `deriveStyle` has no vector layers to work from, and inventing
 * something to draw would be worse than the honest background. S6.3 and S6.6 are what fill that in.
 */
export function styleFor(
	appearance: Appearance,
	target: {
		kind: SourceKind;
		tileFormat: string;
		tileSchema?: string | null;
		layers: DerivableLayer[];
		mountedLayers: string[];
	},
	sources: StyleSource[],
	serverBaseUrl: string
): { style: StyleSpecification | null; basis: StyleBasis } {
	const { kind, tileFormat, tileSchema, layers, mountedLayers } = target;

	// **The format has the final say over the kind.** `kind` can be a guess, and it can be something
	// a person set by hand; neither makes MapLibre able to decode the bytes. A container whose format
	// could not be determined lands on `bin`, and pointing any source at those produces one decode
	// failure per tile and a blank map with nothing to say why - the bug `tile-format.ts` exists for.
	const renderable = renderableAs(tileFormat);
	if (renderable === null) return { style: null, basis: 'none' };

	if (kind === 'rasterImage' && renderable === 'raster') {
		const adjust = appearance.type === 'raster' ? appearance.adjust : {};
		return { style: rasterStyle(adjust, sources, serverBaseUrl), basis: 'raster' };
	}

	if (kind === 'rasterDem' && renderable === 'raster') {
		const shade = appearance.type === 'hillshade' ? appearance.shade : {};
		const style = hillshadeStyle(shade, tileSchema, sources);
		// `null` means no encoding anyone here can decode. The container layer `preview` already
		// added stays, which shows the encoded colours - wrong as a map, honest as a picture.
		return style ? { style, basis: 'hillshade' } : { style: null, basis: 'none' };
	}

	if (!isVectorKind(kind) || renderable !== 'vector') return { style: null, basis: 'none' };

	// The inspector builder is handed layers and sources and never sees a recipe, so the overrides go
	// on here instead - the tree that writes them is offered on these styles too ([Q51]).
	const overrides = appearance.type === 'vector' || appearance.type === 'inspector' ? appearance.overrides : {};
	const inspect = (basis: StyleBasis): { style: StyleSpecification | null; basis: StyleBasis } => {
		const drawn = deriveStyle(layers, sources, serverBaseUrl);
		if (!drawn) return { style: null, basis: 'none' };
		const changes = byType(drawn, overrides);
		const style = filled(withOverrides(drawn, changes), changes);
		return { style: declaringEncoding(style, tileFormat), basis };
	};

	// **The kind picks the editor** ([S11.2]). Tiles of no schema a builder knows are drawn as the
	// inspector style whatever the appearance says - a theme over them is a control that does nothing
	// - and so is anything whose appearance is not a theme: the inspector's own, or a raster one left
	// over from a reading that changed.
	if (kind === 'vectorOther' || appearance.type !== 'vector') return inspect('inspector');

	// A theme over a schema it was built for. If it still draws nothing, the reading is wrong - the
	// tiles are not what they were read as - and the inspector style stands in, saying so.
	const rendered = renderStyle(appearance, sources, serverBaseUrl, schemaOf(kind));
	if (drawsAnything(rendered, mountedLayers))
		return { style: declaringEncoding(rendered, tileFormat), basis: 'preset' };

	return inspect('fallback');
}

/**
 * The style with its vector sources saying how their tiles are encoded.
 *
 * On the finished style rather than in the builders, because the themes are `@versatiles/style`'s and
 * take no such option - and because every vector source here reads the one set of tiles.
 */
function declaringEncoding(style: StyleSpecification, tileFormat: string): StyleSpecification {
	const encoding = vectorEncoding(tileFormat);
	const sources = Object.entries(style.sources).map(([name, source]) => [
		name,
		source.type === 'vector' ? { ...source, ...encoding } : source
	]);
	return { ...style, sources: Object.fromEntries(sources) };
}

/**
 * Whether a generated style would draw anything from the tiles it was pointed at.
 *
 * **The presets assume Shortbread**, a layer naming scheme most of the world's vector tiles do not
 * use. Point `colorful` at a container of `buildings` and `admin` and it renders its background and
 * nothing else - a blank map where the hairlines used to be, with no error to explain it.
 *
 * So the caller asks first, and keeps the hairlines when the answer is no. Deriving a style from the
 * layers a container actually has is [S4.4](../../../docs/history.md); until then this is
 * the difference between "styled" and "silently empty".
 */
export function drawsAnything(style: StyleSpecification, available: string[]): boolean {
	if (available.length === 0) return false;
	const wanted = new Set(available);
	return style.layers.some((layer) => 'source-layer' in layer && wanted.has(layer['source-layer'] as string));
}

/** What a layer is made of, and what it is called - the whole input a derived style needs. */
export interface DerivableLayer {
	name: string;
	/** `point`, `line`, `polygon` or `unknown`, from the core's probe (S4.4). */
	geometry: string;
	/** Whether these are contour lines, as `dem_contour` writes them - see `stack.ts`. */
	contours?: boolean;
}

/**
 * A style built from the layers the tiles actually contain (S4.4, D2).
 *
 * **Not a good-looking map, and not trying to be.** The presets know what `water_polygons` means;
 * this knows nothing about any layer except its name and what it is made of. What it can promise is
 * that every layer is visible and told apart from its neighbours - which is what you need before
 * you can style anything, and what a Shortbread preset over a non-Shortbread container cannot give.
 * The one exception is contour lines, which are known by their properties and need their heights.
 *
 * Colours come from the layer's *name*, so they are stable across reloads and across two people
 * looking at the same container. They are deliberately not design tokens: a token is a decision
 * about Studio's own surfaces, and these are as many distinct hues as there happen to be layers.
 */
export function deriveStyle(
	layers: DerivableLayer[],
	sources: StyleSource[],
	serverBaseUrl: string
): StyleSpecification | null {
	const source = sources[0];
	if (!source || layers.length === 0) return null;

	// Polygons underneath, then lines, then points - the order things cover each other in. Without
	// it a layer of building footprints hides every road beneath it, which is exactly the map a
	// derived style is supposed to rescue you from. What is unknown may be polygons, so it goes under
	// everything known to be something else.
	const order = { polygon: 0, unknown: 1, line: 2, point: 3 } as const;
	const sorted = [...layers].sort(
		(a, b) => (order[a.geometry as keyof typeof order] ?? 1) - (order[b.geometry as keyof typeof order] ?? 1)
	);

	return {
		version: 8,
		glyphs: `${serverBaseUrl}/assets/glyphs/{fontstack}/{range}.pbf`,
		sprite: spriteAt(`${serverBaseUrl}/assets/sprites/base`),
		sources: { [source.name]: { type: 'vector', tiles: [throughQueue(source.tileUrl)] } },
		layers: sorted.flatMap((layer) => paint(layer, source.name))
	} as StyleSpecification;
}

/** One MapLibre layer for one source layer, of the kind its geometry can be drawn as. */
function paint(layer: DerivableLayer, source: string): LayerSpecification[] {
	const colour = hue(layer.name);
	const common = { id: `derived:${layer.name}`, source, 'source-layer': layer.name };
	if (layer.contours) return contourLines(common);

	const fill = { ...common, type: 'fill', paint: { 'fill-color': colour, 'fill-opacity': 0.35 } };
	const edge = {
		...common,
		id: `${common.id}${EDGE}`,
		type: 'line',
		paint: { 'line-color': colour, 'line-width': 0.8 }
	};
	if (layer.geometry === 'polygon') return [fill, edge] as LayerSpecification[];
	if (layer.geometry === 'point') {
		return [
			{
				...common,
				type: 'circle',
				paint: { 'circle-color': colour, 'circle-radius': 2.5, 'circle-opacity': 0.85 }
			}
		] as LayerSpecification[];
	}
	if (layer.geometry === 'line') {
		return [{ ...common, type: 'line', paint: { 'line-color': colour, 'line-width': 1 } }] as LayerSpecification[];
	}

	// **Anything whose geometry the probe could not name** - and that is most of the point layers. The
	// probe reads one tile, the centre one at the deepest zoom, and a layer missing from it arrives as
	// `unknown`. In a pyramid that is `pois`, `place_labels` and `boundary_labels`: the points are the
	// layers least likely to have a feature in any one tile. And it is every layer of a table join over
	// a world grid, whose centre tile is in the Gulf of Guinea (#42).
	//
	// So it is drawn as all three, and each feature picks: a line layer shows a line as itself and a
	// polygon as its outline, and the other two are told which features are theirs - a fill would close
	// a line into a shape. The ids are a polygon layer's, so a colour given to one stays where it is
	// once a probe does see it.
	return [
		// `$type` rather than `geometry-type`, because it matches a multipolygon as a polygon too.
		{ ...fill, filter: ['==', '$type', 'Polygon'] },
		edge,
		{
			...common,
			id: `${common.id}:points`,
			type: 'circle',
			filter: ['==', '$type', 'Point'],
			paint: { 'circle-color': colour, 'circle-radius': 2.5, 'circle-opacity': 0.85 }
		}
	] as LayerSpecification[];
}

/**
 * Contour lines the way a topographic map draws them: brown, every major one thicker and with its
 * height on it.
 *
 * **The height without a unit**, because the tiles do not say whether it is meters or feet.
 *
 * The spacing and the angle are what `dem_contour` recommends: the lines are jagged, and with the
 * defaults MapLibre leaves out about half of the labels.
 */
function contourLines(common: { id: string; source: string; 'source-layer': string }): LayerSpecification[] {
	const major: ExpressionSpecification = ['>=', ['get', 'level'], 1];
	return [
		{
			...common,
			type: 'line',
			paint: { 'line-color': CONTOUR.line, 'line-opacity': 0.8, 'line-width': ['case', major, 1.3, 0.6] }
		},
		{
			...common,
			id: `${common.id}${LABELS}`,
			type: 'symbol',
			filter: major,
			layout: {
				'symbol-placement': 'line',
				'symbol-spacing': ['step', ['zoom'], 100, 13, 250],
				'text-field': ['to-string', ['get', 'ele']],
				'text-font': ['noto_sans_regular'],
				'text-max-angle': 70,
				'text-padding': 20,
				'text-size': 11
			},
			paint: { 'text-color': CONTOUR.label, 'text-halo-color': CONTOUR.halo, 'text-halo-width': 1.5 }
		}
	] as LayerSpecification[];
}

/**
 * A colour for a layer name - the same one every time, and far from its neighbours'.
 *
 * The hash is spread around the wheel by the golden angle rather than used directly: consecutive
 * hashes land next to each other on the circle, which is how two adjacent layers end up two
 * indistinguishable greens apart.
 */
function hue(name: string): string {
	let hash = 0;
	for (const character of name) hash = (hash * 31 + character.codePointAt(0)!) % 360;
	return `hsl(${Math.round((hash * 137.508) % 360)}, 70%, 45%)`;
}

/** Whether a kind draws from vector tiles. Local to avoid a cycle with `source-kind`. */
function isVectorKind(kind: SourceKind): boolean {
	return (
		kind === 'vectorShortbread' || kind === 'vectorOpenMapTiles' || kind === 'vectorProtomaps' || kind === 'vectorOther'
	);
}

/** What the composed style calls the background map's contribution. */
export const BACKGROUND = 'background';

/**
 * The layer-metadata key that lifts one of the background's layers over the whole stack.
 *
 * Only the background's layers are read for it: those are the ones laid at the bottom, and its
 * labels are what has to come up from there - see `liftingLabels` in `background.ts`.
 */
export const ON_TOP = 'studio:on-top';

/** Whether a layer asks to be drawn over the stack. */
function onTop(layer: LayerSpecification): boolean {
	const metadata = (layer as { metadata?: unknown }).metadata;
	return Boolean(metadata && typeof metadata === 'object' && (metadata as Record<string, unknown>)[ON_TOP]);
}

/**
 * Where each of one source's runs starts and stops in its own layer list.
 *
 * **This is where the interleaving invariant is enforced**, because this is the only side that can:
 * the core stores a boundary as an opaque layer id and never renders a style, so it cannot know
 * which of two ids comes first ([Q36]).
 *
 * Three rules, and each of them is a file that should still open:
 *
 * * **The first run always starts at the beginning.** A source's runs partition its layers, so
 *   whatever the first one names, the layers before it have to be drawn somewhere and there is
 *   nowhere earlier.
 * * **A boundary naming a layer this style does not have collapses**, and its run draws nothing -
 *   the layers stay with the run before it. That is a preset switch that dropped the layer somebody
 *   cut at, and the arrangement comes back if the preset does ([Q51]).
 * * **A boundary that does not move forward collapses too.** Segments of one source are ascending by
 *   construction, so a file saying otherwise was hand-edited or written by a bug, and a run that
 *   went backwards would draw the same layers twice.
 */
export function segmentRanges(boundaries: (string | null)[], layerIds: string[]): number[][] {
	const at = new Map(layerIds.map((id, index) => [id, index]));

	const starts = boundaries.map((boundary, index) => {
		if (index === 0) return 0;
		const found = boundary === null ? null : at.get(boundary);
		return found === undefined ? null : found;
	});

	let last = -1;
	const kept = starts.map((start) => {
		if (start === null || start <= last) return null;
		last = start;
		return start;
	});

	return kept.map((start, index) => {
		if (start === null) return [0, 0];
		const next = kept.slice(index + 1).find((later) => later !== null);
		return [start, next ?? layerIds.length];
	});
}

/** One source in the stack, with everything needed to draw it. */
export interface StackEntry {
	/** The graph's name - its mount, and what the style calls the source. */
	name: string;
	tileUrl: string;
	appearance: Appearance;
	kind: SourceKind;
	tileFormat: string;
	/** What the container says its tiles hold, for reading a DEM's encoding (S6.6). */
	tileSchema?: string | null;
	layers: DerivableLayer[];
	mountedLayers: string[];
	/** Tree paths this source does not paint - the eyes, as `SourceStyle.hidden` stores them. */
	hidden?: string[];
	/** Where the tiles are and which zooms they cover - see [`extentOf`]. */
	bbox?: [number, number, number, number] | null;
	minZoom?: number;
	maxZoom?: number;
}

/** What a source declares about where its tiles are, in MapLibre's spelling. */
type Extent = { bounds?: [number, number, number, number]; minzoom?: number; maxzoom?: number };

/**
 * Where a source's tiles are, for MapLibre to stop asking outside it.
 *
 * **Each field only if the container has one**, so a source Studio knows nothing about keeps
 * whatever its builder declared rather than being overwritten with a guess. `bbox` is already what
 * `fitToBounds` trusts, so this is not a new claim about the data - it is the same one, told to the
 * one component that was making its own up.
 */
function extentOf(entry: StackEntry): Extent {
	return {
		...(entry.bbox ? { bounds: entry.bbox } : {}),
		...(entry.minZoom === undefined ? {} : { minzoom: entry.minZoom }),
		...(entry.maxZoom === undefined ? {} : { maxzoom: entry.maxZoom })
	};
}

/** What a composed style drew, and from what. */
export interface Composed {
	style: StyleSpecification | null;
	/**
	 * One per entry, in the order given, so the pane can say why a source is not on the map - and
	 * carrying the style that entry drew, before the ids below were prefixed.
	 *
	 * **The pane edits one source, and it has to be shown that source's own style.** Overrides
	 * belong to one graph's recipe and are matched against the ids `styleFor` produced; the composed
	 * stack renames those the moment a second thing draws. A tree over the stack therefore writes
	 * ids nothing matches, into a recipe they do not belong to ([Q51]).
	 */
	bases: { name: string; basis: StyleBasis; style: StyleSpecification | null }[];
	/**
	 * Every layer the sources contributed, in paint order, with what the layer tree needs to file it.
	 *
	 * **Including the ones an eye is closed over**, marked rather than missing: the tree lists what a
	 * source draws so that the eye can be found again, and a hidden row that vanished from the list
	 * would be a switch with no way back. `style.layers` is the other answer - what MapLibre is given
	 * - and those are left out of it.
	 *
	 * **Not the background's.** It is a map control rather than a row in the stack.
	 */
	rows: { id: string; ownId: string; source: string; type: string; hidden: string | null }[];
}

/**
 * One style over several sources, drawn bottom-first
 * ([S6.5](../../../docs/history.md)).
 *
 * **This is what makes "a basemap under my data" a stack position rather than a feature.** Each
 * entry is styled by exactly the rules a single source already had - `styleFor` decides per entry -
 * and the results are concatenated in order. A source that draws nothing contributes nothing and
 * says so in `bases`, rather than taking the whole style down with it.
 *
 * `entries` is bottom-first: the first drawn is the one everything else covers.
 */
export function composeStyle(
	entries: StackEntry[],
	serverBaseUrl: string,
	/**
	 * A background map to sit under everything, already built.
	 *
	 * **Not a special case - the bottom of the same stack.** It is generated by the same
	 * `@versatiles/style` builders a preset uses, so its layer ids and its source key collide with a
	 * preset entry's exactly. Merging it here rather than choosing between it and the stack is what
	 * makes the collision handling below apply to it too; choosing was the old rule, and it stopped
	 * being reachable the moment S6.2 gave nearly every source something to draw.
	 *
	 * **Except its labels**, which `buildBackground` marks with [`ON_TOP`] and which are laid over
	 * the whole stack instead, in their own order.
	 */
	background?: StyleSpecification | null,
	/**
	 * Where each source's runs go ([the layer stack](../../../docs/layers.md)).
	 *
	 * Omitted means one whole run per entry, in the order given - which is what a project that has
	 * never been rearranged means, and what every caller meant before segments existed.
	 */
	order?: Segment[]
): Composed {
	const bases: Composed['bases'] = [];
	const rows: Composed['rows'] = [];
	const sources: Record<string, unknown> = {};
	const layers: LayerSpecification[] = [];
	let glyphs: string | undefined;
	let sprite: StyleSpecification['sprite'];

	// **Ids are prefixed only when more than one source is drawn.** Two vector sources on the same
	// preset produce identical layer ids, and MapLibre keeps the first - so the upper source would
	// silently vanish. Prefixing unconditionally would instead rename every layer in the
	// single-source case, which is the case every exported `style.json` and every override written
	// before this was added already refers to.
	//
	// **More than one *source*, not more than one run.** Splitting a source in two does not make its
	// ids ambiguous, and prefixing on that would rewrite every id the moment somebody dragged a
	// category - invalidating every override in the recipe for a change that moved nothing.
	const drawn: { name: string; style: StyleSpecification; extent: Extent; hidden: string[] }[] = [];
	// The background is a whole-world basemap and declares its own extent, such as it is.
	if (background) drawn.push({ name: BACKGROUND, style: background, extent: {}, hidden: [] });

	for (const entry of entries) {
		const { style, basis } = styleFor(
			entry.appearance,
			{
				kind: entry.kind,
				tileFormat: entry.tileFormat,
				tileSchema: entry.tileSchema,
				layers: entry.layers,
				mountedLayers: entry.mountedLayers
			},
			[{ name: entry.name, tileUrl: entry.tileUrl }],
			serverBaseUrl
		);
		bases.push({ name: entry.name, basis, style });
		if (style) drawn.push({ name: entry.name, style, extent: extentOf(entry), hidden: entry.hidden ?? [] });
	}

	if (drawn.length === 0) return { style: null, bases, rows };

	const prefix = drawn.length > 1;

	/**
	 * What a source's own source keys are called in the composed style.
	 *
	 * **The source key collides too, not just the layer ids.** `@versatiles/style`'s builders name
	 * their source `versatiles-shortbread` whatever they were pointed at, so two preset sources merge
	 * into one and the second silently replaces the first's tiles.
	 *
	 * **Every source, not the first one.** A pipeline entry has exactly one - it was built from one -
	 * and this took that for the rule, kept `Object.keys(...)[0]` and dropped the rest. The satellite
	 * background is two, imagery under a vector overlay: its imagery was thrown away on the way to the
	 * map and the layer that draws it left pointing at a source that no longer existed, so the
	 * background simply did not appear.
	 *
	 * A style with one source keeps the old spelling, `name`, which is what every exported
	 * `style.json` and every override written before this refers to.
	 */
	const renamer = (name: string, style: StyleSpecification) => {
		const owned = Object.keys(style.sources);
		return (from: string) => (!prefix ? from : owned.length > 1 ? `${name}/${from}` : name);
	};

	for (const { name, style, extent } of drawn) {
		glyphs ??= style.glyphs;
		sprite ??= style.sprite;
		const renamed = renamer(name, style);
		for (const built of Object.keys(style.sources)) {
			// **With what the container says about itself, over what the builder assumed.** Studio's
			// own builders declare a source as a list of tile URLs and nothing else;
			// `@versatiles/style`'s declares `bounds` of the whole world and `maxzoom: 14`, which is
			// true of Shortbread in general and false of the extract in front of you. Either way
			// MapLibre asks for tiles that cannot exist - a Berlin extract answers three of four
			// requests at z1 with a 404, and each of those takes one of the tile queue's six slots
			// ahead of a tile that does.
			sources[renamed(built)] = { ...style.sources[built], ...extent };
		}
	}

	// **The topmost that asks.** The map has one ground, so a second elevation source can draw its
	// relief but cannot raise anything; the one on top is the one being looked at. Never the background,
	// which is a basemap and did not ask for anything here.
	const raised = drawn.filter(({ name, style }) => name !== BACKGROUND && style.terrain).at(-1);
	let terrain: StyleSpecification['terrain'];
	if (raised) {
		const relief = renamer(raised.name, raised.style)(raised.style.terrain!.source);
		terrain = { source: `${relief}${TERRAIN_SUFFIX}` };
		sources[terrain.source] = sources[relief];
	}

	// **One run per segment, and each source's own layer order kept inside its runs.** The background
	// is not in `order` and never can be, so it is laid at the bottom on its own.
	const laid: Segment[] = [
		...(background ? [{ source: BACKGROUND, from: null }] : []),
		...(order ?? entries.map((entry) => ({ source: entry.name, from: null }))).filter((segment) =>
			drawn.some((entry) => entry.name === segment.source)
		)
	];

	const cuts = new Map<string, number[][]>();
	for (const entry of drawn) {
		const mine = laid.filter((segment) => segment.source === entry.name).map((segment) => segment.from ?? null);
		cuts.set(
			entry.name,
			segmentRanges(
				mine,
				entry.style.layers.map((layer) => layer.id)
			)
		);
	}

	// Walked in stack order rather than per source, because that *is* the paint order.
	const taken = new Map<string, number>();
	// The background's labels, held back from its run at the bottom and laid over everything at the end.
	const lifted: LayerSpecification[] = [];
	for (const segment of laid) {
		const entry = drawn.find((candidate) => candidate.name === segment.source);
		if (!entry) continue;
		const index = taken.get(segment.source) ?? 0;
		taken.set(segment.source, index + 1);
		const [from, to] = cuts.get(segment.source)?.[index] ?? [0, 0];
		const renamed = renamer(entry.name, entry.style);

		for (const layer of entry.style.layers.slice(from, to)) {
			const placed = (
				prefix
					? ({
							...layer,
							id: `${entry.name}/${layer.id}`,
							// Each layer follows *its own* source, which is the half that a single-source
							// assumption also got wrong: every layer was pointed at the one key that survived.
							...('source' in layer ? { source: renamed(layer.source) } : {})
						} as LayerSpecification)
					: layer
			) as LayerSpecification;

			// The background is drawn but is not a row: it is a map control, not part of the stack.
			if (entry.name === BACKGROUND) {
				(onTop(layer) ? lifted : layers).push(placed);
				continue;
			}

			const closed = hiddenBy(layer.id, entry.hidden);
			rows.push({ id: placed.id, ownId: layer.id, source: entry.name, type: layer.type, hidden: closed });
			if (closed === null) layers.push(placed);
		}
	}
	layers.push(...lifted);

	return {
		style: {
			version: 8,
			...(glyphs ? { glyphs } : {}),
			...(sprite ? { sprite } : {}),
			sources,
			...(terrain ? { terrain } : {}),
			layers
		} as StyleSpecification,
		bases,
		rows
	};
}
