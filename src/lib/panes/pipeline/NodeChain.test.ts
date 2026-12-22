// @vitest-environment jsdom

/**
 * The eyes in the chain ([Q49]).
 *
 * **A bypass, not a cut.** The rule this replaced asked whether a node reached the pin, so
 * switching one node off darkened every node after it and one branch of a `from_stacked` darkened
 * its sibling. Both of those are what a rendered chain shows and a pure function cannot, which is
 * why this renders one.
 *
 * [Q49]: ../../../../docs/decisions.md
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/svelte';
import { fireEvent } from '@testing-library/dom';
import NodeChain from './NodeChain.svelte';
import type { FieldInfo, OperationInfo, VplNode, VplPipeline } from '../../ipc/commands';

/** A node with nothing but a name and somewhere to be. */
function node(name: string, sources: VplPipeline[] = []): VplNode {
	return {
		name,
		nameSpan: { start: 0, end: name.length },
		properties: [],
		sources,
		sourcesSpan: null,
		span: { start: 0, end: name.length }
	};
}

const pipeline = (nodes: VplNode[]): VplPipeline => ({ nodes, span: { start: 0, end: 1 } });

/** `from_stacked [ from_debug | raster_flatten, from_color ] | raster_overview` */
const stacked = pipeline([
	node('from_stacked', [pipeline([node('from_debug'), node('raster_flatten')]), pipeline([node('from_color')])]),
	node('raster_overview')
]);

const noop = () => {};

function chain(input: { pipeline: VplPipeline; disabled?: number[][]; enabled?: boolean; onToggle?: () => void }) {
	const onToggle = input.onToggle ?? vi.fn();
	render(NodeChain, {
		pipeline: input.pipeline,
		disabled: input.disabled ?? [],
		enabled: input.enabled ?? true,
		onToggle,
		onCommit: noop,
		onRemove: noop,
		onSet: noop,
		onRemoveNode: noop,
		onAddOperation: noop
	});
	return onToggle;
}

/** Whether that node's eye is on, read off the button it is drawn in. */
const isOn = (name: string) => screen.getByLabelText(`Switch off ${name}`, { exact: true }) !== null;
const isOff = (name: string) => screen.queryByLabelText(`Switch on ${name}`, { exact: true }) !== null;

afterEach(cleanup);

describe('what the eyes show', () => {
	it('is every node on, by default', () => {
		chain({ pipeline: pipeline([node('from_debug'), node('filter'), node('raster_flatten')]) });

		expect(isOn('from_debug')).toBe(true);
		expect(isOn('filter')).toBe(true);
		expect(isOn('raster_flatten')).toBe(true);
	});

	// **The whole difference from the pin.** The nodes after a switched-off one keep running: the
	// tiles skip it rather than stopping at it.
	it('leaves the nodes after a switched-off one running', () => {
		chain({
			pipeline: pipeline([node('from_debug'), node('filter'), node('raster_flatten')]),
			disabled: [[1]]
		});

		expect(isOn('from_debug')).toBe(true);
		expect(isOff('filter')).toBe(true);
		expect(isOn('raster_flatten')).toBe(true);
	});

	// The case a cut point could not express at all.
	it('leaves the other branch and everything after the composite running', () => {
		chain({ pipeline: stacked, disabled: [[0, 1, 0]] });

		expect(isOff('from_color')).toBe(true);
		expect(isOn('from_debug')).toBe(true);
		expect(isOn('raster_flatten')).toBe(true);
		expect(isOn('from_stacked')).toBe(true);
		expect(isOn('raster_overview')).toBe(true);
	});

	// The graph's own switch is the head node's eye, so an off graph reads as an off chain without
	// the chain having to be told twice.
	it('shows the head as off when the graph is off', () => {
		chain({ pipeline: pipeline([node('from_debug'), node('filter')]), enabled: false });

		expect(isOff('from_debug')).toBe(true);
		expect(isOn('filter')).toBe(true);
	});
});

