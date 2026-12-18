import { describe, expect, it } from 'vitest';
import { definitions } from './properties';
import { INSIDE, insertAt, operatorPiece, operatorsFor, propertyPiece, valuePiece } from './operators';

const names = (groups: ReturnType<typeof operatorsFor>, group?: string) =>
	groups
		.filter((each) => (group === undefined ? each.group !== INSIDE : each.group === group))
		.flatMap((each) => each.operators.map(({ name }) => name));

describe('the operators offered (#55)', () => {
	it('offers a colour what can give a colour, and the rest for inside it', () => {
		const groups = operatorsFor(definitions('line')['line-color']!, 'line-color');
		expect(names(groups)).toEqual(expect.arrayContaining(['rgb', 'interpolate', 'match', 'case', 'get', 'to-color']));
		expect(names(groups)).not.toContain('zoom');
		expect(names(groups, INSIDE)).toEqual(expect.arrayContaining(['zoom', 'concat', '==']));
	});

	// `text-field` is a layout property (#54); its type is what matters here.
	it('offers a label the string operators', () => {
		const groups = operatorsFor({ type: 'formatted' }, 'text-field');
		expect(names(groups)).toEqual(expect.arrayContaining(['concat', 'format', 'get', 'upcase']));
		expect(names(groups)).not.toContain('rgb');
	});

	it('offers a filter what gives true or false', () => {
		const groups = operatorsFor('filter', 'filter');
		expect(names(groups)).toEqual(expect.arrayContaining(['==', 'all', 'any', '!', 'in', 'has', 'get']));
		expect(names(groups)).not.toContain('concat');
	});

	it('offers what only one property can read only there', () => {
		expect(names(operatorsFor(definitions('line')['line-color']!, 'line-color'), INSIDE)).not.toContain(
			'heatmap-density'
		);
		const heatmap = operatorsFor(definitions('heatmap')['heatmap-color']!, 'heatmap-color');
		expect(heatmap.flatMap((each) => each.operators.map(({ name }) => name))).toContain('heatmap-density');
	});

	it('says what each does in one sentence, without links', () => {
		const concat = operatorsFor('filter', 'filter')
			.flatMap((each) => each.operators)
			.find(({ name }) => name === 'concat')!;
		expect(concat.doc).toMatch(/^Returns a `string` consisting of the concatenation of the inputs\.$/);
	});
});

describe('writing at the caret (#55)', () => {
	it('writes an operator with the caret inside it, or closed when it takes nothing', () => {
		expect(operatorPiece('concat')).toEqual({ piece: '["concat", ]', caret: 11 });
		expect(operatorPiece('zoom')).toEqual({ piece: '["zoom"]', caret: 8 });
	});

	// The issue's own example: a label from the operator and the property, with only the suffix typed.
	it('writes a label from the operator and the property', () => {
		const concat = operatorPiece('concat');
		const first = insertAt('', 0, 0, concat.piece, concat.caret);
		expect(first).toEqual({ text: '["concat", ]', caret: 11 });
		const second = insertAt(first.text, first.caret, first.caret, propertyPiece('name'));
		expect(second.text).toBe('["concat", ["get","name"]]');
		expect(second.text.slice(second.caret)).toBe(']');
	});

	it('adds the comma a list needs, and none after an opening bracket', () => {
		expect(insertAt('["==", ["get","kind"]]', 21, 21, '"river"').text).toBe('["==", ["get","kind"], "river"]');
		expect(insertAt('["all", ]', 8, 8, '["has","x"]').text).toBe('["all", ["has","x"]]');
		expect(insertAt('["all", ["has","y"]]', 8, 8, '["has","x"]').text).toBe('["all", ["has","x"], ["has","y"]]');
	});

	it('replaces what is selected', () => {
		expect(insertAt('["get","a"]', 7, 10, '"b"').text).toBe('["get","b"]');
	});

	it('writes the vocabulary’s values as JSON', () => {
		expect(valuePiece("'river'")).toBe('"river"');
		expect(valuePiece("'it\\'s'")).toBe('"it\'s"');
		expect(valuePiece('12')).toBe('12');
		expect(valuePiece('true')).toBe('true');
	});
});
