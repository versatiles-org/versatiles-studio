/**
 * What the font helper offers, and which fonts a value names that Studio does not have (#58).
 */

import { isExpression } from '@maplibre/maplibre-gl-style-spec';
import type { PickerItem } from '../../common/picker';
import type { Face } from '../../ipc/commands';

const WEIGHTS: Record<number, string> = {
	100: 'Thin',
	200: 'ExtraLight',
	300: 'Light',
	400: 'Regular',
	500: 'Medium',
	600: 'SemiBold',
	700: 'Bold',
	800: 'ExtraBold',
	900: 'Black'
};

/** `extra-condensed` as a font names itself: `Extra Condensed`. */
const words = (width: string) =>
	width.replace(/(^|-)([a-z])/g, (_, dash, letter) => (dash && ' ') + letter.toUpperCase());

/** What a face is called within its family: `Condensed Bold Italic`. */
export const styleName = (face: Face): string =>
	[
		face.width === 'normal' ? '' : words(face.width),
		WEIGHTS[face.weight] ?? String(face.weight),
		face.italic ? 'Italic' : ''
	]
		.filter(Boolean)
		.join(' ');

/** The faces as the picker lists them: by family, upright before italic, light before bold. */
export function fontItems(faces: Face[]): PickerItem[] {
	const normalFirst = (face: Face) => (face.width === 'normal' ? '' : face.width);
	return [...faces]
		.sort(
			(a, b) =>
				a.family.localeCompare(b.family) ||
				normalFirst(a).localeCompare(normalFirst(b)) ||
				Number(a.italic) - Number(b.italic) ||
				a.weight - b.weight
		)
		.map((face) => ({
			value: face.id,
			label: styleName(face),
			// The family too, so that typing "noto bold" or a part of either finds it.
			description: `${face.family} ${styleName(face)} - ${face.id}`,
			group: face.family
		}));
}

/**
 * The fonts a written `text-font` names that are not there.
 *
 * None while the faces are not known yet, and none for an expression: which of its strings are fonts is
 * not something to guess at.
 */
export function missingFonts(value: unknown, faces: Face[] | null): string[] {
	if (faces === null || !Array.isArray(value) || isExpression(value)) return [];
	return value.filter((name): name is string => typeof name === 'string' && !faces.some((face) => face.id === name));
}
