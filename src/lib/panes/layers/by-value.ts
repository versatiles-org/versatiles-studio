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

import { sample } from '../../common/gradients';
import type { Properties } from '../../map/features-in-view';

/** A layer's colour, decided by a value. */
export interface ByValue {
	/** The property the value is in. */
	field: string;
	/** Colours blend from stop to stop, rather than change at each. */
	smooth: boolean;
	/**
	 * Ascending. Where each class starts, or where each colour is.
	 *
	 * The first class starts at the lowest value, which is only something to read: `step` draws whatever
	 * is below the second boundary in the first colour. It is `-Infinity` where nobody knows it.
	 */
	stops: number[];
	/** One per stop, as `#rrggbb`. */
	colours: string[];
	/** What a feature without the value gets. `transparent` leaves it out. */
	missing: string;
	/** Numbers that say there is no value: the -999 of many a table. */
	except?: number[];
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

export function toExpression({ field, smooth, stops, colours, missing, except = [] }: ByValue): unknown[] {
	const value = ['get', field];
	const scale = smooth
		? ['interpolate', ['linear'], value, ...stops.flatMap((stop, index) => [stop, colours[index]])]
		: // A class has no lower end in `step`: what is below the second boundary is the first colour.
			['step', value, colours[0], ...stops.slice(1).flatMap((stop, index) => [stop, colours[index + 1]])];
	// **Asked for first**, because a feature without the value - a cell the table has no row for - makes
	// the rest an error, and an error is drawn in the property's default: black.
	const number = ['==', ['typeof', value], 'number'];
	const known = except.length > 0 ? ['all', number, ['!', ['in', value, ['literal', except]]]] : number;
	return ['case', known, scale, missing];
}

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * The choropleth an expression is, or `null` when [`toExpression`] did not write it.
 *
 * `lowest` is where the first class starts. `step` does not say, so the caller does, from the values.
 */
export function fromExpression(expression: unknown, lowest = -Infinity): ByValue | null {
	if (!Array.isArray(expression) || expression[0] !== 'case' || expression.length !== 4) return null;
	const [, known, scale, missing] = expression;
	// As `toExpression` nests it; anything else there fails the comparison at the end.
	const except: unknown = known?.[0] === 'all' ? known[2]?.[1]?.[2]?.[1] : undefined;
	if (except !== undefined && !(Array.isArray(except) && except.every(Number.isFinite))) return null;
	if (!Array.isArray(scale)) return null;

	const smooth = scale[0] === 'interpolate';
	const get = scale[smooth ? 2 : 1];
	const field: unknown = Array.isArray(get) ? get[1] : null;
	if (typeof field !== 'string') return null;

	const pairs = scale.slice(3);
	const stops = pairs.filter((_, index) => index % 2 === 0) as number[];
	const colours = pairs.filter((_, index) => index % 2 === 1) as string[];
	if (!smooth) {
		// Not at the lowest value in view when that is past the first boundary: the class would end before
		// it starts, and two stops at one value are a gradient MapLibre refuses.
		stops.unshift(lowest < stops[0] ? lowest : -Infinity);
		colours.unshift(scale[2] as string);
	}

	const found = { field, smooth, stops, colours, missing, ...(except ? { except } : {}) } as ByValue;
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

/** The properties that hold no number, and what they hold: there to be seen, and not to be chosen. */
export function otherFields(features: readonly Properties[]): { name: string; holds: string }[] {
	const numeric = new Set(numericFields(features));
	const found = new Map<string, string>();
	for (const properties of features) {
		for (const [name, value] of Object.entries(properties)) {
			if (!numeric.has(name) && value !== null) found.set(name, typeof value === 'boolean' ? 'yes or no' : 'text');
		}
	}
	return [...found].map(([name, holds]) => ({ name, holds }));
}

/** Numbers that name something, or date it: `id`, `osm_id`, `cellId`, `AGS`, `year`. */
const NAMES = /(^|[^a-z])(id|fid|gid|uid|key|code|ags|rs|plz|zip|year|jahr)$|[a-z](Id|ID|Key|Code|Year)$/;

/**
 * The property to start with: the first that measures something, as far as its name and values tell.
 * One that is the same everywhere has nothing to show, and an id has no more and less.
 */
export function likelyField(features: readonly Properties[]): string {
	const fields = numericFields(features);
	const varies = fields.filter((field) => new Set(valuesOf(features, field)).size > 1);
	const measures = (field: string) => !NAMES.test(field) && !NAMES.test(field.toLowerCase());
	return varies.find(measures) ?? varies[0] ?? fields[0] ?? '';
}

/** A property's numbers, ascending, without those that say there is none. */
export function valuesOf(features: readonly Properties[], field: string, except: readonly number[] = []): number[] {
	return features
		.map((properties) => properties[field])
		.filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && !except.includes(value))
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
	// The ends are what the values are, to about a thousandth of the range: nobody reads more off a map.
	const decimals = span > 0 ? Math.min(Math.max(Math.floor(-Math.log10(span / 1000)), 0), 12) : 0;
	// A gradient's last colour is at the highest value; a class's is where the last class starts.
	const parts = smooth ? count - 1 : count;
	const found = Array.from({ length: count }, (_, index) => {
		const share = index / parts;
		if (spacing === 'steps') return lowest + span * share;
		return values[Math.min(Math.floor(share * values.length), values.length - 1)];
	});
	const exact = [...new Set(found)];
	return [
		...new Set(
			exact.map((value, index) => {
				if (index === 0 || (smooth && index === exact.length - 1)) return Number(value.toFixed(decimals));
				// **Between them, numbers fit for a legend**: 390000 and not 390654. A tenth of the way to the
				// nearest neighbour is as coarse as it gets, so few features change class and none of the
				// boundaries meet.
				const next = exact[index + 1] ?? values[values.length - 1];
				const room = Math.min(value - exact[index - 1], next > value ? next - value : Infinity);
				const unit = 10 ** Math.floor(Math.log10(room / 10));
				return Number((Math.round(value / unit) * unit).toPrecision(12));
			})
		)
	].sort((a, b) => a - b);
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

/**
 * The boundaries with one moved, or `null` when there is one at that value already.
 *
 * Sorted, so a boundary moved past its neighbour goes where it now belongs. **The first class's start is
 * not one of them**: it is the lowest value there is, and sorted in among the others, a limit of 50 over
 * values from 60 up would end up as that start - and not on the map at all.
 */
export function moved(
	stops: readonly number[],
	index: number,
	to: number,
	smooth: boolean,
	lowest = -Infinity
): number[] | null {
	const first = smooth ? 0 : 1;
	const others = stops.filter((_, at) => at >= first && at !== index);
	if (others.includes(to)) return null;
	const next = [...others, to].sort((a, b) => a - b);
	if (smooth) return next;
	return [[stops[0], lowest].find((start) => Number.isFinite(start) && start < next[0]) ?? -Infinity, ...next];
}

/**
 * The boundaries with a value for the first, which a gradient needs and classes do without.
 *
 * The lowest value - or, when that is past the second boundary, as far below it as the third is above.
 */
export function grounded(stops: readonly number[], lowest = Infinity): number[] {
	const [start, first, second] = stops;
	if (Number.isFinite(start)) return [...stops];
	if (lowest < first) return [lowest, ...stops.slice(1)];
	const below = first - (second === undefined ? Math.abs(first) || 1 : second - first);
	return [Number((first > 0 ? Math.max(below, 0) : below).toPrecision(12)), ...stops.slice(1)];
}

/**
 * One boundary more, in the middle of the fullest class that has a middle, and where it went.
 * The others stay. `null` when there is no value to put it at.
 */
export function split(values: readonly number[], stops: readonly number[]): { stops: number[]; at: number } | null {
	const counts = tally(values, stops);
	const fullest = stops.map((_, index) => index).sort((a, b) => counts[b] - counts[a]);
	for (const index of fullest) {
		const before = counts.slice(0, index).reduce((sum, each) => sum + each, 0);
		const inside = values.slice(before, before + counts[index]);
		const from = Math.max(stops[index], inside[0] ?? -Infinity);
		const to = stops[index + 1] ?? Infinity;
		// Half the features on either side - or, where half of them are the same, the next value up.
		const middle = inside[Math.floor(inside.length / 2)] > from ? inside[Math.floor(inside.length / 2)] : undefined;
		const found = middle ?? inside.find((value) => value > from) ?? (from + to) / 2;
		if (!Number.isFinite(found) || found <= from || found >= to) continue;
		return { stops: [...stops.slice(0, index + 1), found, ...stops.slice(index + 1)], at: index + 1 };
	}
	return null;
}

/**
 * One boundary less: the one between the two emptiest neighbours, and where it was.
 * The ends of a gradient stay, being what it runs between.
 */
export function merge(
	values: readonly number[],
	stops: readonly number[],
	smooth: boolean
): { stops: number[]; at: number } | null {
	const counts = tally(values, stops);
	const both = (at: number) => counts[at - 1] + counts[at];
	const [at] = stops
		.map((_, index) => index)
		.slice(1, smooth ? -1 : undefined)
		.sort((a, b) => both(a) - both(b));
	return at === undefined ? null : { stops: stops.filter((_, index) => index !== at), at };
}

/** One colour more, between two that are there: halfway from the one before `at` to the one at it. */
export function blended(colours: readonly string[], at: number): string[] {
	const [, between] = sample([colours[at - 1].slice(1), colours[at].slice(1)], 3);
	return [...colours.slice(0, at), `#${between}`, ...colours.slice(at)];
}

/**
 * Colours somebody chose, as many as there are to be - and as few of them touched as can be.
 *
 * One more is blended where two neighbours differ most; one less is the one most like its neighbour.
 * Sampling them again, as a gradient is, would change every colour but the two ends.
 */
export function resized(colours: readonly string[], count: number): string[] {
	let next = [...colours];
	const channel = (colour: string, at: number) => parseInt(colour.slice(1 + 2 * at, 3 + 2 * at), 16);
	const apart = (at: number) =>
		[0, 1, 2].reduce((sum, each) => sum + (channel(next[at], each) - channel(next[at - 1], each)) ** 2, 0);
	const byDifference = () =>
		next
			.map((_, index) => index)
			.slice(1)
			.sort((a, b) => apart(a) - apart(b));
	while (next.length < count) next = blended(next, byDifference().at(-1)!);
	while (next.length > count) {
		const [alike] = byDifference();
		const gone = alike === next.length - 1 ? alike - 1 : alike;
		next = next.filter((_, index) => index !== gone);
	}
	return next;
}

/** The colours as a CSS background, each class as wide as the next. */
export function swatch({ colours, smooth }: Pick<ByValue, 'colours' | 'smooth'>): string {
	const width = 100 / colours.length;
	const parts = smooth
		? colours
		: colours.map((colour, index) => `${colour} ${index * width}% ${(index + 1) * width}%`);
	return `linear-gradient(to right, ${parts.join(', ')})`;
}
