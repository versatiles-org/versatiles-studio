import { describe, expect, it } from 'vitest';
import { locationColumns, locationText } from './location';
import { parseQuery } from './search';

const BERLIN = { lng: 13.4, lat: 52.52 };

describe('a location as text', () => {
	it('is z/lng/lat, like a tile’s z/x/y', () => {
		expect(locationText(12.4, BERLIN)).toBe('12.4/13.40000/52.52000');
	});

	// The button at the end of the readout must not move while the pointer does.
	it('is equally wide wherever it is', () => {
		const line = (zoom: number, lng: number, lat: number) => locationColumns(zoom, { lng, lat }).join('/');
		expect(line(1, 0, 0)).toBe(' 1.0/   0.00000/  0.00000');
		expect(line(12.3, -179, -80)).toBe('12.3/-179.00000/-80.00000');
		expect(line(-2, -180, -85.0511)).toHaveLength(25);
		expect(line(22, 180, 90)).toHaveLength(25);
	});

	it('names a point on the next copy of the world by its own longitude', () => {
		expect(locationText(0, { lng: 190, lat: 0 })).toBe('0.0/-170.00000/0.00000');
		expect(locationText(0, { lng: -550, lat: 0 })).toBe('0.0/170.00000/0.00000');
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
