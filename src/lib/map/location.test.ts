import { describe, expect, it } from 'vitest';
import { degreeStep, LOCATION_WIDTHS, locationParts, locationText, readNumber } from './location';
import { parseQuery } from './search';

const BERLIN = { lng: 13.4, lat: 52.52 };

describe('a location as text', () => {
	it('is z/lng/lat, like a tile’s z/x/y', () => {
		expect(locationText(12.4, BERLIN)).toBe('12.4/13.40000/52.52000');
	});

	// The button at the end of the readout must not move while the pointer does.
	it('fits the room each number has, wherever it is', () => {
		for (const [zoom, lng, lat] of [
			[12.3, -179, -80],
			[-2, -180, -85.0511],
			[22, 180, 90]
		]) {
			locationParts(zoom, { lng, lat }).forEach((part, index) =>
				expect(part.length).toBeLessThanOrEqual(LOCATION_WIDTHS[index])
			);
		}
	});

	it('names a point on the next copy of the world by its own longitude', () => {
		expect(locationText(0, { lng: 190, lat: 0 })).toBe('0.0/-170.00000/0.00000');
		expect(locationText(0, { lng: -550, lat: 0 })).toBe('0.0/170.00000/0.00000');
	});
});

describe('a number typed into the readout', () => {
	it('is read with a comma or a real minus sign too, and nothing else is', () => {
		expect([' 12.5 ', '52,52', '\u22123', '.5', '+7'].map(readNumber)).toEqual([12.5, 52.52, -3, 0.5, 7]);
		expect(['', '-', 'abc', '0x10', '1e3', '1.2.3', 'Infinity'].map(readNumber)).toEqual(Array(7).fill(null));
	});

	it('is stepped by what can be seen at that zoom', () => {
		expect(degreeStep(0)).toBe(10);
		expect(degreeStep(12)).toBeCloseTo(0.001);
		expect(degreeStep(24)).toBe(1e-5);
	});
});

describe('pasted back into the search field', () => {
	it('goes to the same place and zoom', () => {
		for (const [zoom, lng, lat] of [
			[12.4, 13.4, 52.52],
			[1, 0, 0],
			[9.7, 151.2093, -33.8688],
			[14, -70.6, -33.9],
			[-0.5, -179, -80]
		]) {
			const found = parseQuery(locationText(zoom, { lng, lat }));
			expect(found.map((candidate) => candidate.target)).toEqual([{ kind: 'point', center: [lng, lat], zoom }]);
		}
	});
});
