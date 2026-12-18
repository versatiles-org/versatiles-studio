/**
 * What the expression helper offers and how it writes it into the text (#55): MapLibre's operators,
 * a source's property names and values, each inserted at the caret.
 *
 * **The spec's own list.** Every operator, its group and its doc come from the style spec's reference,
 * so an operator MapLibre adds appears here with the version that brings it - none is written out.
 *
 * **Valid for the property first, the rest after.** An operator whose result can be the property's
 * type is offered under its group; one that cannot - `zoom` for a colour - is still offered, under
 * "Inside another expression", because that is where it is written: `["interpolate", …, ["zoom"], …]`.
 * Hiding it would leave the curves unwritable from the helper.
 *
 * **Text, not a builder** (Q37): what is picked is written into the text at the caret, and the text is
 * what is checked and drawn.
 */

import { expression_name } from '@maplibre/maplibre-gl-style-spec/src/reference/v8.json';
import type { PropertyValues } from '../../ipc/commands';
import type { Vocabulary } from '../../state/vocabulary.svelte';
import type { Definition } from './properties';

interface Reference {
	doc: string;
	group: string;
	syntax: { overloads: { parameters: string[]; 'output-type': string | string[] }[] };
}

const REFERENCE = expression_name.values as unknown as Record<string, Reference>;

/** What a layer's features hold, as the helper offers it, and how to read more of it. */
export interface Words {
	/** The properties of the layer's features, commonest first. */
	keys: PropertyValues[];
	/** Whether the values were read: see `vocabulary.svelte.ts`. */
	read: Vocabulary['read'];
	scanning: boolean;
	onScan?: () => void;
}

export interface Operator {
	name: string;
	/** The first sentence of the spec's doc, without its links. */
	doc: string;
}

export interface OperatorGroup {
	group: string;
	operators: Operator[];
}

/** Where the operators no result of which can be the property's type are offered. */
export const INSIDE = 'Inside another expression';

/** What a property of this type may be given: the spec's names for an expression's result. */
function wanted(def: Definition | 'filter'): string[] | null {
	if (def === 'filter') return ['boolean'];
	switch (def.type) {
		case 'color':
			return ['color'];
		case 'number':
			return ['number'];
		case 'string':
		case 'enum':
			return ['string'];
		case 'boolean':
			return ['boolean'];
		case 'formatted':
			return ['formatted', 'string'];
		case 'resolvedImage':
			return ['image', 'string'];
		case 'array':
			return ['array', `array<${String(def.value ?? 'T')}>`, 'array<T>', 'array<type>', 'array<type, length>'];
		default:
			return null;
	}
}

function gives(reference: Reference, types: string[] | null): boolean {
	if (types === null) return true;
	return reference.syntax.overloads.some(({ 'output-type': output }) =>
		(Array.isArray(output) ? output : [output]).some((each) => each === 'any' || each === 'T' || types.includes(each))
	);
}

/** Operators that are only valid in one property, and only offered there. */
const ONLY: Record<string, string> = { 'heatmap-density': 'heatmap-color', elevation: 'color-relief-color' };

/** The first sentence, its markdown links reduced to their text. */
function sentence(doc: string): string {
	const plain = doc.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ');
	const end = plain.search(/\.(\s|$)/);
	return end === -1 ? plain.trim() : plain.slice(0, end + 1).trim();
}

/** The operators by the spec's groups, those whose result can be the property's type first. */
export function operatorsFor(def: Definition | 'filter', key: string): OperatorGroup[] {
	const types = wanted(def);
	const groups = new Map<string, Operator[]>();
	const inside: Operator[] = [];
	for (const [name, reference] of Object.entries(REFERENCE)) {
		if (ONLY[name] !== undefined && ONLY[name] !== key) continue;
		const operator = { name, doc: sentence(reference.doc) };
		if (gives(reference, types)) groups.set(reference.group, [...(groups.get(reference.group) ?? []), operator]);
		else inside.push(operator);
	}
	const result = [...groups].map(([group, operators]) => ({ group, operators }));
	return inside.length > 0 ? [...result, { group: INSIDE, operators: inside }] : result;
}

/** What inserting an operator writes, and where in it the caret lands: inside, after the name. */
export function operatorPiece(name: string): { piece: string; caret: number } {
	const takes = REFERENCE[name]?.syntax.overloads.some(({ parameters }) => parameters.length > 0) ?? true;
	const head = `[${JSON.stringify(name)}`;
	return takes ? { piece: `${head}, ]`, caret: head.length + 2 } : { piece: `${head}]`, caret: head.length + 1 };
}

/** Reading a feature's property, as an expression writes it. */
export const propertyPiece = (key: string): string => JSON.stringify(['get', key]);

/**
 * A value the vocabulary lists, as JSON.
 *
 * The vocabulary is the pipeline's, whose expressions are CEL: a string comes quoted `'river'`, with
 * `\\` and `\'` escaped; numbers and booleans are written as JSON writes them.
 */
export function valuePiece(literal: string): string {
	if (literal.startsWith("'") && literal.endsWith("'") && literal.length >= 2) {
		return JSON.stringify(literal.slice(1, -1).replace(/\\(.)/g, '$1'));
	}
	return literal;
}

/**
 * The text with `piece` in place of the selection, and where the caret goes.
 *
 * **Commas where JSON needs them**: a piece written after a value gets one before it, and one before a
 * value gets one after it - so picking a property and then an operator writes a list, not two values
 * run together. Nothing is added after an opening bracket or a comma.
 */
export function insertAt(
	text: string,
	start: number,
	end: number,
	piece: string,
	caret = piece.length
): { text: string; caret: number } {
	const before = text.slice(0, start);
	const after = text.slice(end);
	const lead = /[\]"\d}el]\s*$/.test(before) ? ', ' : '';
	const trail = /^\s*["[\d{tfn-]/.test(after) ? ', ' : '';
	return { text: `${before}${lead}${piece}${trail}${after}`, caret: before.length + lead.length + caret };
}
