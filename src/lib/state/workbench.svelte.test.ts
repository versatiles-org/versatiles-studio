// @vitest-environment jsdom

/**
 * The order things happen in when something is opened.
 *
 * **This is the half that had no test at all.** Every rule here was enforced by the order of
 * statements inside `App.svelte`, so the only way to check one was to open the application and look
 * - and the failures are all quiet. A graph created without the list being refreshed leaves the
 * landing screen up over the pipeline it just opened; a document applied without its containers
 * synced leaves the inspector with nothing to say about a container the pipeline is plainly using.
 *
 * So what is asserted is mostly *sequence*: which module was called, and in what order.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { askForPath, askForSource } from '../common/import';

/** Every call the workbench makes, in order, so a sequence can be asserted as one. */
const calls = vi.hoisted(() => [] as string[]);

/** Records that a call happened. The name only - the sequence is what these tests are about. */
const note = (what: string, answer?: unknown) => () => {
	calls.push(what);
	return answer;
};

/** The same, for the two where the wording matters: what the bar said is part of the behaviour. */
const says = (what: string) => (message: unknown) => void calls.push(`${what}(${String(message)})`);

/** The graph a build was of, where the bar is told one (#41). */
const of = (graph?: number | null) => (graph == null ? '' : ` of ${graph}`);

const doc = (graph: number, name = 'berlin', diagnostics: unknown[] = []) => ({
	graph,
	name,
	text: 'from_debug',
	pipeline: { nodes: [] },
	tokens: [],
	diagnostics,
	canUndo: false,
	canRedo: false,
	path: null,
	dirty: false
});

const ipc = vi.hoisted(() => ({
	addGraph: vi.fn(),
	forgetBuilds: vi.fn(() => calls.push('forgetBuilds')),
	formatGraph: vi.fn(),
	getGraph: vi.fn(),
	importKinds: vi.fn(),
	importOpening: vi.fn(),
	importReadNode: vi.fn(),
	insertPipeline: vi.fn(),
	isProject: vi.fn(),
	openVpl: vi.fn(),
	redo: vi.fn(),
	saveVpl: vi.fn(),
	setCrop: vi.fn(),
	setGraph: vi.fn(),
	historySteps: vi.fn(() => Promise.resolve({ canUndo: false, canRedo: true })),
	undo: vi.fn(),
	vplInsertNode: vi.fn(),
	vplRemoveNode: vi.fn()
}));
vi.mock('../ipc/commands', () => ipc);

vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn() }));
vi.mock('../common/import', () => ({
	anyExtension: () => ['versatiles', 'vpl'],
	askForPath: vi.fn(),
	askForSource: vi.fn()
}));
vi.mock('../map/add-source', () => ({ fitToBounds: vi.fn() }));
vi.mock('../map/composition.svelte', () => ({ composition: { drawn: false, editedName: null } }));

const state = vi.hoisted(() => ({ current: null as ReturnType<typeof doc> | null, graph: null as number | null }));

vi.mock('./document.svelte', () => ({
	document: {
		get current() {
			return state.current;
		},
		get graph() {
			return state.graph;
		},
		show: (next: unknown) => {
			calls.push('document.show');
			state.current = next as ReturnType<typeof doc>;
			state.graph = (next as { graph: number } | null)?.graph ?? null;
		},
		update: note('document.update'),
		stepped: note('document.stepped')
	}
}));
const switches = vi.hoisted(() => ({ off: [] as number[][] }));
vi.mock('./graphs.svelte', () => ({
	graphs: {
		list: [],
		first: undefined,
		disabledIn: () => switches.off,
		refresh: note('graphs.refresh', Promise.resolve()),
		remove: note('graphs.remove', Promise.resolve(null)),
		rename: note('graphs.rename', Promise.resolve()),
		mountAll: note('graphs.mountAll', Promise.resolve()),
		remountAll: (except: number | null) => void calls.push(`graphs.remountAll(${except})`),
		setEnabled: note('graphs.setEnabled', Promise.resolve()),
		setNodeEnabled: note('graphs.setNodeEnabled', Promise.resolve())
	}
}));
vi.mock('./preview.svelte', () => ({
	preview: {
		built: {},
		refresh: note('preview.refresh', Promise.resolve({ kind: 'shown' })),
		syncContainers: note('preview.syncContainers', Promise.resolve()),
		mount: note('preview.mount', Promise.resolve({ vpl: 'from_container filename=x' })),
		clear: note('preview.clear'),
		forgetAll: note('preview.forgetAll'),
		rereadContainers: note('preview.rereadContainers'),
		frameNext: note('preview.frameNext')
	}
}));
vi.mock('./layout.svelte', () => ({ layout: { current: null } }));
vi.mock('./project.svelte', () => ({
	project: {
		open: () => Promise.resolve({ sources: {}, order: [] }),
		at: () => Promise.resolve({ sources: {}, order: [] })
	}
}));
const chosen = vi.hoisted(() => ({ painting: false }));
vi.mock('./style.svelte', () => ({
	style: {
		restored: note('style.restored'),
		get painting() {
			return chosen.painting;
		}
	}
}));
vi.mock('./colouring.svelte', () => ({ colouring: { cancel: note('colouring.cancel') } }));
vi.mock('./status.svelte', () => ({
	status: {
		busy: says('status.busy'),
		waiting: says('status.waiting'),
		settle: (graph?: number | null) => void calls.push(`status.settle${of(graph)}`),
		fail: (message: unknown, graph?: number | null) => void calls.push(`status.fail(${String(message)})${of(graph)}`)
	}
}));

