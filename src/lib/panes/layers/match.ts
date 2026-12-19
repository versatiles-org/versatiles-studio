/**
 * A number per value of a feature property, as the number helper's "By value" writes it (#53): a width
 * per road class, a radius per kind of place.
 *
 * **`match`, one shape, read and written** - as the curve is (`curve.ts`):
 * `["match", ["get", field], value, number, …, fallback]`, one plain value and one plain number per
 * case. Anything else is an expression this did not write, and it is left to the expression helper.
 *
 * **Values, not ranges.** The colour panel classes a number into ranges, because a choropleth's value is
 * a measurement (#44); a width by value follows a category - `primary`, `secondary` - which is what
 * `match` is for. A number field works too, value by value.
 */

import { valuePiece } from './operators';
import type { Words } from './operators';

export interface ByValue {
	field: string;
	/** The value of the field, and the number its features get. */
	cases: [value: string | number, output: number][];
	/** What every other feature gets. */
	fallback: number;
}

const isLabel = (value: unknown): value is string | number =>
	typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** The cases an expression is, or `null` if it is not one this could have written. */
export function readMatch(value: unknown): ByValue | null {
	if (!Array.isArray(value) || value[0] !== 'match') return null;
	const [, input, ...rest] = value as unknown[];
	if (!Array.isArray(input) || input.length !== 2 || input[0] !== 'get' || typeof input[1] !== 'string') return null;
	if (rest.length < 3 || rest.length % 2 !== 1) return null;
	const fallback = rest.at(-1);
	if (!isNumber(fallback)) return null;
	const cases: ByValue['cases'] = [];
	for (let at = 0; at < rest.length - 1; at += 2) {
		const [label, output] = [rest[at], rest[at + 1]];
		if (!isLabel(label) || !isNumber(output)) return null;
		cases.push([label, output]);
	}
	return { field: input[1], cases, fallback };
}

/**
 * The expression for the cases, or the fallback alone when there are none - `match` needs one.
 *
 * A value given twice keeps the later: MapLibre refuses a `match` whose labels repeat.
 */
export function writeMatch({ field, cases, fallback }: ByValue): unknown {
	const byLabel = new Map<string | number, number>();
	for (const [label, output] of cases) byLabel.set(label, output);
	if (byLabel.size === 0) return fallback;
	return ['match', ['get', field], ...[...byLabel].flat(), fallback];
}

/**
 * The values a field holds, commonest first, as `match` can name them.
 *
 * **One type**: `match` refuses labels of two, so only those of the commonest value's type - a field
 * that is mostly strings and once `0` offers the strings.
 */
export function valuesOf(words: Words, field: string): (string | number)[] {
	const values = (words.keys.find((each) => each.key === field)?.values ?? [])
		.map(({ literal }) => JSON.parse(valuePiece(literal)) as unknown)
		.filter(isLabel);
	const kind = typeof values[0];
	return values.filter((value) => typeof value === kind);
}
