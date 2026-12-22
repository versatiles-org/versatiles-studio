/**
 * Reading and drawing the glyph files a map draws its labels from (#62).
 *
 * **The files, not the font.** A `.pbf` holds up to 256 characters as signed distance fields: small
 * greyscale pictures of how far each pixel is from the outline. What is drawn here is therefore what
 * the map has to work with, flaws of the conversion included.
 *
 * Reading follows MapLibre's own `parse_glyph_pbf.ts`, which it does not export.
 */

import { PbfReader } from 'pbf';

/** The font size every glyph is rendered at, in its own pixels. */
const EM = 24;
/** Pixels around each glyph's box that its picture has and its measures leave out. */
const BORDER = 3;
/** The value at the outline, and how much a pixel's distance changes it: a radius of 8, cut off at ¼. */
const EDGE = 191.25;
const PER_PIXEL = 255 / 8;

/** How tall a line is, and how far down its em box starts, in glyph pixels: room for Ấ above and ģ below. */
const LINE = 38;
const ABOVE = 6;
/** The box a missing character is shown as, and the room it takes. */
const HOLE = { left: 2, top: 6, width: 10, height: 18, advance: 14 };

/** How many characters a file holds. */
export const RANGE = 256;

export interface Glyph {
	id: number;
	/** Absent for a space. */
	bitmap?: Uint8Array;
	width: number;
	height: number;
	left: number;
	/** From the top of the em box, up. */
	top: number;
	advance: number;
}

/** The glyphs in a file, by code point. Throws for a file that is not one, or holds nothing. */
export function readGlyphs(data: ArrayBuffer): Map<number, Glyph> {
	const glyphs = new Map<number, Glyph>();
	try {
		new PbfReader(data).readFields((tag, _, pbf) => {
			if (tag === 1) pbf.readMessage(readStack, glyphs);
		}, null);
	} catch (error) {
		// The reader's own words are about bytes: "Unimplemented type: 4".
		throw new Error('it is damaged, or no glyph file', { cause: error });
	}
	if (glyphs.size === 0) throw new Error('it holds no characters');
	return glyphs;
}

function readStack(tag: number, glyphs: Map<number, Glyph>, pbf: PbfReader) {
	if (tag !== 3) return;
	const glyph = pbf.readMessage(readGlyph, { id: -1, width: 0, height: 0, left: 0, top: 0, advance: 0 } as Glyph);
	const pixels = (glyph.width + 2 * BORDER) * (glyph.height + 2 * BORDER);
	if (glyph.id < 0 || (glyph.bitmap?.length && glyph.bitmap.length !== pixels))
		throw new Error('a glyph of the wrong size');
	glyphs.set(glyph.id, glyph);
}

function readGlyph(tag: number, glyph: Glyph, pbf: PbfReader) {
	if (tag === 1) glyph.id = pbf.readVarint();
	else if (tag === 2) glyph.bitmap = pbf.readBytes();
	else if (tag === 3) glyph.width = pbf.readVarint();
	else if (tag === 4) glyph.height = pbf.readVarint();
	else if (tag === 5) glyph.left = pbf.readSVarint();
	else if (tag === 6) glyph.top = pbf.readSVarint();
	else if (tag === 7) glyph.advance = pbf.readVarint();
}

/** The code points in a face's blocks, which are of 16 each: `0,2-7,A-51`. */
export function pointsIn(blocks: string): number[] {
	return blocks
		.split(',')
		.filter(Boolean)
		.flatMap((part) => {
			const [from, to = from] = part.split('-').map((block) => parseInt(block, 16));
			return Array.from({ length: (to - from + 1) * 16 }, (_, index) => from * 16 + index);
		});
}

/** Those worth telling apart in a map's labels, by their ISO 15924 codes, which `\p{Script=…}` knows. */
const SCRIPTS =
	'Latn Cyrl Grek Arab Hebr Armn Geor Deva Beng Guru Gujr Orya Taml Telu Knda Mlym Sinh Thai Laoo Tibt Mymr Khmr Ethi Hira Kana Hang Hani Bopo Mong Thaa Syrc Nkoo Tfng Cher Cans Yiii Java Bali'.split(
		' '
	);
const scriptNames = new Intl.DisplayNames('en', { type: 'script' });

/**
 * The scripts among some characters, the commonest first.
 *
 * A handful is not a script: the Ω in a Latin font is the sign for ohm.
 */
export function scriptsIn(points: number[]): string[] {
	// Not in one call: a font has more characters than a function may have arguments.
	const text = points
		.filter((point) => point < 0xd800 || point > 0xdfff)
		.map((point) => String.fromCodePoint(point))
		.join('');
	return SCRIPTS.map((code) => ({ code, count: text.match(new RegExp(`\\p{Script=${code}}`, 'gu'))?.length ?? 0 }))
		.filter(({ count }) => count >= 10)
		.sort((a, b) => b.count - a.count)
		.map(({ code }) => scriptNames.of(code) ?? code);
}

export interface Range {
	/** Its first code point, which with `RANGE` names the file. */
	start: number;
	label: string;
}

/** `U+0416`. */
export const codeOf = (point: number) => `U+${point.toString(16).toUpperCase().padStart(4, '0')}`;

