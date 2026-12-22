/**
 * Reading a map's glyph files and setting text with them (#62). What they look like is the browser
 * suite's to show; here is what is in them, and what is said to be missing.
 */

import { PbfWriter } from 'pbf';
import { describe, expect, it } from 'vitest';
import { coverAt, pointsIn, rangesIn, readGlyphs, scriptsIn, set, type Glyph } from './glyph-files';

/** A square of `side` pixels, or a space without one. */
const square = (id: number, side = 4): Glyph => ({
	id,
	bitmap: side ? new Uint8Array((side + 6) ** 2).fill(255) : undefined,
	width: side,
	height: side,
	left: 1,
	top: -10,
	advance: 6
});

function file(glyphs: Glyph[]): ArrayBuffer {
	const pbf = new PbfWriter();
	pbf.writeMessage(
		1,
		(_, stack) => {
			stack.writeStringField(1, 'Acme');
			for (const glyph of glyphs) {
				stack.writeMessage(
					3,
					(each, out) => {
						out.writeVarintField(1, each.id);
						if (each.bitmap) out.writeBytesField(2, each.bitmap);
						out.writeVarintField(3, each.width);
						out.writeVarintField(4, each.height);
						out.writeSVarintField(5, each.left);
						out.writeSVarintField(6, each.top);
						out.writeVarintField(7, each.advance);
					},
					glyph
				);
			}
		},
		null
	);
	return new Uint8Array(pbf.finish()).buffer;
}

describe('a glyph file', () => {
	it('is read as its characters, a space among them', () => {
		const read = readGlyphs(file([square(65), square(32, 0)]));
		expect([...read.keys()]).toEqual([65, 32]);
		expect(read.get(65)).toEqual(square(65));
		expect(read.get(32)?.bitmap).toBeUndefined();
	});

	// An empty table would say the font has no such characters.
	it('is refused when it is empty, damaged or something else', () => {
		expect(() => readGlyphs(file([]))).toThrow('holds no characters');
		expect(() => readGlyphs(new ArrayBuffer(0))).toThrow('holds no characters');
		expect(() => readGlyphs(file([{ ...square(65), width: 9 }]))).toThrow('damaged');
		expect(() => readGlyphs(new TextEncoder().encode('<!doctype html><p>Not found').buffer)).toThrow('no glyph file');
	});
});

describe('what a face covers', () => {
	it('is its blocks of sixteen', () => {
		expect(pointsIn('4,41-42')).toEqual([
			...Array.from({ length: 16 }, (_, index) => 0x40 + index),
			...Array.from({ length: 32 }, (_, index) => 0x410 + index)
		]);
		expect(pointsIn('')).toEqual([]);
	});

	it('is told as scripts, the commonest first, and not by one sign', () => {
		expect(scriptsIn(pointsIn('4-7,40-45'))).toEqual(['Cyrillic', 'Latin']);
		// U+2126, the ohm sign, is a Greek letter to Unicode.
		expect(scriptsIn(pointsIn('4-7,212'))).toEqual(['Latin']);
	});

	it('is listed as files, by what is in each', () => {
		expect(rangesIn(pointsIn('4-7,41,220'))).toEqual([
			{ start: 0, label: 'U+0000 - U+00FF: Latin' },
			{ start: 0x400, label: 'U+0400 - U+04FF: Cyrillic' },
			{ start: 0x2200, label: 'U+2200 - U+22FF: signs and symbols' }
		]);
	});
});

describe('a sample text', () => {
	const font = new Map([...'abc'].map((letter) => [letter.codePointAt(0)!, square(letter.codePointAt(0)!)]));
	font.set(32, square(32, 0));
	const glyphOf = (point: number) => font.get(point) ?? null;

	it('is set one after another, and broken at a space', () => {
		const { placed, lines } = set('ab abc', glyphOf, 20);
		expect(lines).toBe(2);
		expect(placed.map(({ x, line }) => [x, line])).toEqual([
			[0, 0],
			[6, 0],
			[12, 0],
			[0, 1],
			[6, 1],
			[12, 1]
		]);
	});

	it('breaks a word that no line is wide enough for', () => {
		expect(set('abcabc', glyphOf, 20).lines).toBe(2);
	});

	it('shows what is missing in its place, and names it once', () => {
		const { placed, missing } = set('a😀漢漢', glyphOf, 100);
		expect(missing).toEqual(['😀', '漢']);
		expect(placed.map(({ glyph }) => glyph === null)).toEqual([false, true, true, true]);
	});

	// Before its file has arrived, a character is not known to be missing.
	it('says nothing of what it does not know yet', () => {
		expect(set('a漢', () => undefined, 100)).toEqual({ placed: [], lines: 1, missing: [] });
	});
});

it('covers a glyph inside its outline and not outside', () => {
	const glyph = square(65);
	expect(coverAt(glyph, 5, 5, 1)).toBe(1);
	expect(coverAt(glyph, -5, 5, 1)).toBe(0);
});