describe('what a click does', () => {
	it('switches off the node it belongs to, and nothing else', () => {
		const onToggle = chain({ pipeline: pipeline([node('from_debug'), node('filter'), node('raster_flatten')]) });

		screen.getByLabelText('Switch off filter').click();

		expect(onToggle).toHaveBeenCalledTimes(1);
		expect(onToggle).toHaveBeenCalledWith([1], false);
	});

	it('switches one back on', () => {
		const onToggle = chain({
			pipeline: pipeline([node('from_debug'), node('filter')]),
			disabled: [[1]]
		});

		screen.getByLabelText('Switch on filter').click();

		expect(onToggle).toHaveBeenCalledWith([1], true);
	});

	it('sends the nested path for a node inside a branch', () => {
		const onToggle = chain({ pipeline: stacked });

		screen.getByLabelText('Switch off from_color').click();

		expect(onToggle).toHaveBeenCalledWith([0, 1, 0], false);
	});
});

describe('problems', () => {
	//  from_debug(0..10) | raster_flatten(13..27)
	const positioned = pipeline([
		{ ...node('from_debug'), nameSpan: { start: 0, end: 10 }, span: { start: 0, end: 10 } },
		{ ...node('raster_flatten'), nameSpan: { start: 13, end: 27 }, span: { start: 13, end: 27 } }
	]);

	it('marks the node a problem points at, with its message, and no other', () => {
		render(NodeChain, {
			pipeline: positioned,
			disabled: [],
			enabled: true,
			problems: [{ message: 'unknown parameter', span: { start: 13, end: 27 } }],
			onToggle: noop,
			onCommit: noop,
			onRemove: noop,
			onSet: noop,
			onRemoveNode: noop,
			onAddOperation: noop
		});
		const marks = screen.getAllByRole('img', { name: 'unknown parameter' });
		expect(marks).toHaveLength(1);
		expect(marks[0].closest('.node')?.textContent).toContain('raster_flatten');
	});
});

// -- branches and sources -------------------------------------------------------------

const sources = (branches: boolean, maxSources: number | null = null): FieldInfo => ({
	name: 'sources',
	doc: '',
	required: true,
	sources: true,
	branches,
	maxSources,
	control: { kind: 'text' },
	accepts: [],
	default: null
});
const operation = (
	name: string,
	kind: string,
	fields: FieldInfo[] = [],
	tiles: OperationInfo['tiles'] = null
): OperationInfo => ({
	name,
	kind,
	summary: '',
	details: '',
	fields,
	tiles
});
const OPERATIONS = [
	operation('vector_branch', 'transform', [sources(true, 2)]),
	operation('from_stacked', 'read', [sources(false)]),
	operation('from_debug', 'read'),
	operation('vector_repair', 'transform')
];

/** `from_debug | vector_branch [ vector_mask, vector_filter_layers ]` */
const branched = pipeline([
	node('from_debug'),
	node('vector_branch', [pipeline([node('vector_mask')]), pipeline([node('vector_filter_layers')])])
]);

function show(input: VplPipeline) {
	const spies = {
		onAddOperation: vi.fn(),
		onAddOperationBefore: vi.fn(),
		onAddSource: vi.fn(),
		onMoveSource: vi.fn(),
		onRemoveSource: vi.fn(),
		onCombine: vi.fn(),
		onKeepSource: vi.fn(),
		onInsertPipeline: vi.fn()
	};
	const { rerender } = render(NodeChain, {
		pipeline: input,
		disabled: [],
		enabled: true,
		operations: OPERATIONS,
		onToggle: noop,
		onCommit: noop,
		onRemove: noop,
		onSet: noop,
		onRemoveNode: noop,
		...spies
	});
	return { ...spies, rerender };
}

/** A slot of a box, by its name - `then`, `else`, `source 1`, or `another source`. */
const slot = (name: string) => screen.getByRole('region', { name });
/** A node's whole box, slots included. */
const box = (name: string) =>
	screen.getByLabelText(`Switch off ${name}`, { exact: true }).closest('.node') as HTMLElement;
/** Picks `operation` from the picker behind `button`. */
async function pick(button: HTMLElement, operation: string) {
	button.click();
	(await screen.findByRole('option', { name: operation })).click();
}
const span = (name: string) => ({ start: 0, end: name.length });

/** `from_debug | vector_branch [ vector_mask ]` - a `then`, and room for an `else`. */
const oneBranch = pipeline([node('from_debug'), node('vector_branch', [pipeline([node('vector_mask')])])]);

/**
 * **A node with sources is a box, and its sources are slots inside it.** Everything about the
 * sources - their operations, a new branch, a new source - is inside the box; the rail below it
 * only ever continues the chain the node is in.
 */
