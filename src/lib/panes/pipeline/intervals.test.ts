import { describe, expect, it } from 'vitest';
import { describeIntervals, formatIntervals, parseIntervals, problemOf } from './intervals';

const parse = (text: string) => parseIntervals(text, 30);

describe('reading the written form', () => {
	it.each([
		['4:1000/1000, 9:500/1000 ,12: 100 / 500', '4:1000/1000,9:500/1000,12:100/500'],
		['100', '0:100'],
		['100/500,14:20', '0:100/500,14:20'],
		['12:10/50/100', '12:10/50/100'],
		['', '']
	])('reads %o the way upstream does', (text, meant) => {
		expect(formatIntervals(parse(text)!)).toBe(meant);
	});

	// Upstream's `bad_intervals_are_refused_with_a_reason`, but for nothing at all, which is the default.
	it.each([
		'12:',
		'12:0',
		'12:100/',
		'12:0.5',
		'12:-100',
		'31:100',
		'z12:100',
		'12:100:500',
		'12:100/250',
		'12:100/1000/500',
		'12:100,200',
		'12:100,9:500',
		'12:100,12:50'
	])('refuses %o', (text) => {
		expect(parse(text)).toBeNull();
	});
});

it('writes the entries in order, and the later of two at one zoom level', () => {
	const entry = (zoom: number, ...every: number[]) => ({ zoom, every });
	expect(formatIntervals([entry(12, 100), entry(9, 500, 1000), entry(12, 50)])).toBe('9:500/1000,12:50');
});

it('says what is wrong with a pair', () => {
	expect(problemOf({ zoom: 0, every: [100, 250] })).toMatch('250 is not a multiple of 100');
	expect(problemOf({ zoom: 0, every: [100, 1000, 500] })).toMatch('smallest');
	expect(problemOf({ zoom: 0, every: [100, 100] })).toBeNull();
});

it('says which zoom levels get which lines', () => {
	expect(describeIntervals(parse('4:1000,9:500/1000,10:200/1000')!, 'm')).toBe(
		'z4-8: 1000 m · z9: 500 m, major 1000 m · z10+: 200 m, major 1000 m'
	);
});