const { workbench } = await import('./workbench.svelte');
const { preview } = await import('./preview.svelte');

beforeEach(() => {
	calls.length = 0;
	state.current = null;
	state.graph = null;
	vi.clearAllMocks();
	ipc.getGraph.mockResolvedValue(doc(1));
});

describe('applying a document', () => {
	/**
	 * **The order is the rule.** The list has to be refetched before anything reads it - the unsaved
	 * dot lives there - and the containers have to be synced before the build, or the preview reads a
	 * source nobody opened. Doing the build first and the sync afterwards is the shape of bug where
	 * the map is right and the inspector is a step behind.
	 */
	it('shows it, refetches the list, syncs the containers, then builds', async () => {
		await workbench.applyDocument(doc(1) as never);

		expect(calls).toEqual([
			'document.show',
			'graphs.refresh',
			'preview.syncContainers',
			'preview.refresh',
			'status.settle of 1'
		]);
	});
});

// A failed build is taken back by the next one that works, and only for the same graph (#41) - so
// each outcome has to name the graph it is about, as it was when the build started.
describe('saying what came of a build', () => {
	it.each([
		['shown', () => Promise.resolve({ kind: 'shown' }), 'status.settle of 3'],
		['not drawable', () => Promise.resolve({ kind: 'unrenderable', message: 'pbf' }), 'status.fail(pbf) of 3'],
		['refused', () => Promise.reject(new Error('no crs')), 'status.fail(Error: no crs) of 3'],
		['nothing to build', () => Promise.resolve({ kind: 'nothing' }), 'status.settle']
	])('names the graph when it is %s', async (_, outcome, said) => {
		state.graph = 3;
		vi.spyOn(preview, 'refresh').mockImplementationOnce((() => {
			state.graph = 4;
			return outcome();
		}) as never);
		await workbench.refresh();
		expect(calls).toEqual([said]);
	});
});

describe('reloading the map', () => {
	/**
	 * **Forget, then read again, in the order a window opens.** The core forgets first, or the builds
	 * below would be answered from what it already had; the containers are opened before the graphs
	 * are built, which take them as their sources; and the graph being edited is left to `refresh`,
	 * which draws its hairlines and settles the bar.
	 */
	it('forgets every build, opens the containers again, then builds every graph', async () => {
		state.current = doc(2);
		state.graph = 2;
		await workbench.reload();

		expect(calls).toEqual([
			'status.waiting(Reloading the map…)',
			'forgetBuilds',
			'preview.rereadContainers',
			'preview.syncContainers',
			'graphs.remountAll(2)',
			'preview.refresh',
			'status.settle of 2'
		]);
	});

	it('settles the bar itself when no graph is being edited', async () => {
		await workbench.reload();
		expect(calls.at(-1)).toBe('status.settle');
		expect(calls).not.toContain('preview.refresh');
	});
});