describe('a vector_branch', () => {
	// jsdom has no layout, so it has no `scrollIntoView` - the picker keeps the active row in view.
	beforeEach(() => {
		Element.prototype.scrollIntoView = () => {};
	});

	it('draws its branches inside its box, named then and else', () => {
		show(branched);
		expect(box('vector_branch').contains(slot('then'))).toBe(true);
		expect(box('vector_branch').contains(slot('else'))).toBe(true);
		expect(within(slot('then')).getByLabelText('Switch off vector_mask')).toBeTruthy();
		expect(within(slot('else')).getByLabelText('Switch off vector_filter_layers')).toBeTruthy();
	});

	it('keeps the chain’s own rail outside the box, after it', async () => {
		const { onAddOperation } = show(pipeline([...branched.nodes, node('vector_repair')]));
		const outside = screen
			.getAllByRole('button', { name: '+ operation…' })
			.filter((button) => !box('vector_branch').contains(button));
		// After from_debug, after vector_branch, after vector_repair.
		expect(outside).toHaveLength(3);
		await pick(outside[1], 'vector_repair');
		expect(onAddOperation).toHaveBeenCalledWith(span('vector_branch'), 'vector_repair');
	});

	// No "+ branch": `else` is always there, and filling it is what writes it.
	it('always shows else, empty meaning unchanged, and filling it adds the branch', async () => {
		const { onAddSource } = show(oneBranch);
		expect(slot('else').textContent).toContain('Unchanged: they pass through as they are.');
		await pick(within(slot('else')).getByRole('button', { name: '+ operation…' }), 'vector_repair');
		expect(onAddSource).toHaveBeenCalledWith(span('vector_branch'), 'vector_repair');
	});

	// VPL writes a branch by its position, and has no empty `then` to put before an `else`.
	it('fills then first, and has else wait for it', async () => {
		const { onAddSource } = show(pipeline([node('from_debug'), node('vector_branch')]));
		expect(within(slot('else')).queryByRole('button')).toBeNull();
		expect(slot('else').textContent).toContain('Add to then first.');
		await pick(within(slot('then')).getByRole('button', { name: '+ operation…' }), 'vector_repair');
		expect(onAddSource).toHaveBeenCalledWith(span('vector_branch'), 'vector_repair');
	});

	it('takes a transform at the start of a branch', async () => {
		const { onAddOperationBefore } = show(oneBranch);
		await pick(within(slot('then')).getByTestId('branch-start').querySelector('button')!, 'vector_repair');
		expect(onAddOperationBefore).toHaveBeenCalledWith(span('vector_mask'), 'vector_repair');
	});

	// A branch runs each tile on its own, so what reads other tiles is refused inside it, with
	// upstream's reason, even where the tiles fit it (versatiles-rs#324).
	it('offers inside a branch only what a branch can run', async () => {
		const refused = 'vector_overzoom is not per-tile';
		render(NodeChain, {
			pipeline: oneBranch,
			disabled: [],
			enabled: true,
			operations: [...OPERATIONS, operation('vector_overzoom', 'transform')],
			fits: [{ name: 'vector_overzoom', reason: null }],
			branchFits: [{ name: 'vector_overzoom', reason: refused }],
			onToggle: noop,
			onCommit: noop,
			onRemove: noop,
			onSet: noop,
			onRemoveNode: noop,
			onAddOperation: noop,
			onAddOperationBefore: noop,
			onAddSource: noop
		});
		const verdict = async (button: HTMLElement) => {
			button.click();
			const option = await screen.findByRole('option', { name: /vector_overzoom/ });
			const disabled = option.getAttribute('aria-disabled');
			button.click();
			return disabled;
		};
		const pickers = () => screen.getAllByRole('button', { name: '+ operation…' });
		const inside = pickers().filter((button) => box('vector_branch').contains(button));
		const outside = pickers().filter((button) => !box('vector_branch').contains(button));
		// The start of then, after vector_mask, and the empty else.
		expect(inside).toHaveLength(3);
		for (const button of inside) expect(await verdict(button)).toBe('true');
		for (const button of outside) expect(await verdict(button)).toBe('false');
	});

	it('nests: a branch inside a branch is a box inside the slot', () => {
		const inner = node('vector_branch', [pipeline([node('vector_mask')])]);
		show(pipeline([node('from_debug'), node('vector_branch', [pipeline([node('vector_repair')]), pipeline([inner])])]));
		const otherwise = screen.getAllByRole('region', { name: 'else' });
		// The outer else, and the inner one's, which is inside it.
		expect(otherwise).toHaveLength(2);
		expect(otherwise[0].contains(otherwise[1])).toBe(true);
	});
});

