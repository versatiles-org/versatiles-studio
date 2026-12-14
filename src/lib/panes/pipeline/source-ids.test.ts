import { describe, expect, it } from 'vitest';
import { carryIds } from './source-ids';
import type { VplNode, VplPipeline } from '../../ipc/commands';

let at = 0;
/** A node somewhere else in the text each time, as it is after an edit before it. */
function node(name: string, sources: VplPipeline[] = []): VplNode {
	const span = { start: at, end: (at += name.length) };
	return { name, nameSpan: span, properties: [], sources, sourcesSpan: null, span };
}
const stacked = (...names: string[]) =>
	node(
		'from_stacked',
		names.map((name) => ({ nodes: [node(name)], span: { start: at, end: at } }))
	);

describe('carryIds', () => {
	const before = carryIds(undefined, stacked('a', 'b', 'c'));
	const [a, b, c] = before.ids;

	it('gives every source a key of its own', () => {
		expect(new Set(before.ids).size).toBe(3);
		expect(carryIds(undefined, stacked('a')).ids[0]).not.toBe(a);
	});

	it('follows sources that are moved, removed and added', () => {
		expect(carryIds(before, stacked('a', 'b', 'c')).ids).toEqual([a, b, c]);
		expect(carryIds(before, stacked('b', 'a', 'c')).ids).toEqual([b, a, c]);
		expect(carryIds(before, stacked('b', 'c')).ids).toEqual([b, c]);
		const more = carryIds(before, stacked('a', 'b', 'c', 'd')).ids;
		expect(more.slice(0, 3)).toEqual([a, b, c]);
		expect(before.ids).not.toContain(more[3]);
	});

	it('keeps a source that was edited in its place', () => {
		expect(carryIds(before, stacked('a', 'x', 'c')).ids).toEqual([a, b, c]);
	});

	it('leaves two that are alike where they are', () => {
		const twins = carryIds(undefined, stacked('a', 'a'));
		expect(carryIds(twins, stacked('a', 'a')).ids).toEqual(twins.ids);
	});
});
