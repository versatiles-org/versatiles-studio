/**
 * A layer's paint properties as a table: which there are, what each holds, and whether a value is one
 * MapLibre would draw (#49, Q75).
 *
 * **From the style spec, not from a list of ours.** `@maplibre/maplibre-gl-style-spec` describes every
 * property of every layer type - its type, default, range and documentation - so a property the spec
 * adds is in the table without a change here. A list kept in Studio would cover what someone thought of
 * and stop there, which is what #47's two controls would have been.
 *
 * **The cell is the written value**, as an argument is in the pipeline pane: a number, a colour, a word,
 * or an expression in JSON. Helpers for particular types sit beside it (#50-#55); none of them replaces
 * it, because the written form is what the style holds and what an expression can only be.
 */

import { Color, latest, validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import type { LayerSpecification } from 'maplibre-gl';
import type { Filled } from '../../map/style';

/** What the spec says about one property. Only the fields the table reads. */
export interface Definition {
	type: string;
	default?: unknown;
	doc?: string;
	units?: string;
	minimum?: number;
	maximum?: number;
	values?: Record<string, unknown> | unknown[];
	/** What an array holds: `number`, `string`… */
	value?: string;
	/** Whether an expression may compute it, and from what: `zoom`, `feature`… */
	expression?: { interpolated?: boolean; parameters?: string[] };
	/** `data-driven` where the value may differ from feature to feature. */
	'property-type'?: string;
}

/** One row: a property with a value, and whose value it is. */
export interface Row {
	key: string;
	value: unknown;
	/**
	 * `own` is an override someone set; `theme` is what the layer's style already says; `rule` is a value
	 * Studio fills in (Q78), with what it follows.
	 */
	from: 'own' | 'theme' | 'rule';
	follows?: string;
}

type Paint = Record<string, unknown>;

/** A change to a layer's own paint, layout or zoom range: each, when given, is all of that part. */
export interface Change {
	paint?: Paint;
	layout?: Paint;
	zoom?: Paint;
}

/**
 * Which of a layer's sets of properties: how it is painted, how it is laid out (Q76), or the zooms it is
 * drawn at - `minzoom` and `maxzoom`, which the spec has on the layer itself.
 */
export type Part = 'paint' | 'layout' | 'zoom';

const ZOOMS = ['minzoom', 'maxzoom'];

/**
 * `visibility` is a layout property, and the eye's ([Q64](../../../../docs/decisions.md)): a second
 * control for it in the table would be a second answer to "is this drawn".
 */
const EYE = 'visibility';

/** Every property of this part a layer of this type has, in the spec's own order. */
export function definitions(type: string, part: Part = 'paint'): Record<string, Definition> {
	if (part === 'zoom') {
		const layer = latest.layer as unknown as Record<string, Definition>;
		return Object.fromEntries(ZOOMS.map((key) => [key, layer[key]!]));
	}
	const all = ((latest as unknown as Record<string, unknown>)[`${part}_${type}`] ?? {}) as Record<string, Definition>;
	if (part === 'paint') return all;
	return Object.fromEntries(Object.entries(all).filter(([key]) => key !== EYE));
}

/**
 * The properties that have a value, the layer's own first where both have one.
 *
 * **A value a rule filled in is marked as one** (Q78): it sits in the style beside the theme's, and
 * showing it as the theme's would hide that it changes when the value it follows does.
 *
 * In the spec's order, which groups a property with its relatives - colour, opacity, width - rather than
 * scattering them alphabetically. A key the spec does not know (a typo carried in an old project) goes
 * last, so it can be seen and reset rather than silently dropped.
 */
export function rowsOf(
	type: string,
	spec: LayerSpecification | undefined,
	own: Paint | undefined,
	filled: Filled[] = [],
	part: Part = 'paint'
): Row[] {
	const layer = (spec ?? {}) as Record<string, unknown>;
	const theme = (
		part === 'zoom'
			? Object.fromEntries(ZOOMS.filter((key) => key in layer).map((key) => [key, layer[key]]))
			: (layer[part] ?? {})
	) as Paint;
	const mine = own ?? {};
	const known = Object.keys(definitions(type, part));
	const keys = [...known, ...Object.keys({ ...theme, ...mine }).filter((key) => !known.includes(key) && key !== EYE)];
	const rows: Row[] = [];
	for (const key of keys) {
		if (key in mine) rows.push({ key, value: mine[key], from: 'own' });
		else if (filled.some((each) => each.key === key)) {
			const { value, follows } = filled.find((each) => each.key === key)!;
			rows.push({ key, value, from: 'rule', follows });
		} else if (key in theme) rows.push({ key, value: theme[key], from: 'theme' });
	}
	return rows;
}

/** The properties that can still be added: those of the type with no value yet. */
export function addable(
	type: string,
	spec: LayerSpecification | undefined,
	own: Paint | undefined,
	part: Part = 'paint'
): string[] {
	const present = new Set(rowsOf(type, spec, own, [], part).map((row) => row.key));
	return Object.keys(definitions(type, part)).filter((key) => !present.has(key));
}

/**
 * Whether a cell's text is to be read as JSON rather than as a word.
 *
 * Most values are a colour or a word - `#336699`, `round`, `rgba(0,0,0,0.5)` - and asking for quotes
 * round each would be a chore that adds nothing. So text is JSON only when it looks like it: an array,
 * an object, a quoted string, a number, or one of JSON's three words.
 */
const looksLikeJson = (text: string) =>
	/^[[{"]/.test(text) || /^-?\.?\d/.test(text) || /^(true|false|null)$/.test(text);

/** What a cell's text means. Empty means no value of the layer's own, which falls back to the theme. */
export function read(text: string): { ok: true; value: unknown } | { ok: false; problem: string } {
	const trimmed = text.trim();
	if (trimmed === '') return { ok: true, value: undefined };
	if (!looksLikeJson(trimmed)) return { ok: true, value: trimmed };
	try {
		return { ok: true, value: JSON.parse(trimmed) };
	} catch {
		return { ok: false, problem: 'This is not valid JSON.' };
	}
}

/** A value as the cell shows it: a word bare, anything else as JSON. The inverse of `read`. */
export function write(value: unknown): string {
	if (value === undefined) return '';
	if (typeof value === 'string' && value.trim() === value && value !== '' && !looksLikeJson(value)) return value;
	return JSON.stringify(value);
}

/**
 * Which helper sits beside a property's field, by the spec's type and never by the property (Q75).
 *
 * `null` where the written value is all there is - for now, everything but the types below. Each
 * kind carries what it needs from the spec, so a property the spec adds gets the helper of its type
 * without a change here.
 */
export type Helper =
	| { kind: 'enum'; options: string[]; fallback?: string }
	| { kind: 'boolean'; fallback?: boolean }
	| { kind: 'color'; fallback?: string }
	/** A list of names, which only a label's fonts are (#58). */
	| { kind: 'font' }
	| {
			kind: 'number';
			minimum?: number;
			maximum?: number;
			byZoom: boolean;
			/** Whether it may be given per value of a feature property (#53). */
			byValue: boolean;
			units?: string;
			fallback?: number;
	  };

export function helperOf(def: Definition | undefined): Helper | null {
	if (!def) return null;
	if (def.type === 'enum' && def.values) {
		const options = Array.isArray(def.values) ? def.values.map(String) : Object.keys(def.values);
		return { kind: 'enum', options, fallback: typeof def.default === 'string' ? def.default : undefined };
	}
	if (def.type === 'color') {
		return { kind: 'color', fallback: typeof def.default === 'string' ? def.default : undefined };
	}
	if (def.type === 'number') {
		return {
			kind: 'number',
			minimum: def.minimum,
			maximum: def.maximum,
			// A curve only where the spec says the value may follow the zoom and be interpolated along it.
			byZoom: def.expression?.interpolated === true && (def.expression.parameters ?? []).includes('zoom'),
			byValue: (def.expression?.parameters ?? []).includes('feature'),
			units: def.units,
			fallback: typeof def.default === 'number' ? def.default : undefined
		};
	}
	if (def.type === 'array' && def.value === 'string') return { kind: 'font' };
	if (def.type === 'boolean') {
		return { kind: 'boolean', fallback: typeof def.default === 'boolean' ? def.default : undefined };
	}
	return null;
}

/**
 * A written colour as a colour well and an opacity can show it, or `null` if it is not one.
 *
 * **MapLibre's own parser**, so every spelling the map accepts - `red`, `#f008`, `hsl(…)` - opens the
 * helper on the colour it draws. `@versatiles/style`'s refuses names, which a theme may well use.
 */
export function colourOf(value: unknown): { hex: string; alpha: number } | null {
	if (typeof value !== 'string') return null;
	const color = Color.parse(value);
	if (!color) return null;
	// `toString` undoes the premultiplied alpha the parser stores: `rgba(255,0,0,0.5)`.
	const parts = /rgba\(([\d.]+),([\d.]+),([\d.]+),([\d.]+)\)/.exec(color.toString());
	if (!parts) return null;
	const hex = parts
		.slice(1, 4)
		.map((part) => Math.round(Number(part)).toString(16).padStart(2, '0'))
		.join('');
	return { hex: `#${hex}`, alpha: Number(parts[4]) };
}

/** A colour as the field writes it: hex when opaque, `rgba()` when not - the spelling a person reads. */
export function colourText(hex: string, alpha: number): string {
	if (alpha >= 1) return hex.toLowerCase();
	const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
	return `rgba(${r}, ${g}, ${b}, ${Math.round(alpha * 100) / 100})`;
}

/** The source a validated layer needs, by its type: none, imagery, elevation or vector tiles. */
function sourceFor(type: string): Record<string, unknown> | null {
	const tiles = ['x/{z}/{x}/{y}'];
	if (type === 'background') return null;
	if (type === 'raster') return { type: 'raster', tiles };
	if (type === 'hillshade' || type === 'color-relief') return { type: 'raster-dem', tiles };
	return { type: 'vector', tiles };
}

/**
 * Why MapLibre would refuse this value, or `null` if it would draw it.
 *
 * **The spec's own validator**, run over a style of one layer, so what it accepts is what the map
 * accepts - expressions included, checked against the property's type. Its messages name where in the
 * style the problem is; that prefix says nothing in a table that already shows the property, so it goes.
 */
export function check(type: string, key: string, value: unknown, part: Part = 'paint'): string | null {
	const source = sourceFor(type);
	const layer: Record<string, unknown> = { id: 'checked', type };
	if (part === 'zoom') layer[key] = value;
	else layer[part] = { [key]: value };
	if (source) layer.source = 's';
	if (source?.type === 'vector') layer['source-layer'] = 'l';
	const errors = validateStyleMin({
		version: 8,
		// A label needs fonts to be valid at all; where they come from is not what is being checked.
		glyphs: 'x/{fontstack}/{range}.pbf',
		sources: source ? { s: source } : {},
		layers: [layer]
	} as never);
	// MapLibre would take 8.5; a project keeps whole levels.
	if (errors.length === 0) return part === 'zoom' && !Number.isInteger(value) ? 'a whole number is expected' : null;
	return errors[0]!.message.replace(/^layers\[0\]\.[^:]*:\s*/, '');
}