/** The same box for a composite, whose sources are not fixed: the next one is a slot of its own. */
describe('a from_stacked', () => {
	beforeEach(() => {
		Element.prototype.scrollIntoView = () => {};
	});

	it('draws its sources inside its box, and a slot for the next', () => {
		show(stacked);
		for (const name of ['source 1', 'source 2', 'another source']) {
			expect(box('from_stacked').contains(slot(name)), name).toBe(true);
		}
		expect(within(slot('source 1')).getByLabelText('Switch off raster_flatten')).toBeTruthy();
	});

	it('offers the next source from the reads', async () => {
		const { onAddSource } = show(stacked);
		within(slot('another source')).getByRole('button', { name: '+ source…' }).click();
		expect(await screen.findByRole('option', { name: 'from_debug' })).toBeTruthy();
		expect(screen.queryByRole('option', { name: 'vector_repair' }), 'a source has to read').toBeNull();
		screen.getByRole('option', { name: 'from_debug' }).click();
		expect(onAddSource).toHaveBeenCalledWith(span('from_stacked'), 'from_debug');
	});

	it('has no start rail in a source, which begins with its read', () => {
		show(stacked);
		expect(screen.queryAllByTestId('branch-start')).toHaveLength(0);
	});
});

/** A slot folds to one line: its chain by name, how many, and whether anything in it is wrong. */
describe('a folded slot', () => {
	it('folds to its operations by name, and opens again', async () => {
		show(branched);
		const toggle = within(slot('then')).getByRole('button', { expanded: true });
		await fireEvent.click(toggle);

		expect(within(slot('then')).queryByLabelText('Switch off vector_mask')).toBeNull();
		expect(slot('then').textContent).toContain('vector_mask');
		expect(toggle.getAttribute('aria-expanded')).toBe('false');
		// The other branch is left as it was.
		expect(within(slot('else')).getByLabelText('Switch off vector_filter_layers')).toBeTruthy();

		await fireEvent.click(toggle);
		expect(within(slot('then')).getByLabelText('Switch off vector_mask')).toBeTruthy();
	});

	// Folding must not hide a problem: the line says one is there.
	it('still says when something inside it is wrong', async () => {
		const then = { nodes: [node('vector_mask')], span: { start: 10, end: 30 } };
		render(NodeChain, {
			pipeline: pipeline([node('from_debug'), node('vector_branch', [then])]),
			disabled: [],
			enabled: true,
			operations: OPERATIONS,
			problems: [{ message: 'needs a geojson', span: { start: 12, end: 23 } }],
			onToggle: noop,
			onCommit: noop,
			onRemove: noop,
			onSet: noop,
			onRemoveNode: noop,
			onAddOperation: noop
		});
		await fireEvent.click(within(slot('then')).getByRole('button', { expanded: true }));
		expect(within(slot('then')).getByRole('img', { name: 'needs a geojson' })).toBeTruthy();
	});

	it('has nothing to fold while empty', () => {
		show(oneBranch);
		expect(slot('then').querySelector('.disclosure')).toBeTruthy();
		// Its only button is the one that fills it.
		expect(slot('else').querySelector('.disclosure')).toBeNull();
	});
});

