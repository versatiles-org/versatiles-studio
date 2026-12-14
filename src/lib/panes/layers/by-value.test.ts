import { describe, expect, it } from 'vitest';
import { createExpression, latest } from '@maplibre/maplibre-gl-style-spec';
import {
	boundaries,
	fromExpression,
	grounded,
	merge,
	moved,
	numericFields,
	resized,
	split,
	swatch,
	tally,
	toExpression,
	valueKey,
	valuesOf,
	type ByValue
} from './by-value';

const CLASSES: ByValue = {
	field: 'population',
	smooth: false,
	stops: [12, 100, 400],
	colours: ['#440154', '#21918c', '#fde725'],
	missing: 'transparent'
};

/** What MapLibre makes of a colour expression for one feature. */
function drawn(expression: unknown[], properties: Record<string, unknown>): string {
	const made = createExpression(expression, 'fill-color', latest.paint_fill['fill-color'] as never);
	if (made.result === 'error') throw new Error(made.value.map((error) => error.message).join());
	const colour = made.value.evaluate({ zoom: 5 } as never, { type: 'Polygon', properties } as never);
	return String(colour);
}

describe('the expression', () => {
	// Asked of MapLibre's own evaluator: what matters is what it draws, not how the array looks.
	it('gives a feature the colour of the class its value is in', () => {
		const expression = toExpression(CLASSES);
		const of = (population: unknown) => drawn(expression, { population });
		expect(of(12)).toBe(of(99));
		// Below the lowest value seen is the first class still: the rest of the world is drawn as well.
		expect(of(1)).toBe(of(12));
		expect(of(100)).toBe(of(399));
		expect(of(400)).toBe(of(1e9));
		expect(new Set([of(12), of(100), of(400)]).size).toBe(3);
	});

	it('blends from one colour to the next when it is smooth', () => {
		const expression = toExpression({ ...CLASSES, smooth: true });
		const of = (population: number) => drawn(expression, { population });
		expect(new Set([of(12), of(50), of(100), of(250), of(400)]).size).toBe(5);
	});

	// Without its own answer it would be an error, which MapLibre draws in the default: black.
	it('leaves out a feature without the value, or gives it a colour of its own', () => {
		for (const properties of [{}, { population: null }, { population: 'many' }]) {
			expect(drawn(toExpression(CLASSES), properties)).toBe(drawn(['to-color', 'transparent'], {}));
			expect(drawn(toExpression({ ...CLASSES, missing: '#808080' }), properties)).toBe(
				drawn(['to-color', '#808080'], {})
			);
		}
	});
});

describe('reading it back', () => {
	it('gives what was written', () => {
		expect(fromExpression(toExpression(CLASSES), 12)).toEqual(CLASSES);
		const smooth = { ...CLASSES, smooth: true, missing: '#808080' };
		expect(fromExpression(JSON.parse(JSON.stringify(toExpression(smooth))))).toEqual(smooth);
	});

	// `step` has no lower end, so it is the caller who knows it - or nobody, with nothing in view.
	it('takes the start of the first class from the values', () => {
		expect(fromExpression(toExpression(CLASSES))!.stops).toEqual([-Infinity, 100, 400]);
		expect(fromExpression(toExpression(CLASSES), 7)!.stops[0]).toBe(7);
		// The map looks at a city, where even the lowest is past the first boundary.
		expect(fromExpression(toExpression(CLASSES), 100)!.stops[0]).toBe(-Infinity);
	});

	// Showing half of somebody's expression would delete the other half on the next change.
	it('refuses every other expression', () => {
		const ours = toExpression(CLASSES) as unknown[];
		for (const other of [
			undefined,
			'#ff0000',
			['interpolate', ['linear'], ['zoom'], 0, '#ffffff', 10, '#000000'],
			['step', ['get', 'population'], '#ffffff', 10, '#000000'],
			['case', ['has', 'population'], ours[2], 'transparent'],
			['case', ours[1], ['step', ['get', 'population'], 'red', 10, 'blue'], 'transparent'],
			['case', ours[1], ['step', ['get', 'population'], '#ffffff'], 'transparent'],
			[
				'case',
				ours[1],
				['interpolate', ['exponential', 2], ['get', 'population'], 0, '#ffffff', 1, '#000000'],
				'transparent'
			],
			['case', ours[1], ours[2], ['get', 'colour']]
		]) {
			expect(fromExpression(other), JSON.stringify(other)).toBeNull();
		}
	});
});

