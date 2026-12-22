// @vitest-environment jsdom

/**
 * What the Layers pane draws, and what it writes when a control is used.
 *
 * **Prop-driven, so no backend is stubbed.** The pane is handed the composed rows and what each
 * source is; every action goes back out as a call. That is the whole reason the tree and the
 * composition are pure - what is left here is the part only a render can answer.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { build } from '../../map/builders';
import LayersPane from './LayersPane.svelte';
import { toExpression } from './by-value';

const own = build('colorful', {}) as unknown as import('maplibre-gl').StyleSpecification;

const rowsOf = (source: string, hidden: (id: string) => string | null = () => null) =>
	own.layers.map((layer) => ({
		id: `${source}/${layer.id}`,
		ownId: layer.id,
		source,
		type: layer.type,
		hidden: hidden(layer.id)
	}));

function draw(over: Partial<Parameters<typeof render>[1]> = {}) {
	const actions = {
		setHidden: vi.fn(),
		setOverride: vi.fn(),
		previewPaint: vi.fn(),
		commitPaint: vi.fn(),
		colour: vi.fn(),
		select: vi.fn(),
		reorder: vi.fn()
	};
	render(LayersPane, {
		rows: rowsOf('osm'),
		sources: { osm: { graph: 1, hidden: [], overrides: {}, style: own } },
		actions,
		...(over as object)
	});
	return actions;
}

afterEach(cleanup);

describe('the stack it draws', () => {
	// The rows arrive bottom first, which is paint order; the pane reads top first, which is how the
	// Sources list reads and how a person thinks of a stack (S10.2).
	it('reads top of the map first, at every depth', async () => {
		const { container } = render(LayersPane, {
			rows: [...rowsOf('osm'), { id: 'data/cases', ownId: 'cases', source: 'data', type: 'fill', hidden: null }],
			sources: {
				osm: { graph: 1, hidden: [], overrides: {}, style: own },
				data: { graph: 2, hidden: [], overrides: {}, style: null }
			},
			actions: {
				setHidden: vi.fn(),
				setOverride: vi.fn(),
				previewPaint: vi.fn(),
				commitPaint: vi.fn(),
				colour: vi.fn(),
				select: vi.fn(),
				reorder: vi.fn()
			}
		});
		const labels = () => [...container.querySelectorAll('button.label')].map((button) => button.textContent?.trim());
		expect(labels()).toEqual(['data', 'osm']);

		await fireEvent.click(screen.getByRole('button', { name: 'Expand osm' }));
		// Labels are the last thing colorful paints and the background the first, so under osm the
		// categories read from Labels down to Background.
		expect(labels()[2]).toBe('Labels');
		expect(labels().at(-1)).toBe('Background');
	});

	it('starts collapsed: one row per source, with what is under it', () => {
		draw();
		expect(screen.getByText('osm')).toBeTruthy();
		expect(screen.getByText('253')).toBeTruthy();
		// Nothing below it until it is opened - 253 rows on sight is not a pane, it is a wall.
		expect(screen.queryByText('Labels')).toBeNull();
	});

	it('opens onto the categories rather than onto the layers', async () => {
		draw();
		await fireEvent.click(screen.getByRole('button', { name: 'Expand osm' }));

		expect(screen.getByText('Labels')).toBeTruthy();
		expect(screen.getByText('Roads & rails')).toBeTruthy();
		expect(screen.getByText('155')).toBeTruthy();
		// Still not the layers themselves.
		expect(screen.queryByText('label-place-city')).toBeNull();
	});

	// The gesture the design exists for, seen from the pane: one source, two rows, because its layers
	// are drawn in two places.
	it('shows a source drawn in two places as two rows', () => {
		const all = rowsOf('osm');
		const isLabel = (id: string) => ['label', 'marking', 'poi', 'symbol'].includes(id.split(/[-:.]/)[0]);
		draw({
			rows: [
				...all.filter((row) => !isLabel(row.ownId)),
				{ id: 'data/cases', ownId: 'cases', source: 'data', type: 'fill', hidden: null },
				...all.filter((row) => isLabel(row.ownId))
			],
			sources: {
				osm: { graph: 1, hidden: [], overrides: {}, style: own },
				data: { graph: 2, hidden: [], overrides: {}, style: null }
			}
		} as never);

		expect(screen.getAllByText('osm').length).toBe(2);
		expect(screen.getByText('205')).toBeTruthy();
		expect(screen.getByText('48')).toBeTruthy();
	});
});

describe('the eye', () => {
	it('writes the path it was pressed on, for the source that row belongs to', async () => {
		const actions = draw();
		await fireEvent.click(screen.getByRole('button', { name: 'Expand osm' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Hide Labels' }));

		expect(actions.setHidden).toHaveBeenCalledWith(1, 'Labels', true);
	});

	// Pressing an eye that is closed *above* the row opens the one that closed it: the row a person
	// is looking at is the row they mean, and there is nothing else this could do.
	it('opens the eye that closed a row, wherever that eye is', async () => {
		const actions = draw({
			sources: { osm: { graph: 1, hidden: ['Labels'], overrides: {}, style: own } }
		} as never);
		await fireEvent.click(screen.getByRole('button', { name: 'Expand osm' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Show Labels' }));

		expect(actions.setHidden).toHaveBeenCalledWith(1, 'Labels', false);
	});

	// An eye from before v7, under a category that no longer exists: shown closed where its layers
	// are now, and opened by removing the path as it is stored - which is the only one there is.
	it('opens an eye stored under a category that was folded into another', async () => {
		const actions = draw({
			sources: { osm: { graph: 1, hidden: ['Points of interest'], overrides: {}, style: own } }
		} as never);
		await fireEvent.click(screen.getByRole('button', { name: 'Expand osm' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Expand Labels' }));
		expect(screen.getByRole('button', { name: 'Hide Labels' })).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: 'Show poi' }));

		expect(actions.setHidden).toHaveBeenCalledWith(1, 'Points of interest', false);
	});

	// The eye on the source's own row hides everything it draws and leaves it built - the Sources
	// pane holds the switch that stops a build. Stored as the empty path, which is what the whole
	// source is called in the tree (S10.1).
	it('hides a whole source from its own row, and shows it again from any row under it', async () => {
		const closing = draw();
		await fireEvent.click(screen.getByRole('button', { name: 'Hide osm' }));
		expect(closing.setHidden).toHaveBeenCalledWith(1, '', true);
		cleanup();

		const opening = draw({ sources: { osm: { graph: 1, hidden: [''], overrides: {}, style: own } } } as never);
		expect(screen.getByRole('button', { name: 'Show osm' })).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: 'Expand osm' }));
		// Every category reads as closed by the eye above it, and pressing one opens that eye.
		await fireEvent.click(screen.getByRole('button', { name: 'Show Labels' }));
		expect(opening.setHidden).toHaveBeenCalledWith(1, '', false);
	});
});

describe('the nudges', () => {
	/** `osm` under a one-layer source, which is the arrangement the whole design is about. */
	const withData = {
		rows: [...rowsOf('osm'), { id: 'data/cases', ownId: 'cases', source: 'data', type: 'fill', hidden: null }],
		sources: {
			osm: { graph: 1, hidden: [], overrides: {}, style: own },
			data: { graph: 2, hidden: [], overrides: {}, style: null }
		}
	};

	// The headline gesture, as two clicks: open the source, send its labels up past the data.
	it('sends a category past the source above it', async () => {
		const actions = draw(withData as never);
		await fireEvent.click(screen.getByRole('button', { name: 'Expand osm' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Move Labels up' }));

		// The 48 label layers are the tail of colorful, and the gap above `data` is the end of the
		// stack - so this is exactly "draw the labels over everything".
		expect(actions.reorder).toHaveBeenCalledWith([205, 253], 254);
	});

	// A source's own layers keep the style's order, so the bottom category has nowhere below it and
	// says so rather than offering a move that would be refused.
	it('offers no move where the invariant forbids one', async () => {
		draw(withData as never);
		await fireEvent.click(screen.getByRole('button', { name: 'Expand osm' }));

		const disabled = (label: string) => (screen.getByLabelText(label) as HTMLButtonElement).disabled;
		expect(disabled('Move Background down')).toBe(true);
		expect(disabled('Move Labels down')).toBe(true);
	});

	// One source has nothing to interleave with, and its own order is not the user's to set.
	it('offers nothing at all with a single source', async () => {
		draw();
		await fireEvent.click(screen.getByRole('button', { name: 'Expand osm' }));

		const disabled = (label: string) => (screen.getByLabelText(label) as HTMLButtonElement).disabled;
		expect(disabled('Move Labels up')).toBe(true);
		expect(disabled('Move Labels down')).toBe(true);
	});
});

describe('the one selection', () => {
	it('selects a row’s source, so Pipeline and Style follow what was clicked', async () => {
		const actions = draw();
		await fireEvent.click(screen.getByRole('button', { name: 'osm' }));
		expect(actions.select).toHaveBeenCalledWith(1);
	});
});

describe('the filter box', () => {
	it('hides what does not match without regrouping what does', async () => {
		draw();
		await fireEvent.input(screen.getByLabelText('Filter layers'), { target: { value: 'roads' } });

		expect(screen.getByText('Roads & rails')).toBeTruthy();
		expect(screen.queryByText('Labels')).toBeNull();
		// The source above it survives, or the match would have nothing to hang from.
		expect(screen.getByText('osm')).toBeTruthy();
	});
});

describe('the colour of a layer', () => {
	const grid = {
		version: 8,
		sources: {},
		layers: [{ id: 'grid', type: 'fill', source: 's', 'source-layer': 'grid', paint: { 'fill-color': '#ff0000' } }]
	} as unknown as typeof own;
	const classes = toExpression({
		field: 'n',
		smooth: false,
		stops: [0, 5],
		colours: ['#000000', '#ffffff'],
		missing: 'transparent'
	});

	async function swatch(paint?: Record<string, unknown>) {
		const actions = draw({
			rows: [{ id: 'cells/grid', ownId: 'grid', source: 'cells', type: 'fill', hidden: null }],
			sources: { cells: { graph: 3, hidden: [], overrides: paint ? { grid: { paint } } : {}, style: grid } }
		} as never);
		// Filtering opens the groups down to the layer.
		await fireEvent.input(screen.getByRole('textbox', { name: 'Filter layers' }), { target: { value: 'grid' } });
		return { actions, button: screen.queryByRole('button', { name: 'Colour of grid' }) };
	}

	it('opens the panel beside it, for the layer as its own source knows it', async () => {
		const { actions, button } = await swatch();
		expect(button!.style.background).toBe('rgb(255, 0, 0)');
		await fireEvent.click(button!);
		expect(actions.colour).toHaveBeenCalledWith(3, 'cells', 'grid', button);
		expect(actions.setOverride).not.toHaveBeenCalled();
	});

	it('shows the colours of a layer coloured by a value', async () => {
		const { button } = await swatch({ 'fill-color': classes });
		expect(button!.getAttribute('style')).toContain('linear-gradient');
	});

	// The panel would show part of it, and replace all of it on the first change.
	it('offers no panel for an expression somebody wrote', async () => {
		const { button } = await swatch({ 'fill-color': ['get', 'colour'] });
		expect(button).toBeNull();
		expect(screen.getByText('ƒ')).toBeTruthy();
	});
});

// The filter is edited in the one expression editor, with the source's properties at hand (#55).
describe('the filter of a layer', () => {
	const grid = {
		version: 8,
		sources: {},
		layers: [{ id: 'grid', type: 'fill', source: 's', 'source-layer': 'grid', paint: {} }]
	} as unknown as typeof own;

	it('is written from the operators and the source’s properties, and applied after a pause', async () => {
		const vocabulary = vi.fn(() => ({
			layers: [
				{ layer: 'grid', keys: [{ key: 'n', features: 4, more: false, values: [{ literal: '5', count: 4 }] }] },
				{ layer: 'other', keys: [{ key: 'elsewhere', features: 9, more: false, values: [] }] }
			],
			read: 'sampled' as const,
			scanning: false
		}));
		const actions = draw({
			rows: [{ id: 'cells/grid', ownId: 'grid', source: 'cells', type: 'fill', hidden: null }],
			sources: { cells: { graph: 3, hidden: [], overrides: {}, style: grid } },
			vocabulary
		} as never);
		await fireEvent.input(screen.getByRole('textbox', { name: 'Filter layers' }), { target: { value: 'grid' } });
		await fireEvent.click(screen.getByRole('button', { name: /^Filter for grid/ }));
		expect(vocabulary).toHaveBeenCalledWith(3, 'cells');

		const into = (what: string) => screen.getByLabelText(`Insert ${what} into Filter expression for grid`);
		// Only the layer's own source layer: `elsewhere` is another layer's.
		expect([...(into('a property') as HTMLSelectElement).options].map((option) => option.value)).toEqual(['', 'n']);
		await fireEvent.change(into('an operator'), { target: { value: '==' } });
		await fireEvent.change(into('a property'), { target: { value: 'n' } });
		await fireEvent.change(into('a value of n'), { target: { value: '5' } });
		expect((screen.getByLabelText('Filter expression for grid') as HTMLTextAreaElement).value).toBe(
			'["==", ["get","n"], 5]'
		);

		await new Promise((resolve) => setTimeout(resolve, 450));
		expect(actions.setOverride).toHaveBeenCalledWith(3, 'grid', { filter: ['==', ['get', 'n'], 5] });
	});

	it('is applied at once when the editor is left', async () => {
		const actions = draw({
			rows: [{ id: 'cells/grid', ownId: 'grid', source: 'cells', type: 'fill', hidden: null }],
			sources: { cells: { graph: 3, hidden: [], overrides: {}, style: grid } }
		} as never);
		await fireEvent.input(screen.getByRole('textbox', { name: 'Filter layers' }), { target: { value: 'grid' } });
		await fireEvent.click(screen.getByRole('button', { name: /^Filter for grid/ }));
		const box = screen.getByLabelText('Filter expression for grid');
		await fireEvent.input(box, { target: { value: '["has", "n"]' } });
		await fireEvent.focusOut(box);
		cleanup();
		expect(actions.setOverride.mock.calls).toEqual([[3, 'grid', { filter: ['has', 'n'] }]]);
	});
});

describe('a group that is open', () => {
	const sources = {
		osm: { graph: 1, hidden: [], overrides: {}, style: own },
		data: { graph: 2, hidden: [], overrides: {}, style: null }
	};
	const data = { id: 'data/cases', ownId: 'cases', source: 'data', type: 'fill', hidden: null };
	const nothing = vi.fn();
	const actions = {
		setHidden: nothing,
		setOverride: nothing,
		previewPaint: nothing,
		commitPaint: nothing,
		colour: nothing,
		select: nothing,
		reorder: nothing
	};

	it('stays open, and keeps the focus on its button, when it is moved', async () => {
		const { rerender } = render(LayersPane, { rows: [...rowsOf('osm'), data], sources, actions });
		await fireEvent.click(screen.getByRole('button', { name: 'Expand osm' }));
		const up = screen.getByRole('button', { name: 'Move osm up' });
		up.focus();
		await rerender({ rows: [data, ...rowsOf('osm')] });
		expect(screen.queryByRole('button', { name: 'Collapse osm' })).not.toBeNull();
		expect(document.activeElement).toBe(up);
	});

	it('stays open when a source is added over it', async () => {
		const { rerender } = render(LayersPane, { rows: rowsOf('osm'), sources, actions });
		await fireEvent.click(screen.getByRole('button', { name: 'Expand osm' }));
		await rerender({ rows: [...rowsOf('osm'), data] });
		expect(screen.queryByRole('button', { name: 'Collapse osm' })).not.toBeNull();
	});
});