/** The order of a composite's sources, which is what is on top, and taking one out. */
describe('putting sources in order', () => {
	const reading = (...names: string[]) => pipeline(names.map((name) => node(name)));
	const of = (name: string, ...sources: VplPipeline[]) => pipeline([node(name, sources)]);
	const [one, two, three] = [reading('from_debug', 'raster_flatten'), reading('from_color'), reading('from_h3')];
	const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

	it('moves a source up and down, as far as there is somewhere to go', async () => {
		const { onMoveSource } = show(of('from_stacked', one, two, three));
		expect(button('Move source 1 up').disabled).toBe(true);
		expect(button('Move source 3 down').disabled).toBe(true);

		await fireEvent.click(button('Move source 2 up'));
		await fireEvent.click(button('Move source 2 down'));
		expect(onMoveSource.mock.calls).toEqual([
			[span('from_stacked'), 1, 0],
			[span('from_stacked'), 1, 2]
		]);
	});

	it('removes a source, but not the only one', async () => {
		const { onRemoveSource, rerender } = show(of('from_stacked', one, two));
		await fireEvent.click(button('Remove source 2'));
		expect(onRemoveSource).toHaveBeenCalledWith(span('from_stacked'), 1);

		await rerender({ pipeline: of('from_stacked', one) });
		expect(button('Remove source 1').disabled).toBe(true);
	});

	// Its source would be left starting with something that does not read.
	it('has no × on the operation a source starts with', () => {
		show(of('from_stacked', one, two));
		expect(within(box('from_debug')).queryByRole('button', { name: 'Remove' })).toBeNull();
		expect(within(box('raster_flatten')).getByRole('button', { name: 'Remove' })).toBeTruthy();
	});

	it('says which is on top where one covers the others, and only there', async () => {
		const { rerender } = show(of('from_stacked', one, two));
		expect(slot('source 1').textContent).toContain('on top');
		expect(slot('source 2').textContent).not.toContain('on top');

		await rerender({ pipeline: of('from_stacked', one) });
		expect(slot('source 1').textContent, 'of what').not.toContain('on top');
	});

	it('says nothing is on top of a merge, whose sources are all kept', () => {
		render(NodeChain, {
			pipeline: of('from_merged_vector', one, two),
			disabled: [],
			enabled: true,
			operations: [operation('from_merged_vector', 'read', [sources(false)])],
			onToggle: noop,
			onCommit: noop,
			onRemove: noop,
			onSet: noop,
			onRemoveNode: noop,
			onAddOperation: noop,
			onMoveSource: noop,
			onRemoveSource: noop
		});
		expect(button('Move source 2 up')).toBeTruthy();
		expect(slot('source 1').textContent).not.toContain('on top');
	});

	// `then` and `else` are told apart by their order, and so is what they mean.
	it('leaves the branches of a vector_branch where they are', () => {
		show(branched);
		expect(screen.queryByRole('button', { name: /^Move/ })).toBeNull();
		expect(screen.queryByRole('button', { name: /^Remove (then|else)/ })).toBeNull();
		expect(within(box('vector_mask')).getByRole('button', { name: 'Remove' })).toBeTruthy();
	});

	it('keeps a source folded where it goes', async () => {
		const { rerender } = show(of('from_stacked', one, two));
		await fireEvent.click(within(slot('source 1')).getByRole('button', { expanded: true }));

		await rerender({ pipeline: of('from_stacked', two, one) });
		expect(within(slot('source 2')).getByRole('button', { expanded: false }).textContent).toContain('raster_flatten');
		expect(within(slot('source 1')).getByRole('button', { expanded: true })).toBeTruthy();
	});

	it('takes the keyboard along with the source, and back at the end', async () => {
		const { rerender } = show(of('from_stacked', one, two, three));
		button('Move source 3 up').focus();
		await fireEvent.click(button('Move source 3 up'));
		await rerender({ pipeline: of('from_stacked', one, three, two) });
		expect(document.activeElement).toBe(button('Move source 2 up'));

		await fireEvent.click(button('Move source 2 up'));
		await rerender({ pipeline: of('from_stacked', three, one, two) });
		expect(document.activeElement).toBe(button('Move source 1 down'));
	});

	it('leaves the focus alone after a click, which does not give it', async () => {
		const { rerender } = show(of('from_stacked', one, two));
		await fireEvent.click(button('Move source 2 up'));
		await rerender({ pipeline: of('from_stacked', two, one) });
		expect(document.activeElement).toBe(document.body);
	});
});

