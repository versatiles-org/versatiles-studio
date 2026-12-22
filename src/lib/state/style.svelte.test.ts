import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Recipe } from '../ipc/commands';

/**
 * The style the pane edits, and the gesture rule that makes it usable.
 *
 * **A colour or a slider changes sixty times a second while it is being dragged**, and each commit
 * is an undo entry - so a gesture previews locally and commits once when it ends. Everything below
 * is about that: what a consumer sees mid-drag, what reaches the core, and what happens when the
 * gesture is abandoned or the selection moves out from under it.
 */

const ipc = vi.hoisted(() => ({
	style: vi.fn(),
	setStyleTheme: vi.fn(),
	setStyleRecolor: vi.fn(),
	setStyleKind: vi.fn(),
	setStyleRaster: vi.fn(),
	setStyleHillshade: vi.fn(),
	setStyleOrder: vi.fn(),
	setLayerOverride: vi.fn(),
	pruneStyleOverrides: vi.fn(),
	historySteps: vi.fn(() => Promise.resolve({ canUndo: true, canRedo: false }))
}));
vi.mock('../ipc/commands', () => ipc);

const { style } = await import('./style.svelte');
const { document } = await import('./document.svelte');

const VECTOR = { type: 'vector', theme: 'colorful', recolor: {}, overrides: {} };
const RASTER = { type: 'raster', adjust: {} };

const recipe = (appearance: object = VECTOR, name = 'berlin'): Recipe =>
	({ sources: { [name]: { kind: null, appearance } }, order: [name] }) as unknown as Recipe;

/** Every mutator answers with a recipe, which is what the module assigns from. */
function answersWith(next: Recipe) {
	for (const key of [
		'setStyleTheme',
		'setStyleRecolor',
		'setStyleKind',
		'setStyleRaster',
		'setStyleHillshade',
		'setStyleOrder',
		'setLayerOverride',
		'pruneStyleOverrides'
	] as const) {
		ipc[key].mockResolvedValue(next);
	}
}

beforeEach(async () => {
	vi.clearAllMocks();
	ipc.style.mockResolvedValue(recipe());
	answersWith(recipe());
	await style.load();
	style.focus({ id: 1, name: 'berlin' });
	style.cancelRecolor();
	style.cancelRaster();
});

describe('which source the pane is editing', () => {
	it('reads the focused source out of the recipe', () => {
		expect(style.source.appearance).toEqual(VECTOR);
	});

	// The webview draws before it has asked the core anything, so a source with no entry must draw as
	// a preset rather than as nothing.
	it('gives an unstyled source a preset rather than nothing', () => {
		style.focus({ id: 2, name: 'not-in-the-recipe' });
		expect(style.source.appearance).toMatchObject({ type: 'vector', theme: 'colorful' });
	});

	it('edits nothing at all when no graph is focused', async () => {
		style.focus(null);
		await style.setTheme('gray');
		expect(ipc.setStyleTheme).not.toHaveBeenCalled();
	});
});

describe('a gesture in flight', () => {
	it('shows the preview without recording it', () => {
		style.previewRecolor({ rotate: 40 });
		expect(style.previewing).toBe(true);
		expect(style.source.appearance).toMatchObject({ recolor: { rotate: 40 } });
		expect(ipc.setStyleRecolor).not.toHaveBeenCalled();
	});

	// The committed recipe is what the undo stack agrees with; a consumer that needs the real answer
	// mid-drag has to be able to ask for it.
	it('leaves the committed recipe alone until the gesture ends', () => {
		style.previewRecolor({ rotate: 40 });
		expect(style.committed?.sources['berlin'].appearance).toEqual(VECTOR);
	});

	it('records once when the gesture ends', async () => {
		style.previewRecolor({ rotate: 40 });
		await style.commitRecolor();
		expect(ipc.setStyleRecolor).toHaveBeenCalledTimes(1);
		expect(ipc.setStyleRecolor).toHaveBeenCalledWith(1, { rotate: 40 });
		expect(style.previewing).toBe(false);
	});

	it('records nothing when the gesture is abandoned', async () => {
		style.previewRecolor({ rotate: 40 });
		style.cancelRecolor();
		await style.commitRecolor();
		expect(ipc.setStyleRecolor).not.toHaveBeenCalled();
		expect(style.source.appearance).toEqual(VECTOR);
	});

	it('does the same for a raster adjustment', async () => {
		ipc.style.mockResolvedValue(recipe(RASTER));
		await style.load();
		style.previewRaster({ opacity: 0.5 });
		expect(style.source.appearance).toMatchObject({ adjust: { opacity: 0.5 } });
		expect(ipc.setStyleRaster).not.toHaveBeenCalled();

		await style.setRaster({ opacity: 0.5 });
		expect(ipc.setStyleRaster).toHaveBeenCalledWith(1, { opacity: 0.5 });
	});

	// A recolour preview belongs to a vector appearance and a raster one to an image; neither should
	// show through on the other.
	it('does not show a recolour preview over a raster source', async () => {
		ipc.style.mockResolvedValue(recipe(RASTER));
		await style.load();
		style.previewRecolor({ rotate: 40 });
		expect(style.source.appearance).toEqual(RASTER);
	});
});

describe('when the selection moves', () => {
	// **A slider half-dragged on one source must not commit onto another.** Without this the preview
	// outlives the selection and the next commit writes it to whatever is now focused.
	it('abandons an in-flight gesture', () => {
		style.previewRecolor({ rotate: 40 });
		style.focus({ id: 2, name: 'places' });
		expect(style.previewing).toBe(false);
	});

	it('stays put when the same graph is focused again', () => {
		style.previewRecolor({ rotate: 40 });
		style.focus({ id: 1, name: 'berlin' });
		expect(style.previewing).toBe(true);
	});
});

