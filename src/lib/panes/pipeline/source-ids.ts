/**
 * Which source is which, across an edit.
 *
 * The document says what the sources of an operation are, in order, and nothing else - so "source 2" is a
 * place. What the pane keeps about a source, that it is folded or has the focus, belongs to the source: one
 * moved up takes it along. So each source gets a key of its own, and after every edit the keys are handed
 * on by what is in the source.
 *
 * Read off the two documents rather than told by the button, so undo and the VPL tab are followed too. The
 * core does the same for the switches (`vpl/follow.rs`), which have to hold for what is not on screen.
 */

import type { VplNode, VplPipeline } from '../../ipc/commands';

/** The sources of one operation: a key for each, and what was in it when it was last seen. */
export interface SourceIds {
	ids: number[];
	contents: string[];
}

let next = 0;

/** What a chain says, without where in the text it says it. */
const contentOf = (chain: VplPipeline): string =>
	JSON.stringify(chain.nodes, (key, value) => (/span$/i.test(key) ? undefined : value));

/** Keys for `node`'s sources, kept from `before` where the source was there before. */
export const carryIds = (before: SourceIds | undefined, node: VplNode): SourceIds =>
	carry(before, node.sources.map(contentOf));

/** The nodes of a chain: a key for each, and the keys of its sources under it. */
export interface NodeIds extends SourceIds {
	sources: Map<number, SourceIds>;
}

/** Keys for the nodes of `chain`, so an operation added before one leaves it what it was. */
export function carryNodes(before: NodeIds | undefined, chain: VplPipeline): NodeIds {
	const nodes = carry(
		before,
		chain.nodes.map((node) => contentOf({ ...chain, nodes: [node] }))
	);
	const sources = nodes.ids.map((id, index) => [id, carryIds(before?.sources.get(id), chain.nodes[index])] as const);
	return { ...nodes, sources: new Map(sources) };
}

function carry(before: SourceIds | undefined, contents: string[]): SourceIds {
	const left = new Map((before?.ids ?? []).map((id, index) => [index, id]));
	const ids: (number | undefined)[] = contents.map(() => undefined);
	const take = (index: number, from: number) => {
		ids[index] = left.get(from);
		left.delete(from);
	};

	// The same in the same place first, so two sources that are alike do not change keys.
	contents.forEach((content, index) => {
		if (left.has(index) && before?.contents[index] === content) take(index, index);
	});
	contents.forEach((content, index) => {
		if (ids[index] !== undefined) return;
		const from = [...left.keys()].find((other) => before?.contents[other] === content);
		if (from !== undefined) take(index, from);
	});
	// What is left was edited, in its place.
	contents.forEach((_, index) => {
		if (ids[index] === undefined && left.has(index)) take(index, index);
	});
	return { ids: ids.map((id) => id ?? next++), contents };
}