describe('where the boundaries go', () => {
	const SKEWED = [1, 2, 3, 4, 5, 6, 7, 8, 9, 1000];

	it('puts as many features in each class, or as much of the range', () => {
		const counts = boundaries(SKEWED, 5, 'counts', false);
		expect(tally(SKEWED, counts)).toEqual([2, 2, 2, 2, 2]);
		const steps = boundaries(SKEWED, 5, 'steps', false);
		expect(tally(SKEWED, steps)).toEqual([9, 0, 0, 0, 1]);
	});

	it('runs a gradient from the lowest value to the highest', () => {
		for (const spacing of ['counts', 'steps'] as const) {
			const stops = boundaries(SKEWED, 4, spacing, true);
			expect([stops[0], stops.at(-1)]).toEqual([1, 1000]);
			expect(stops).toHaveLength(4);
		}
	});

	// A boundary that is there twice is refused by MapLibre, and with it the style.
	it('says one boundary once, where many values are the same', () => {
		expect(boundaries([0, 0, 0, 0, 0, 0, 0, 3, 8, 9], 5, 'counts', false)).toEqual([0, 8]);
		expect(boundaries([4, 4, 4], 5, 'steps', true)).toEqual([4]);
		expect(boundaries([], 5, 'counts', false)).toEqual([]);
	});

	it('rounds to what can be typed, for a wide range and a narrow one', () => {
		expect(boundaries([12, 5986], 5, 'steps', false)).toEqual([12, 1207, 2402, 3596, 4791]);
		expect(boundaries([0.1, 0.4], 3, 'steps', false)).toEqual([0.1, 0.2, 0.3]);
	});
});

describe('boundaries set by hand', () => {
	it('puts a moved one where it belongs, and takes none twice', () => {
		expect(moved([1, 3, 5, 7], 1, 6, false)).toEqual([1, 5, 6, 7]);
		expect(moved([1, 3, 5, 7], 1, 7, false)).toBeNull();
		expect(moved([1, 3, 5, 7], 0, 6, true)).toEqual([3, 5, 6, 7]);
	});

	// A published limit of 50, over a view that has nothing below 60. Sorted in with the start of the first
	// class it became that start, and 60 the limit.
	it('keeps a limit below every value in view', () => {
		expect(moved([60, 80, 200], 1, 50, false, 60)).toEqual([-Infinity, 50, 200]);
		expect(moved([-Infinity, 50, 200], 1, 100, false, 60)).toEqual([60, 100, 200]);
	});

	it('finds a gradient a lowest value, whatever is in view', () => {
		expect(grounded([4, 5, 9], 1)).toEqual([4, 5, 9]);
		expect(grounded([-Infinity, 5, 9], 1)).toEqual([1, 5, 9]);
		expect(grounded([-Infinity, 500, 600], 700)).toEqual([400, 500, 600]);
		expect(grounded([-Infinity, 100, 500])).toEqual([0, 100, 500]);
		expect(grounded([-Infinity, -3])).toEqual([-6, -3]);
	});

	it('splits the fullest class and leaves the others', () => {
		const values = [1, 2, 3, 4, 5, 6, 50, 100];
		expect(split(values, [1, 50])).toEqual({ stops: [1, 4, 50], at: 1 });
		expect(split(values, [1, 2])).toEqual({ stops: [1, 2, 5], at: 2 });
	});

	it('splits only where there is something to tell apart', () => {
		expect(split([0, 0, 0, 0, 7, 8], [0, 7])).toEqual({ stops: [0, 3.5, 7], at: 1 });
		expect(split([0, 0, 0, 0, 5, 7], [0, 7])).toEqual({ stops: [0, 5, 7], at: 1 });
		// Nothing in view at all: halfway is as good as anywhere.
		expect(split([], [-Infinity, 10, 20])).toEqual({ stops: [-Infinity, 10, 15, 20], at: 2 });
		expect(split([], [-Infinity, 10])).toBeNull();
	});

	it('merges the two emptiest neighbours, and leaves a gradient its ends', () => {
		expect(merge([1, 2, 3, 50, 100, 101, 102], [1, 50, 60, 100], false)).toEqual({ stops: [1, 50, 100], at: 2 });
		expect(merge([1, 2, 3, 4, 100], [1, 3, 100], true)).toEqual({ stops: [1, 100], at: 1 });
	});
});

describe('colours of one’s own', () => {
	it('stay when there is one more, which is blended where they differ most', () => {
		expect(resized(['#000000', '#101010', '#ffffff'], 4)).toEqual(['#000000', '#101010', '#888888', '#ffffff']);
	});

	it('lose the one most like its neighbour, and not an end', () => {
		expect(resized(['#000000', '#101010', '#ffffff'], 2)).toEqual(['#000000', '#ffffff']);
		expect(resized(['#000000', '#eeeeee', '#ffffff'], 2)).toEqual(['#000000', '#ffffff']);
	});
});

describe('the values', () => {
	const FEATURES = [{ name: 'a', population: 5 }, { name: 'b', population: null, area: 1.5 }, { population: 2 }];

	it('offers the properties that are numbers, and reads one in order', () => {
		expect(numericFields(FEATURES)).toEqual(['population', 'area']);
		expect(valuesOf(FEATURES, 'population')).toEqual([2, 5]);
	});
});

it('colours shapes and lines and points by a value, and not text or a ground', () => {
	expect(valueKey('fill')).toBe('fill-color');
	expect(valueKey('fill-extrusion')).toBe('fill-extrusion-color');
	expect(valueKey('symbol')).toBeNull();
	expect(valueKey('background')).toBeNull();
});

it('shows classes with edges between them, and a gradient without', () => {
	expect(swatch({ colours: ['#000000', '#ffffff'], smooth: false })).toContain('#000000 0% 50%');
	expect(swatch({ colours: ['#000000', '#ffffff'], smooth: true })).toBe('linear-gradient(to right, #000000, #ffffff)');
});
