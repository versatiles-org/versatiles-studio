/**
 * A number that follows the zoom, as the number helper's curve edits it (#51).
 *
 * **One shape, read and written.** The curve writes `["interpolate", <kind>, ["zoom"], z, v, …]` with
 * plain numbers for stops, and reads back exactly that shape. Anything else - a `case`, a stop whose
 * value is itself an expression, an input other than the zoom - is an expression the curve did not
 * write, and it is left alone: the helper says so and changes nothing until someone chooses to replace
 * it. A curve that reads half an expression and writes back its own idea of it would lose the other half.
 */

export interface Curve {
	/** 1 is linear; anything else is the exponential base. */
	base: number;
	/** Zoom and value, ascending by zoom. */
	stops: [zoom: number, value: number][];
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** The curve an expression is, or `null` if it is not one the curve could have written. */
export function readCurve(value: unknown): Curve | null {
	if (!Array.isArray(value) || value[0] !== 'interpolate') return null;
	const [, kind, input, ...rest] = value as unknown[];
	if (!Array.isArray(input) || input.length !== 1 || input[0] !== 'zoom') return null;
	if (!Array.isArray(kind)) return null;
	let base: number;
	if (kind.length === 1 && kind[0] === 'linear') base = 1;
	else if (kind.length === 2 && kind[0] === 'exponential' && isNumber(kind[1])) base = kind[1];
	else return null;
	if (rest.length === 0 || rest.length % 2 !== 0 || !rest.every(isNumber)) return null;
	const stops: Curve['stops'] = [];
	for (let at = 0; at < rest.length; at += 2) stops.push([rest[at] as number, rest[at + 1] as number]);
	return { base, stops };
}

/**
 * The expression for a curve, its stops sorted by zoom.
 *
 * Sorted because MapLibre refuses stops out of order, and a person adding one at the end means "at this
 * zoom", not "after the others". Two stops at one zoom keep the later.
 */
export function writeCurve({ base, stops }: Curve): unknown[] {
	const byZoom = new Map<number, number>();
	for (const [zoom, value] of stops) byZoom.set(zoom, value);
	const sorted = [...byZoom].sort(([a], [b]) => a - b);
	return ['interpolate', base === 1 ? ['linear'] : ['exponential', base], ['zoom'], ...sorted.flat()];
}

/** Where a curve starts from a single number: the same value across the zooms a map is mostly read at. */
export function curveFrom(value: number): Curve {
	return {
		base: 1,
		stops: [
			[8, value],
			[14, value]
		]
	};
}
