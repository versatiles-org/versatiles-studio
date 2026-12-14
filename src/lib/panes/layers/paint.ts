/**
 * A layer's colour, and which paint property carries it (D3).
 *
 * Split out of the old `layer-tree.ts` when the tree became project-wide: what a row *shows* about
 * one layer outlived the grouping rules around it, which `panes/layers/tree.ts` answers now.
 */

import { Color } from '@versatiles/style';
import type { LayerSpecification } from 'maplibre-gl';
import { fromExpression, toExpression, type ByValue } from './by-value';

/**
 * The paint property that carries a layer's main colour.
 *
 * One per layer type, because that is how MapLibre names them - there is no generic `color`. A type
 * with no colour of its own (`raster`, `hillshade`) returns `null`, and the tree offers no swatch
 * rather than one that would do nothing.
 */
export function colourKey(type: string): string | null {
	switch (type) {
		case 'fill':
			return 'fill-color';
		case 'line':
			return 'line-color';
		case 'circle':
			return 'circle-color';
		case 'symbol':
			return 'text-color';
		case 'background':
			return 'background-color';
		case 'fill-extrusion':
			return 'fill-extrusion-color';
		default:
			return null;
	}
}

/**
 * A layer's current colour, or `null` when it has none this can edit.
 *
 * **Only a plain colour.** A paint property may be an expression - `["interpolate", …]` is how a
 * road changes width with zoom - and a swatch showing the first branch of one would be a lie, while
 * setting it would silently delete the rest. Those say so instead, and stay for the expression
 * editor.
 */
export function colourOf(layer: LayerSpecification, override: unknown): string | null {
	const value = paintedColour(layer, override);
	return typeof value === 'string' ? value : null;
}

/** Whether a layer's colour is an expression, which this cannot edit but must not hide. */
export function isExpression(layer: LayerSpecification, override: unknown): boolean {
	const value = paintedColour(layer, override);
	return value !== undefined && typeof value !== 'string';
}

/** A layer's colour as it stands, whatever it is: a colour, an expression, or nothing. */
export function paintedColour(layer: LayerSpecification, override: unknown): unknown {
	const key = colourKey(layer.type);
	if (!key) return undefined;
	return (
		(override as Record<string, unknown> | undefined)?.[key] ??
		(layer as { paint?: Record<string, unknown> }).paint?.[key]
	);
}

/**
 * A colour as a colour well understands it, `#rrggbb`, or `null` when it is not one.
 *
 * The themes write `rgb(…)` and the derived style `hsl(…)`, and a well handed either shows black.
 */
export function toHex(colour: string): string | null {
	try {
		return Color.parse(colour).asHex().slice(0, 7).toLowerCase();
	} catch {
		return null;
	}
}

/** How opaque a layer has to be for its colours to be told apart, and matched to the ones chosen. */
const LEGIBLE = 0.8;

/**
 * A layer's own paint with another colour: one, or one for each value.
 *
 * **Colours that mean something have to be seen as they are.** The derived style fills polygons at 35%,
 * so that layers show through each other - which is right for finding out what is there, and turns five
 * classes into five shades of nearly nothing. So a faint layer is made more opaque along with it, and
 * gets its own opacity back with a single colour.
 */
export function repaint(layer: LayerSpecification, held: unknown, next: string | ByValue): Record<string, unknown> {
	const own = { ...(held as Record<string, unknown> | undefined) };
	const key = colourKey(layer.type);
	if (!key) return own;
	const opacity = `${layer.type}-opacity`;

	if (typeof next === 'string') {
		if (fromExpression(own[key]) && own[opacity] === LEGIBLE) delete own[opacity];
		return { ...own, [key]: next };
	}
	const now = own[opacity] ?? (layer as { paint?: Record<string, unknown> }).paint?.[opacity];
	if (typeof now === 'number' && now < LEGIBLE) own[opacity] = LEGIBLE;
	return { ...own, [key]: toExpression(next) };
}