/** A chain becomes the first source of an operation picked from its rail, and the second is asked for. */
describe('combining with another source', () => {
	beforeEach(() => {
		Element.prototype.scrollIntoView = () => {};
	});
	const chain = pipeline([node('from_debug'), node('vector_repair')]);
	/** With its one source where it is in the text, so that a problem of the stack is not the source's too. */
	const read = { ...node('from_debug'), nameSpan: { start: 15, end: 25 }, span: { start: 15, end: 25 } };
	const half = pipeline([
		{ ...node('from_stacked', [pipeline([read])]), sourcesSpan: { start: 13, end: 27 }, span: { start: 0, end: 27 } },
		{ ...node('vector_repair'), nameSpan: { start: 30, end: 43 }, span: { start: 30, end: 43 } }
	]);
	const rail = (index: number) => screen.getAllByRole('button', { name: '+ operation…' })[index];
	const menu = () => screen.queryByRole('listbox', { name: '+ source…' });

	it('is offered after the steps, with what it does to the chain', async () => {
		const { onCombine, onAddOperation } = show(chain);
		rail(0).focus();
		rail(0).click();
		const list = await screen.findByRole('listbox');
		expect(list.textContent).toMatch(/vector_repair.*Combine with another source.*from_stacked/);
		expect(within(list).queryByRole('option', { name: 'from_debug' }), 'a plain read').toBeNull();
		const filter = screen.getByRole('textbox', { name: '+ operation…' });
		expect(document.activeElement, 'even with the focus on the button before').toBe(filter);
		await fireEvent.input(filter, { target: { value: 'combine' } });
		within(list).getByRole('option', { name: 'from_stacked' }).click();
		expect(onCombine).toHaveBeenCalledWith(span('from_debug'), 'from_stacked');
		expect(onAddOperation).not.toHaveBeenCalled();
	});

	it('refuses what cannot take these tiles, with the reason', async () => {
		const { rerender } = show(chain);
		await rerender({ fits: [{ name: 'from_stacked', reason: 'not these' }] });
		rail(0).click();
		const option = await screen.findByRole('option', { name: 'from_stacked' });
		expect(option.getAttribute('aria-disabled')).toBe('true');
		expect(screen.getByRole('listbox').textContent).not.toContain('Combine with another source');
	});

	// One source is an error, but not while the other is being chosen.
	it('asks for the second source at once, and marks the box only if there is none', async () => {
		const problems = [{ message: 'needs at least two sources', span: span('from_stacked') }];
		const { onAddSource, rerender } = show(chain);
		await pick(rail(0), 'from_stacked');
		expect(menu()).toBeNull();

		await rerender({ pipeline: half, problems });
		expect(menu()).toBeTruthy();
		expect(screen.queryByRole('img', { name: /two sources/ })).toBeNull();
		await fireEvent.keyDown(screen.getByRole('textbox', { name: '+ source…' }), { key: 'Escape' });
		expect(menu()).toBeNull();
		expect(screen.getByRole('img', { name: /two sources/ })).toBeTruthy();

		await pick(screen.getByRole('button', { name: '+ source…' }), 'from_debug');
		expect(onAddSource).toHaveBeenCalledWith(span('from_stacked'), 'from_debug');
	});

	it('asks nothing when a stack of one comes from elsewhere', async () => {
		const { rerender } = show(chain);
		await rerender({ pipeline: half });
		expect(menu()).toBeNull();
	});

	it('offers the pipelines there are before the reads', async () => {
		const { onInsertPipeline, onAddSource, rerender } = show(half);
		await rerender({ others: [{ id: 7, name: 'berlin' }] });
		const button = screen.getByRole('button', { name: '+ source…' });
		button.click();
		const list = await screen.findByRole('listbox');
		expect(list.textContent).toMatch(/Insert a pipeline.*VPL file….*berlin.*Read.*from_debug/);
		within(list).getByRole('option', { name: 'berlin' }).click();
		await pick(button, 'VPL file…');
		expect(onInsertPipeline.mock.calls).toEqual([
			[span('from_stacked'), 7],
			[span('from_stacked'), 'file']
		]);
		expect(onAddSource).not.toHaveBeenCalled();
	});

	it('does not mark the box while a file is being looked for, and does when there is none', async () => {
		const problems = [{ message: 'needs at least two sources', span: span('from_stacked') }];
		const { onInsertPipeline, rerender } = show(chain);
		let cancel = () => {};
		onInsertPipeline.mockReturnValue(new Promise<void>((resolve) => (cancel = resolve)));
		await pick(rail(0), 'from_stacked');
		await rerender({ pipeline: half, problems });
		(await screen.findByRole('option', { name: 'VPL file…' })).click();
		const mark = () => screen.queryByRole('img', { name: /two sources/ });
		expect(mark()).toBeNull();
		cancel();
		await vi.waitFor(() => expect(mark()).toBeTruthy());
	});

	it('keeps the only source alone, and only an only one', async () => {
		const { onKeepSource, rerender } = show(half);
		await fireEvent.click(screen.getByRole('button', { name: 'Keep source 1 alone' }));
		expect(onKeepSource).toHaveBeenCalledWith(span('from_stacked'));

		await rerender({ pipeline: stacked });
		expect(screen.queryByRole('button', { name: 'Keep source 1 alone' })).toBeNull();
	});

	it('is not offered in a branch, which reads nothing of its own', async () => {
		show(oneBranch);
		within(slot('then')).getAllByRole('button', { name: '+ operation…' })[1].click();
		expect(await screen.findByRole('option', { name: 'vector_repair' })).toBeTruthy();
		expect(screen.queryByRole('option', { name: 'from_stacked' })).toBeNull();
	});
});

