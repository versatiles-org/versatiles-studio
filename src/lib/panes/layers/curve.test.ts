import { describe, expect, it } from 'vitest';
import { check } from './properties';
import { curveFrom, readCurve, writeCurve } from './curve';

describe('a curve over the zoom (#51)', () => {
	it('reads what it writes, linear and exponential', () => {
		for (const curve of [
			{
				base: 1,
				stops: [
					[5, 0.5],
					[12, 2]
				] as [number, number][]
			},
			{
				base: 1.5,
				stops: [
					[0, 1],
					[10, 4],
					[18, 12]
				] as [number, number][]
			}
		]) {
			expect(readCurve(writeCurve(curve))).toEqual(curve);
		}
	});

	it('writes an expression MapLibre accepts', () => {
		expect(
			check(
				'line',
				'line-width',
				writeCurve({
					base: 1.2,
					stops: [
						[5, 0.5],
						[12, 2]
					]
				})
			)
		).toBeNull();
	});

	it('sorts the stops by zoom, keeping the later of two at one zoom', () => {
		expect(
			writeCurve({
				base: 1,
				stops: [
					[12, 2],
					[5, 1],
					[12, 3]
				]
			})
		).toEqual(['interpolate', ['linear'], ['zoom'], 5, 1, 12, 3]);
	});

	// The contour width Studio writes is a `case`: not a curve, and it must survive opening the helper.
	it('reads nothing from an expression it did not write', () => {
		expect(readCurve(['case', ['get', 'major'], 1.3, 0.6])).toBeNull();
		expect(readCurve(['interpolate', ['linear'], ['get', 'height'], 0, 1, 10, 2])).toBeNull();
		expect(readCurve(['interpolate', ['linear'], ['zoom'], 5, ['get', 'w'], 10, 2])).toBeNull();
		expect(readCurve(['interpolate', ['cubic-bezier', 0, 0, 1, 1], ['zoom'], 5, 1])).toBeNull();
		expect(readCurve(2)).toBeNull();
	});

	it('starts from a single number as a flat line', () => {
		expect(curveFrom(2)).toEqual({
			base: 1,
			stops: [
				[8, 2],
				[14, 2]
			]
		});
	});
});