describe('opening a file', () => {
	it('says what it is opening before it goes and looks', async () => {
		ipc.importOpening.mockResolvedValue({ refused: null, kind: null });
		await workbench.open('/maps/berlin.versatiles');

		expect(calls[0]).toBe('status.waiting(Opening berlin.versatiles…)');
	});

	// Three formats wear `.json`, so a TileJSON on disk is refused with a sentence rather than opened
	// as GeoJSON and failed three steps later.
	it('reports a refusal rather than opening the wrong thing', async () => {
		ipc.importOpening.mockResolvedValue({ refused: 'that is a TileJSON', kind: null });
		await workbench.open('/maps/tiles.json');

		expect(calls).toContain('status.fail(that is a TileJSON)');
		expect(calls).not.toContain('preview.refresh');
	});

	it('says so when nothing in this build can read it', async () => {
		ipc.importOpening.mockResolvedValue({ refused: null, kind: null });
		await workbench.open('/maps/notes.txt');

		expect(calls.some((call) => call.includes('no way to open notes.txt'))).toBe(true);
	});

	/**
	 * A `.vpl` goes through the funnel rather than being assigned: `open_vpl` creates the graph in the
	 * core, and a webview that only took the document back was left with a graph list that did not
	 * know about it - so everything downstream of "there is now a graph" behaved as though there were
	 * none, including the landing screen, which stayed up over the pipeline it had just opened.
	 */
	it('sends a pipeline through the funnel, so the graph list hears about it', async () => {
		ipc.importOpening.mockResolvedValue({ refused: null, kind: { id: 'pipeline', operation: null } });
		ipc.openVpl.mockResolvedValue(doc(7));
		await workbench.open('/maps/roads.vpl');

		expect(calls).toContain('graphs.refresh');
		expect(calls.indexOf('graphs.refresh')).toBeLessThan(calls.indexOf('preview.refresh'));
	});

	// A container is mounted as well as read, because the inspector reads its tiles directly (A4).
	it('mounts a container before it becomes the pipeline', async () => {
		ipc.importOpening.mockResolvedValue({ refused: null, kind: { id: 'container', operation: 'from_container' } });
		ipc.addGraph.mockResolvedValue(doc(1));
		await workbench.open('/maps/berlin.versatiles');

		expect(calls.indexOf('preview.mount')).toBeLessThan(calls.indexOf('document.show'));
	});

	// Opening is asking to look: the build that draws it frames it, even in a window that was already
	// showing something - asked once the document holds it, so the request is about this data.
	it('asks for the opened source to be framed before it is built', async () => {
		ipc.importOpening.mockResolvedValue({ refused: null, kind: { id: 'container', operation: 'from_container' } });
		ipc.addGraph.mockResolvedValue(doc(1));
		await workbench.open('/maps/berlin.versatiles');

		expect(calls.indexOf('document.show')).toBeLessThan(calls.indexOf('preview.frameNext'));
		expect(calls.indexOf('preview.frameNext')).toBeLessThan(calls.lastIndexOf('preview.refresh'));
	});

	// A request left behind by a file that never opened would throw the camera at the next edit.
	it('asks for no framing when the file is refused', async () => {
		ipc.importOpening.mockResolvedValue({ refused: 'that is a TileJSON', kind: null });
		await workbench.open('/maps/tiles.json');

		expect(calls).not.toContain('preview.frameNext');
	});

	/**
	 * A read node that arrives incomplete says so where the eye already is, and does not go on to
	 * build - the diagnostic names the field, and a builder error in the status bar would be further
	 * from it.
	 */
	it('reports an incomplete read node instead of building it', async () => {
		ipc.importOpening.mockResolvedValue({ refused: null, kind: { id: 'csv', operation: 'from_csv' } });
		ipc.importReadNode.mockResolvedValue('from_csv filename=x.csv');
		ipc.addGraph.mockResolvedValue(doc(1, 'x', [{ message: 'lon_column is not set' }]));
		await workbench.open('/data/x.csv');

		expect(calls).toContain('status.fail(lon_column is not set) of 1');
		expect(calls).not.toContain('preview.refresh');
	});

	// A scan: its card asks for two things, and the bar says what they are for (#38). Said of the graph,
	// so that it goes once the image has been placed and drawn.
	it('says that an image has no position, and what would give it one', async () => {
		const empty = (key: string) => ({ key, value: { kind: 'single', value: '' } });
		ipc.importOpening.mockResolvedValue({ refused: null, kind: { id: 'raster', operation: 'from_gdal_raster' } });
		ipc.importReadNode.mockResolvedValue("from_gdal_raster filename=plan.jpg crs='' bounds=''");
		ipc.addGraph.mockResolvedValue({
			...doc(1, 'plan', [{ message: "'from_gdal_raster' needs a value for 'crs'" }]),
			pipeline: {
				nodes: [
					{
						properties: [
							{ key: 'filename', value: { kind: 'single', value: 'plan.jpg' } },
							empty('crs'),
							empty('bounds')
						]
					}
				]
			}
		});
		await workbench.open('/maps/plan.jpg');

		expect(calls).toContain(
			'status.fail(plan.jpg does not say where on the map it is. Fill in its crs and bounds.) of 1'
		);
		expect(calls).not.toContain('preview.refresh');
	});
});

