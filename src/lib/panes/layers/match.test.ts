import { describe, expect, it } from 'vitest';
import { readMatch, valuesOf, writeMatch } from './match';
import { check } from './properties';

describe('a number per value (#53)', () => {
	const widths = {
		field: 'kind',
		cases: [
			['primary', 3],
			['secondary', 2]
		] as [string, number][],
		fallback: 1
	};

	it('reads what it writes', () => {
		expect(writeMatch(widths)).toEqual(['match', ['get', 'kind'], 'primary', 3, 'secondary', 2, 1]);
		expect(readMatch(writeMatch(widths))).toEqual(widths);
	});

	it('writes an expression MapLibre accepts', () => {
		expect(check('line', 'line-width', writeMatch(widths))).toBeNull();
	});

	it('writes the fallback alone when there are no cases, and keeps the later of a repeated value', () => {
		expect(writeMatch({ field: 'kind', cases: [], fallback: 1 })).toBe(1);
		expect(
			writeMatch({
				field: 'kind',
				cases: [
					['a', 1],
					['a', 2]
				],
				fallback: 0
			})
		).toEqual(['match', ['get', 'kind'], 'a', 2, 0]);
	});

	it('reads nothing it did not write', () => {
		expect(readMatch(['match', ['get', 'kind'], ['a', 'b'], 3, 1])).toBeNull();
		expect(readMatch(['match', ['get', 'kind'], 'a', ['get', 'w'], 1])).toBeNull();
		expect(readMatch(['match', ['to-string', ['get', 'kind']], 'a', 3, 1])).toBeNull();
		expect(readMatch(['case', ['get', 'major'], 1.3, 0.6])).toBeNull();
	});

	it('offers a field’s values of one type, as match names them', () => {
		const words = {
			keys: [
				{
					key: 'kind',
					features: 9,
					more: false,
					values: [
						{ literal: "'primary'", count: 5 },
						{ literal: '0', count: 2 },
						{ literal: "'it\\'s'", count: 1 }
					]
				}
			],
			read: 'sampled' as const,
			scanning: false
		};
		expect(valuesOf(words, 'kind')).toEqual(['primary', "it's"]);
		expect(valuesOf(words, 'other')).toEqual([]);
	});
});