/** The files that have something in them, named by what that mostly is. */
export function rangesIn(points: number[]): Range[] {
	const files = new Map<number, number[]>();
	for (const point of points) {
		const start = point - (point % RANGE);
		files.set(start, [...(files.get(start) ?? []), point]);
	}
	return [...files].map(([start, some]) => ({
		start,
		label: `${codeOf(start)} - ${codeOf(start + RANGE - 1)}: ${scriptsIn(some)[0] ?? 'signs and symbols'}`
	}));
}

/** One character where it goes, in glyph pixels. */
export interface Placed {
	x: number;
	line: number;
	/** `null` for one the font does not have. */
	glyph: Glyph | null;
}

export interface Sample {
	placed: Placed[];
	lines: number;
	/** The characters the font does not have, each once. */
	missing: string[];
}

/**
 * Sets a text one glyph after another, breaking lines at spaces - and within a word that is wider than
 * a line.
 *
 * `glyphOf` answers `undefined` while it does not know yet: that takes no room and is not missing.
 */
export function set(text: string, glyphOf: (point: number) => Glyph | null | undefined, width: number): Sample {
	const placed: Placed[] = [];
	const missing = new Set<string>();
	let line = 0;
	let x = 0;
	for (const word of text.split(/(?<=\s)/u)) {
		const glyphs: (Glyph | null)[] = [];
		for (const character of word) {
			const glyph = glyphOf(character.codePointAt(0)!);
			// A space nobody can see the lack of.
			if (glyph === undefined || (glyph === null && /\s/u.test(character))) continue;
			if (glyph === null) missing.add(character);
			glyphs.push(glyph);
		}
		const advance = (glyph: Glyph | null) => glyph?.advance ?? HOLE.advance;
		// The space at its end may hang over.
		const seen = glyphs.reduce((sum, glyph) => sum + (glyph && !glyph.bitmap?.length ? 0 : advance(glyph)), 0);
		if (x > 0 && x + seen > width) [x, line] = [0, line + 1];
		for (const glyph of glyphs) {
			if (x > 0 && x + advance(glyph) > width && (glyph === null || glyph.bitmap?.length)) [x, line] = [0, line + 1];
			placed.push({ x, line, glyph });
			x += advance(glyph);
		}
	}
	return { placed, lines: line + 1, missing: [...missing] };
}

/** How tall `lines` are at a font size, in CSS pixels. */
export const heightOf = (lines: number, size: number) => Math.ceil((lines * LINE * size) / EM);

/**
 * How much of a glyph covers a point of its picture, 0 to 1. `scale` is how many pixels of the screen
 * one of its own is, which is how sharp the edge may be.
 */
export function coverAt(glyph: Glyph, x: number, y: number, scale: number): number {
	const width = glyph.width + 2 * BORDER;
	const height = glyph.height + 2 * BORDER;
	const at = (column: number, row: number) =>
		column < 0 || row < 0 || column >= width || row >= height ? 0 : glyph.bitmap![row * width + column];
	const [left, top] = [Math.floor(x), Math.floor(y)];
	const [dx, dy] = [x - left, y - top];
	const value =
		(at(left, top) * (1 - dx) + at(left + 1, top) * dx) * (1 - dy) +
		(at(left, top + 1) * (1 - dx) + at(left + 1, top + 1) * dx) * dy;
	return Math.min(1, Math.max(0, ((value - EDGE) / PER_PIXEL) * scale + 0.5));
}

/** Draws placed glyphs in `color`, and the missing ones as boxes in `lack`. */
export function paint(
	context: CanvasRenderingContext2D,
	placed: Placed[],
	{ size, ratio, color, lack }: { size: number; ratio: number; color: string; lack: string }
): void {
	const { width, height } = context.canvas;
	const scale = (size / EM) * ratio;
	const image = context.createImageData(width, height);
	for (const { x, line, glyph } of placed) {
		if (!glyph?.bitmap?.length) continue;
		// The corner of its picture, and every pixel of the screen under that.
		const left = (x + glyph.left - BORDER) * scale;
		const top = (line * LINE + ABOVE - glyph.top - BORDER) * scale;
		const right = Math.min(width, left + (glyph.width + 2 * BORDER) * scale);
		const bottom = Math.min(height, top + (glyph.height + 2 * BORDER) * scale);
		for (let row = Math.max(0, Math.floor(top)); row < bottom; row++) {
			for (let column = Math.max(0, Math.floor(left)); column < right; column++) {
				const cover = coverAt(glyph, (column + 0.5 - left) / scale - 0.5, (row + 0.5 - top) / scale - 0.5, scale);
				const index = (row * width + column) * 4 + 3;
				image.data[index] = Math.max(image.data[index], Math.round(cover * 255));
			}
		}
	}
	context.putImageData(image, 0, 0);
	// Coloured afterwards, so a colour may be written in any way CSS has.
	context.globalCompositeOperation = 'source-in';
	context.fillStyle = color;
	context.fillRect(0, 0, width, height);
	context.globalCompositeOperation = 'source-over';
	context.strokeStyle = lack;
	context.lineWidth = ratio;
	for (const { x, line, glyph } of placed) {
		if (glyph !== null) continue;
		const top = line * LINE + ABOVE + HOLE.top;
		context.strokeRect((x + HOLE.left) * scale, top * scale, HOLE.width * scale, HOLE.height * scale);
	}
}
