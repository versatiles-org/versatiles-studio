/**
 * The optional background map, generated with `@versatiles/style`.
 *
 * Studio draws what a pipeline produces, which on its own floats over nothing - useful for judging
 * a filter, useless for judging whether a road is in the right place. A background gives the tiles
 * something to sit on.
 *
 * **Generated, not fetched.** `tiles.versatiles.org` hosts finished style JSONs, and using one would
 * have been fewer lines - but a hosted style also carries *its* sprite and glyph URLs, so every font
 * and icon would come over the network too. Building the style here lets the tiles come from
 * versatiles.org while the assets come from Studio's own embedded server, which already has them
 * (Q9). That is the difference between a background costing tiles and costing everything.
 *
 * **Off by default**, because G5 promises Studio works with no network once its assets are
 * installed. Choosing a background is the user asking for remote data, explicitly.
 *
 * Depending on `@versatiles/style` is not the thing [Q18](../../../docs/decisions.md) declined -
 * that was the *component* library. This is the style generator D1 and D8 already name as their
 * basis.
 */

import type { StyleSpecification } from 'maplibre-gl';
import { osm, satellite, type Palette, type TileSource } from '@versatiles/style';
import { localAssets, PUBLIC_BASE, tileset, withoutSlots } from './builders';
import { ON_TOP } from './style';
import { PURE } from '../styles/tokens';

/** Where the background's tiles come from. Only this is remote. */
const TILES = `${PUBLIC_BASE}/tiles/osm-vector/{z}/{x}/{y}`;

/**
 * versatiles.org's satellite imagery, as the TileJSON its server publishes - with absolute tile URLs.
 *
 * **Spelled out rather than fetched,** because the published one says `/tiles/satellite-raster/{z}/{x}/{y}`,
 * relative to its own host, and MapLibre resolves that against the *page*: every tile was a request
 * into Studio's webview. Inline it also costs no request, and the extent is the server's own.
 *
 * Here rather than in `builders.ts` since [S11.1](../../../docs/history.md): the background is the
 * only place Studio draws imagery under a vector overlay.
 */
export const IMAGERY: TileSource = {
	tilejson: '3.0.0',
	tiles: [`${PUBLIC_BASE}/tiles/satellite-raster/{z}/{x}/{y}`],
	bounds: [-180, -85.051129, 180, 85.051129],
	minzoom: 0,
	maxzoom: 19,
	attribution: "<a href='https://versatiles.org/sources/'>VersaTiles sources</a>"
};

export type BackgroundId =
	| 'none'
	| PlainId
	| 'positrino'
	| 'positrino-dark'
	| 'colorful'
	| 'muted'
	| 'colorful-dark'
	| 'satellite'
	| 'satellite-plain';

/**
 * The plain colours. Prefixed, because `gray` on its own is already one of `@versatiles/style`'s
 * palettes, and a stored id must not mean two things.
 */
type PlainId = 'plain-black' | 'plain-gray' | 'plain-white';

export interface Background {
	id: BackgroundId;
	/** What it says in the menu, and on the closed control, where its group is not named. */
	label: string;
	/** Grouping by what is drawn: one colour, a map, or imagery. */
	group: 'off' | 'plain' | 'map' | 'imagery';
}

/**
 * The choices, grouped by what a background *is*.
 *
 * **Quiet ones first**, among the maps: the order is the advice, since all of them are for data. A
 * background is what data sits on, so the default answer is one that stays out of its way - `positrino`, the library's Positron and Dark Matter, which are what data maps use
 * for exactly that reason. The colourful ones are for the other question, whether the data lines up with
 * the streets. A curated eight out of the library's twenty-four palettes: the rest are lookalikes of
 * other maps (`classic`, `googol`, …), near-duplicates (`natural`), nearly white (`protostar`), or busy
 * under data (`toner`'s yellow roads). Adding one is a line here.
 */
export const BACKGROUNDS: Background[] = [
	{ id: 'none', label: 'No background', group: 'off' },
	{ id: 'plain-white', label: 'White', group: 'plain' },
	{ id: 'plain-gray', label: 'Gray', group: 'plain' },
	{ id: 'plain-black', label: 'Black', group: 'plain' },
	{ id: 'positrino', label: 'Minimal light', group: 'map' },
	{ id: 'positrino-dark', label: 'Minimal dark', group: 'map' },
	{ id: 'muted', label: 'Muted', group: 'map' },
	{ id: 'colorful', label: 'Colorful', group: 'map' },
	{ id: 'colorful-dark', label: 'Colorful dark', group: 'map' },
	{ id: 'satellite', label: 'Satellite with map', group: 'imagery' },
	{ id: 'satellite-plain', label: 'Satellite only', group: 'imagery' }
];

/**
 * The plain backgrounds, and their colours.
 *
 * **Pure, not themed.** The map's own backdrop follows the window's theme, which is right for a
 * neutral surface and wrong for judging a colour: whether a raster's dark edge is black, or a
 * hillshade's mid-tone is grey, is a question asked against exactly black, grey or white. So these
 * never change with the theme - which is also why the layer carries no theme role.
 *
 * **Nothing to fetch**, unlike every other background: one `background` layer and no source, so
 * choosing one asks nothing of the network.
 */