describe('where an opened file lands', () => {
	/**
	 * **`current` is what File → Open and a dropped file mean.** Opening a file *is* setting the
	 * pipeline to its read node (Q22, Q25), from when a window held one document - so with a graph on
	 * screen the text goes into it.
	 */
	it('writes into the graph on screen by default', async () => {
		state.current = doc(4) as never;
		state.graph = 4;
		ipc.importOpening.mockResolvedValue({ refused: null, kind: { id: 'csv', operation: 'from_csv' } });
		ipc.importReadNode.mockResolvedValue('from_csv filename=x.csv');
		ipc.setGraph.mockResolvedValue(doc(4));

		await workbench.open('/data/x.csv');

		expect(ipc.setGraph).toHaveBeenCalled();
		expect(ipc.addGraph).not.toHaveBeenCalled();
	});

	/**
	 * **`new` is what a door in the Sources pane means.** That list adds sources, so a door on it that
	 * quietly overwrote the selected graph would be `+ new source…` doing the opposite of its label -
	 * and the file that was already open would be gone with no undo entry naming it.
	 */
	it('adds a graph beside it when asked to', async () => {
		state.current = doc(4) as never;
		state.graph = 4;
		ipc.importOpening.mockResolvedValue({ refused: null, kind: { id: 'csv', operation: 'from_csv' } });
		ipc.importReadNode.mockResolvedValue('from_csv filename=x.csv');
		ipc.addGraph.mockResolvedValue(doc(5));

		await workbench.open('/data/x.csv', 'new');

		expect(ipc.addGraph).toHaveBeenCalled();
		expect(ipc.setGraph).not.toHaveBeenCalled();
	});

	// A container is mounted either way; what changes is only which graph its read node is written to.
	it('adds a container beside what is open too', async () => {
		state.current = doc(4) as never;
		state.graph = 4;
		ipc.importOpening.mockResolvedValue({ refused: null, kind: { id: 'container', operation: 'from_container' } });
		ipc.addGraph.mockResolvedValue(doc(5));

		await workbench.open('/maps/berlin.versatiles', 'new');

		expect(calls).toContain('preview.mount');
		expect(ipc.addGraph).toHaveBeenCalled();
		expect(ipc.setGraph).not.toHaveBeenCalled();
	});

	// With nothing open the two are the same thing, and neither has to know that.
	it('creates the first graph whichever was asked for', async () => {
		ipc.importOpening.mockResolvedValue({ refused: null, kind: { id: 'csv', operation: 'from_csv' } });
		ipc.importReadNode.mockResolvedValue('from_csv filename=x.csv');
		ipc.addGraph.mockResolvedValue(doc(1));

		await workbench.open('/data/x.csv');

		expect(ipc.addGraph).toHaveBeenCalled();
	});
});

describe('starting a coloured relief', () => {
	it('reads the file once and shades it over its colours', async () => {
		vi.mocked(askForSource).mockResolvedValue('/maps/dem.versatiles');
		ipc.importReadNode.mockResolvedValue('from_container filename="dem"');
		ipc.addGraph.mockResolvedValue(doc(5));

		await workbench.newRelief();

		expect(ipc.addGraph).toHaveBeenCalledWith(
			'/maps/dem.versatiles',
			'from_container filename="dem" | dem_hillshade ramp=default'
		);
	});

	it('adds nothing when no file was chosen', async () => {
		vi.mocked(askForSource).mockResolvedValue(null);

		await workbench.newRelief();

		expect(ipc.addGraph).not.toHaveBeenCalled();
	});
});

describe('opening something slow', () => {
	it('writes it into the graph that was on screen when it was asked for', async () => {
		state.graph = 1;
		ipc.setGraph.mockResolvedValue(doc(1));
		ipc.importOpening.mockImplementationOnce(() => {
			state.graph = 2;
			return Promise.resolve({ refused: null, kind: { id: 'container', operation: 'from_container' } });
		});

		await workbench.open('/a/planet.versatiles');
		expect(ipc.setGraph).toHaveBeenCalledWith(1, 'from_container filename=x', 'replaced');
	});
});

