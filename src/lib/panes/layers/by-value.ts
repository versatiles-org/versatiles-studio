/**
 * Colouring a layer by one of its values: a choropleth (#44, E6).
 *
 * **What is written is a MapLibre expression, and that is all there is.** `step` for classes,
 * `interpolate` for a smooth gradient, in the layer's own colour property. So the style draws the same
 * anywhere MapLibre runs, and the tiles only have to hold the value.
 *
 * **The boundaries are numbers, worked out here once.** MapLibre sees one feature at a time, so it
 * cannot know where a fifth of them ends; Studio reads the features in view and writes down what it
 * found. They stay what they are until someone asks again.
 *
 * **Read back by its exact shape.** [`fromExpression`] takes what [`toExpression`] wrote and nothing else: an
 * expression written by hand may say more than these controls can show, and showing half of it would
 * delete the rest on the next change.
 */

import type { Properties } from '../../map/features-in-view';

/** A layer's colour, decided by a value. */
export interface ByValue {
	/** The property the value is in. */
	field: string;
	/** Colours blend from stop to stop, rather than change at each. */
	smooth: boolean;
	/** Ascending. Where each class starts - the first at the lowest value - or where each colour is. */
	stops: number[];
	/** One per stop, as `#rrggbb`. */
	colours: string[];
	/** What a feature without the value gets. `transparent` leaves it out. */
	missing: string;
}

/** Where the boundaries go: as many features between each two, or as much of the range. */
export type Spacing = 'counts' | 'steps';

/**
 * The paint property a choropleth goes into, or `null` for a layer it makes no sense for.
 *
 * Not `symbol`: text in five colours is hard to read and harder to compare.
 */
export function valueKey(type: string): string | null {
	return ['fill', 'line', 'circle', 'fill-extrusion'].includes(type) ? `${type}-color` : null;
}

export function toExpression({ field, smooth, stops, colours, missing }: ByValue): unknown[] {
	const value = ['get', field];
	const scale = smooth
		? ['interpolate', ['linear'], value, ...stops.flatMap((stop, index) => [stop, colours[index]])]
		: // A class has no lower end in `step`: what is below the second boundary is the first colour.
			['step', value, colours[0], ...stops.slice(1).flatMap((stop, index) => [stop, colours[index + 1]])];
	// **Asked for first**, because a feature without the value - a cell the table has no row for - makes
	// the rest an error, and an error is drawn in the property's default: black.
	return ['case', ['==', ['typeof', value], 'number'], scale, missing];
}

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * The choropleth an expression is, or `null` when [`toExpression`] did not write it.
 *
 * `lowest` is where the first class starts. `step` does not say, so the caller does, from the values.
 */
export function fromExpression(expression: unknown, lowest = -Infinity): ByValue | null {
	if (!Array.isArray(expression) || expression[0] !== 'case' || expression.length !== 4) return null;
	const [, , scale, missing] = expression;
	if (!Array.isArray(scale)) return null;

	const smooth = scale[0] === 'interpolate';
	const get = scale[smooth ? 2 : 1];
	const field: unknown = Array.isArray(get) ? get[1] : null;
	if (typeof field !== 'string') return null;

	const pairs = scale.slice(3);
	const stops = pairs.filter((_, index) => index % 2 === 0) as number[];
	const colours = pairs.filter((_, index) => index % 2 === 1) as string[];
	if (!smooth) {
		stops.unshift(Math.min(lowest, stops[0]));
		colours.unshift(scale[2] as string);
	}

	const found = { field, smooth, stops, colours, missing } as ByValue;
	if (stops.length < 2 || stops.length !== colours.length) return null;
	if (!colours.every((colour) => typeof colour === 'string' && HEX.test(colour))) return null;
	if (typeof missing !== 'string' || (missing !== 'transparent' && !HEX.test(missing))) return null;
	// The one test that matters: written again, it is the same thing.
	return JSON.stringify(toExpression(found)) === JSON.stringify(expression) ? found : null;
}

/** The properties that hold a number in any of these features, in the order they are met. */
export function numericFields(features: readonly Properties[]): string[] {
	const found = new Set<string>();
	for (const properties of features) {
		for (const [key, value] of Object.entries(properties)) if (Number.isFinite(value)) found.add(key);
	}
	return [...found];
}

/** A property's numbers, ascending. */
export function valuesOf(features: readonly Properties[], field: string): number[] {
	return features
		.map((properties) => properties[field])
		.filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
		.sort((a, b) => a - b);
}

/**
 * Where the boundaries go for these values, ascending and no two alike.
 *
 * **There may be fewer than asked for.** Where half the cells are zero, the first two fifths both start
 * at zero - and a boundary that is there twice is one boundary.
 */
export function boundaries(values: readonly number[], count: number, spacing: Spacing, smooth: boolean): number[] {
	if (values.length === 0) return [];
	const lowest = values[0];
	const span = values[values.length - 1] - lowest;
	// About a thousandth of the range is finer than anyone reads off a map, and 1207 can be typed over where
	// 1206.8000000000002 cannot.
	const decimals = span > 0 ? Math.min(Math.max(Math.floor(-Math.log10(span / 1000)), 0), 12) : 0;
	// A gradient's last colour is at the highest value; a class's is where the last class starts.
	const parts = smooth ? count - 1 : count;
	const found = Array.from({ length: count }, (_, index) => {
		const share = index / parts;
		if (spacing === 'steps') return lowest + span * share;
		return values[Math.min(Math.floor(share * values.length), values.length - 1)];
	});
	return [...new Set(found.map((value) => Number(value.toFixed(decimals))))].sort((a, b) => a - b);
}

/** How many of the values are in each class. */
export function tally(values: readonly number[], stops: readonly number[]): number[] {
	const counts = stops.map(() => 0);
	for (const value of values) {
		let at = 0;
		while (at + 1 < stops.length && value >= stops[at + 1]) at++;
		counts[at]++;
	}
	return counts;
}

/** The colours as a CSS background, each class as wide as the next. */
export function swatch({ colours, smooth }: Pick<ByValue, 'colours' | 'smooth'>): string {
	const width = 100 / colours.length;
	const parts = smooth
		? colours
		: colours.map((colour, index) => `${colour} ${index * width}% ${(index + 1) * width}%`);
	return `linear-gradient(to right, ${parts.join(', ')})`;
}