const PLAIN: Record<PlainId, string> = {
	'plain-black': PURE.black,
	'plain-gray': PURE.gray,
	'plain-white': PURE.white
};

/** Whether a background is one plain colour, drawn here rather than fetched. */
export const isPlain = (id: BackgroundId): id is PlainId => id in PLAIN;

/**
 * Ids an earlier build stored, and what each became.
 *
 * They were v5's style names, kept as ids after v6 folded them into themes. The mapping is by
 * character rather than by name: `graybeard` drew a quiet grey map, which `positrino` now does
 * better than `gray`, its literal successor, whose water and parks all but vanish.
 */
const RENAMED: Record<string, BackgroundId> = {
	neutrino: 'muted',
	graybeard: 'positrino',
	shadow: 'positrino-dark',
	eclipse: 'colorful-dark'
};

/**
 * The background a stored value means, or `none` for one this build does not know.
 *
 * An old layout must not be able to open a window onto a background this version cannot build -
 * and one from before the renaming must not lose its background either.
 */
export function backgroundOf(value: unknown): BackgroundId {
	if (typeof value !== 'string') return 'none';
	const id = RENAMED[value] ?? value;
	return BACKGROUNDS.some((background) => background.id === id) ? (id as BackgroundId) : 'none';
}

/**
 * Builds the background style, or `null` for none.
 *
 * Assets come from Studio's own server, so only the tiles are fetched from the network.
 *
 * `labels` is the menu's switch: a background's names are what collide with the data's own, and
 * switching them off is the same answer for every background, so it is one setting rather than a
 * second copy of each.
 *
 * Async although every builder is synchronous now - v5's `satellite` resolved its raster TileJSON
 * first - so that callers keep the one shape they already handle.
 */
export async function buildBackground(
	id: BackgroundId,
	serverUrl: string,
	labels = true
): Promise<StyleSpecification | null> {
	if (id === 'none') return null;
	if (isPlain(id)) {
		return {
			version: 8,
			sources: {},
			layers: [{ id: 'background', type: 'background', paint: { 'background-color': PLAIN[id] } }]
		};
	}
	const urls = { base: PUBLIC_BASE, osm: tileset('shortbread', [TILES]), ...localAssets(serverUrl) };

	const build = (withLabels: boolean): StyleSpecification => {
		const layers = withLabels ? {} : { layers: { labels: false } };
		if (id === 'satellite' || id === 'satellite-plain') {
			const osmOverlay = id === 'satellite-plain' ? false : withLabels ? true : layers;
			return withoutSlots(satellite({ urls: { ...urls, satellite: IMAGERY }, osmOverlay }) as StyleSpecification);
		}
		return withoutSlots(osm({ theme: id as Palette, urls, ...layers }) as StyleSpecification);
	};

	if (!labels || !hasLabels(id)) return build(labels);
	return liftingLabels(build(true), build(false));
}

/**
 * The background with its labels marked to be drawn over the whole stack, not under it.
 *
 * **A name under the data is a name nobody can read.** The background is laid beneath everything,
 * which is right for its land and its roads and wrong for its labels: a source of building
 * footprints covers the street names, and the map turns unreadable exactly where there is data.
 *
 * **The labels are what the switch turns off**, found by building the background both ways and
 * taking the difference - so "the labels" means one thing for the switch and for this, and it is
 * `@versatiles/style`'s answer rather than a guess from the layer names. POIs, transit symbols and
 * one-way arrows are not labels by that answer, and they stay with the background.
 */
function liftingLabels(withLabels: StyleSpecification, without: StyleSpecification): StyleSpecification {
	const plain = new Set(without.layers.map((layer) => layer.id));
	return {
		...withLabels,
		layers: withLabels.layers.map((layer) =>
			plain.has(layer.id)
				? layer
				: ({ ...layer, metadata: { ...asObject(layer.metadata), [ON_TOP]: true } } as typeof layer)
		)
	};
}

const asObject = (value: unknown): Record<string, unknown> =>
	value && typeof value === 'object' ? (value as Record<string, unknown>) : {};

/** Whether a background draws labels the switch can turn off. */
export const hasLabels = (id: BackgroundId): boolean => id !== 'none' && id !== 'satellite-plain' && !isPlain(id);

/** The three colours a background is recognised by in its menu: the land, the water, a main road. */
export interface Swatch {
	land: string;
	water: string;
	road: string;
}

/**
 * What a background looks like, small - or `null` for none.
 *
 * **From the palette itself**, so a theme retuned upstream is a swatch retuned here. Imagery has no
 * palette; its three are tokens (`--swatch-imagery-*`), so they are CSS values rather than colours.
 */
export function swatchOf(id: BackgroundId): Swatch | null {
	if (id === 'none') return null;
	if (isPlain(id)) return { land: PLAIN[id], water: PLAIN[id], road: PLAIN[id] };
	if (id === 'satellite' || id === 'satellite-plain') {
		return {
			land: 'var(--swatch-imagery-land)',
			water: 'var(--swatch-imagery-water)',
			road: 'var(--swatch-imagery-road)'
		};
	}
	const colors = osm.colors(id);
	return { land: colors.land, water: colors.water, road: colors.roadMotorway };
}
