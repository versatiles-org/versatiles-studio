import { describe, expect, it } from 'vitest';
import type { Face } from '../../ipc/commands';
import { matching } from '../../common/picker';
import { fontItems, missingFonts, styleName } from './fonts';

const face = (id: string, family: string, weight: number, italic = false, width = 'normal'): Face => ({
	id,
	family,
	weight,
	italic,
	width,
	own: false
});

const FACES = [
	face('noto_sans_bold', 'Noto Sans', 700),
	face('noto_sans_regular_italic', 'Noto Sans', 400, true),
	face('noto_sans_regular', 'Noto Sans', 400),
	face('fira_sans_condensed_light', 'Fira Sans', 300, false, 'condensed')
];

describe('the fonts on offer', () => {
	it('lists them by family, and names each by its style', () => {
		expect(fontItems(FACES).map((item) => [item.group, item.label, item.value])).toEqual([
			['Fira Sans', 'Condensed Light', 'fira_sans_condensed_light'],
			['Noto Sans', 'Regular', 'noto_sans_regular'],
			['Noto Sans', 'Bold', 'noto_sans_bold'],
			['Noto Sans', 'Regular Italic', 'noto_sans_regular_italic']
		]);
	});

	it('finds a face by its family and style together', () => {
		expect(matching(fontItems(FACES), 'noto sans bold').map((item) => item.value)).toEqual(['noto_sans_bold']);
	});

	it('names a width and a weight nobody has a word for', () => {
		expect(styleName(face('x', 'X', 450, false, 'extra-condensed'))).toBe('Extra Condensed 450');
	});
});

describe('the fonts that are missing', () => {
	it('names the ones Studio does not have', () => {
		expect(missingFonts(['noto_sans_bold'], FACES)).toEqual([]);
		expect(missingFonts(['noto_sans_bold', 'comic_sans_ms'], FACES)).toEqual(['comic_sans_ms']);
	});

	it('says nothing before the fonts are known, or of an expression', () => {
		expect(missingFonts(['comic_sans_ms'], null)).toEqual([]);
		expect(missingFonts(['step', ['zoom'], ['literal', ['a']], 9, ['literal', ['b']]], FACES)).toEqual([]);
	});
});