describe('adopting a project', () => {
	/**
	 * Every graph is mounted, not just the one that opens - a style names them all (S6.5), and this is
	 * the moment a person is already waiting. Before the build, or the stack it composes over is a
	 * graph short.
	 */
	it('restores the recipe, then mounts every graph before building', async () => {
		await workbench.adopt(() => Promise.resolve({ sources: {}, order: [] } as never));

		expect(calls).toEqual([
			'colouring.cancel',
			'preview.forgetAll',
			'style.restored',
			'graphs.refresh',
			'graphs.mountAll',
			'preview.refresh',
			'status.settle',
			'status.settle'
		]);
	});

	it('does nothing at all when the dialog was cancelled', async () => {
		await workbench.adopt(() => Promise.resolve(null));
		expect(calls).toEqual([]);
	});
});

describe('removing a graph', () => {
	// With no graph left, `refresh` returns early - so the layer it drew would outlive the graph it
	// came from, and the map would go on showing tiles from a document that is gone.
	it('clears the map when that was the last one', async () => {
		state.graph = 1;
		await workbench.remove(1);

		expect(calls).toContain('preview.clear');
		expect(calls).not.toContain('preview.refresh');
	});
});

describe('what the OS hands over', () => {
	// The launcher hands a project folder over the same queue a double-clicked container arrives on,
	// and a directory has no read node - so asking first is what tells them apart (S7.5).
	it('adopts a directory and opens a file', async () => {
		ipc.isProject.mockResolvedValue(true);
		await workbench.openPath('/projects/berlin');
		expect(calls).toContain('style.restored');

		calls.length = 0;
		ipc.isProject.mockResolvedValue(false);
		ipc.importOpening.mockResolvedValue({ refused: null, kind: null });
		await workbench.openPath('/maps/berlin.versatiles');
		expect(calls[0]).toBe('status.waiting(Opening berlin.versatiles…)');
	});
});

describe('undo while a colour is being chosen', () => {
	// It is on the map and not yet in the history, so it is the last thing that was done - and one press
	// used to take it back together with the step before it.
	it('takes back the colour, and no recorded step with it', async () => {
		ipc.undo.mockResolvedValue({ style: { sources: {}, order: [] } });
		calls.length = 0;
		chosen.painting = true;
		await workbench.stepHistory(true);
		expect(calls).toEqual(['colouring.cancel']);
		expect(ipc.undo).not.toHaveBeenCalled();

		chosen.painting = false;
		await workbench.stepHistory(true);
		expect(ipc.undo).toHaveBeenCalledOnce();
		// Its answer is the style, so the Undo button is told separately.
		expect(calls).toContain('document.stepped');
		expect(calls).toContain('style.restored');
	});
});

describe('typing in a graph with an operation switched off', () => {
	// The list says which one by its place, and the core moves that along with what is typed before it -
	// so an unread list showed the switch on the neighbour.
	it('reads the list again, and leaves it alone otherwise', async () => {
		const typed = doc(1, 'berlin');
		state.current = typed;
		state.graph = 1;
		ipc.setGraph.mockResolvedValue(typed);

		calls.length = 0;
		await workbench.typing('from_debug | raster_flatten');
		expect(calls).not.toContain('graphs.refresh');

		switches.off = [[1]];
		await workbench.typing('from_debug | raster_levels | raster_flatten');
		switches.off = [];
		expect(calls).toContain('graphs.refresh');
	});
});

describe('inserting a pipeline', () => {
	const span = { start: 0, end: 12 };
	beforeEach(() => {
		state.current = doc(1, 'berlin');
		state.graph = 1;
		ipc.insertPipeline.mockReset().mockResolvedValue(doc(1, 'berlin'));
	});

	it('takes another graph as it is, without a question', async () => {
		await workbench.insertPipeline(span, 2);
		expect(ipc.insertPipeline).toHaveBeenCalledWith(1, span, { graph: 2 });
		expect(askForPath).not.toHaveBeenCalled();
	});

	it('asks for a file, and leaves everything alone when there is none', async () => {
		vi.mocked(askForPath).mockResolvedValueOnce(null);
		await workbench.insertPipeline(span, 'file');
		expect(ipc.insertPipeline).not.toHaveBeenCalled();

		vi.mocked(askForPath).mockResolvedValueOnce('/data/hamburg.vpl');
		await workbench.insertPipeline(span, 'file');
		expect(ipc.insertPipeline).toHaveBeenCalledWith(1, span, { file: '/data/hamburg.vpl' });
	});
});