describe('undo', () => {
	// Assigned, never merged: the core is the one that stepped, and a merge would leave the two with
	// different ideas of what the style is.
	it('drops any preview and takes what was restored', () => {
		style.previewRecolor({ rotate: 40 });
		style.restored(recipe({ type: 'vector', theme: 'gray-dark', recolor: {}, overrides: {} }));
		expect(style.previewing).toBe(false);
		expect(style.source.appearance).toMatchObject({ theme: 'gray-dark' });
	});
});

describe('the rest of the edits', () => {
	it('passes the focused graph to every one of them', async () => {
		await style.setTheme('gray');
		await style.setKind('rasterImage');
		await style.setHillshade({ exaggeration: 0.5 });
		await style.setLayer('water', { visible: false });
		await style.pruneOverrides(['water']);

		expect(ipc.setStyleTheme).toHaveBeenCalledWith(1, 'gray');
		expect(ipc.setStyleKind).toHaveBeenCalledWith(1, 'rasterImage');
		expect(ipc.setStyleHillshade).toHaveBeenCalledWith(1, { exaggeration: 0.5 });
		expect(ipc.setLayerOverride).toHaveBeenCalledWith(1, 'water', { visible: false });
		expect(ipc.pruneStyleOverrides).toHaveBeenCalledWith(1, ['water']);
	});

	// The order is the project's, not a source's, so it needs no graph.
	// Widened to whole segments on the way out: the core stores runs so that a source can be drawn
	// in two places, and every caller today moves whole sources.
	it('sets the draw order without one', async () => {
		await style.setOrder(['places', 'berlin']);
		expect(ipc.setStyleOrder).toHaveBeenCalledWith([
			{ source: 'places', from: null },
			{ source: 'berlin', from: null }
		]);
	});
});

// The Layers pane lists every source's layers, so what is being coloured need not be the source in focus.
describe('a layer being coloured', () => {
	const HELD = { ...VECTOR, overrides: { grid: { minZoom: 4, paint: { 'fill-color': '#000000' } } } };
	const red = { graph: 7, name: 'cells', layer: 'grid', paint: { 'fill-color': '#ff0000' } };
	const shown = () => {
		const appearance = style.current!.sources.cells?.appearance as typeof HELD | undefined;
		return appearance?.overrides.grid;
	};

	beforeEach(async () => {
		style.cancelPaint();
		ipc.style.mockResolvedValue(recipe(HELD, 'cells'));
		await style.load();
	});

	it('shows on the map what the core has not been told', () => {
		style.previewPaint(red);
		expect(shown()).toEqual({ minZoom: 4, paint: { 'fill-color': '#ff0000' } });
		expect(style.previewing).toBe(true);
		expect(ipc.setLayerOverride).not.toHaveBeenCalled();
		style.cancelPaint();
		expect(shown()).toEqual(HELD.overrides.grid);
	});

	// The row beside the panel still works while it is open, so the zoom is whatever it is by the end.
	it('records it once, over what else the layer was given', async () => {
		for (const colour of ['#111111', '#222222', '#333333']) {
			style.previewPaint({ ...red, paint: { 'fill-color': colour } });
		}
		await style.commitPaint();
		expect(ipc.setLayerOverride).toHaveBeenCalledExactlyOnceWith(7, 'grid', {
			minZoom: 4,
			paint: { 'fill-color': '#333333' }
		});
		expect(style.previewing).toBe(false);
	});

	// Q76: layout is held the same way, and a layout change leaves the paint as it was.
	it('records a layout change over the paint the layer was given', async () => {
		style.previewPaint({ ...red, paint: undefined, layout: { 'line-cap': 'round' } });
		await style.commitPaint();
		expect(ipc.setLayerOverride).toHaveBeenCalledExactlyOnceWith(7, 'grid', {
			...HELD.overrides.grid,
			layout: { 'line-cap': 'round' }
		});
	});

	it('records nothing when nothing was chosen', async () => {
		await style.commitPaint();
		expect(ipc.setLayerOverride).not.toHaveBeenCalled();
	});

	it('draws a source nobody has styled as the core will, once it is told', () => {
		style.previewPaint({ ...red, name: 'fresh' });
		expect(style.current!.sources.fresh.appearance).toMatchObject({
			type: 'vector',
			overrides: { grid: { paint: { 'fill-color': '#ff0000' } } }
		});
	});

	it('is dropped by undo', () => {
		style.previewPaint(red);
		style.restored(recipe(HELD, 'cells'));
		expect(shown()).toEqual(HELD.overrides.grid);
	});
});

// The Undo button reads the document, and a style edit answers with the style.
it('tells the Undo button about an edit of the style, and does not reload the editor for it', async () => {
	document.show({ graph: 1, canUndo: false, canRedo: true } as never);
	const { revision } = document;
	answersWith(recipe());
	style.focus({ id: 1, name: 'berlin' });
	await style.setTheme('eclipse');
	await vi.waitFor(() => expect(document.current?.canUndo).toBe(true));
	expect(document.current?.canRedo).toBe(false);
	expect(document.revision).toBe(revision);

	ipc.historySteps.mockRejectedValueOnce(new Error('gone'));
	await expect(style.setTheme('colorful')).resolves.toBeUndefined();
});