/** `dem_contour` draws vector tiles from images, so one chain can hold both. */
describe('what fits where the tiles change', () => {
	const MIXED = [
		operation('from_dem', 'read'),
		operation('from_stacked', 'read', [sources(false)]),
		operation('from_merged_vector', 'read', [sources(false)], 'vector'),
		operation('dem_contour', 'transform', [], 'raster'),
		operation('dem_overscale', 'transform', [], 'raster'),
		operation('vector_repair', 'transform', [], 'vector'),
		operation('filter', 'transform')
	];
	// What the build says, which is about its end: these are vector tiles.
	const fits = [
		{ name: 'dem_contour', reason: 'this source is mvt' },
		{ name: 'dem_overscale', reason: 'this source is mvt' },
		{ name: 'vector_repair', reason: null },
		{ name: 'filter', reason: null }
	];
	const draw = (
		pipeline: VplPipeline,
		disabled: number[][] = [],
		tiles: OperationInfo['tiles'] = 'vector',
		said = fits
	) =>
		render(NodeChain, {
			...{ pipeline, disabled, enabled: true, operations: MIXED, fits: said, tiles },
			...{ onToggle: noop, onCommit: noop, onRemove: noop, onSet: noop, onRemoveNode: noop, onAddOperation: noop }
		});

	/** What each `+ operation…` refuses, from the top. */
	async function refused(): Promise<string[][]> {
		const found: string[][] = [];
		for (const button of screen.getAllByRole('button', { name: '+ operation…' })) {
			button.click();
			const options = within(await screen.findByRole('listbox')).getAllByRole('option');
			const off = options.filter((option) => option.getAttribute('aria-disabled') === 'true');
			found.push(
				MIXED.map(({ name }) => name).filter((name) => off.some((option) => option.textContent?.includes(name)))
			);
			button.click();
			await vi.waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
		}
		return found;
	}
	const ELEVATION = ['vector_repair'];
	const LINES = ['dem_contour', 'dem_overscale'];
	beforeEach(() => {
		Element.prototype.scrollIntoView = () => {};
	});

	it('offers what works on images before the contours, and on vector tiles after them', async () => {
		draw(pipeline([node('from_dem'), node('filter'), node('dem_contour'), node('filter')]));
		expect(await refused()).toEqual([ELEVATION, ELEVATION, LINES, LINES]);
	});

	it('does so inside a source', async () => {
		const contours = pipeline([node('from_dem'), node('dem_contour')]);
		draw(pipeline([node('from_merged_vector', [contours])]));
		expect(await refused()).toEqual([ELEVATION, LINES, LINES]);
	});

	it('knows what comes out of a stack of images', async () => {
		draw(pipeline([node('from_stacked', [pipeline([node('from_dem')])]), node('dem_contour')]));
		expect(await refused()).toEqual([ELEVATION, ELEVATION, LINES]);
	});

	it('passes on the images where the contours are switched off', async () => {
		draw(pipeline([node('from_dem'), node('dem_contour')]), [[1]], 'raster', []);
		expect(await refused()).toEqual([ELEVATION, ELEVATION]);
	});
});

describe('a source that is folded', () => {
	it('stays folded when an operation is added before its node, or taken out again', async () => {
		const branch = node('from_stacked', [pipeline([node('from_debug')]), pipeline([node('from_color')])]);
		const props = { disabled: [], enabled: true, onToggle: noop, onCommit: noop, onRemove: noop, onSet: noop };
		const { rerender } = render(NodeChain, {
			pipeline: pipeline([node('filter'), branch]),
			...props,
			onRemoveNode: noop,
			onAddOperation: noop
		});
		const folds = () =>
			screen.getAllByRole('button', { expanded: false }).filter((button) => button.querySelector('.chevron')).length;
		const [first] = screen.getAllByRole('button', { expanded: true });
		await fireEvent.click(first);
		const folded = folds();
		await rerender({ pipeline: pipeline([node('filter'), node('raster_flatten'), branch]) });
		expect(folds()).toBe(folded);
		await rerender({ pipeline: pipeline([branch]) });
		expect(folds()).toBe(folded);
	});
});
