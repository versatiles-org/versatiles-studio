/**
 * The control plane, as the application uses it.
 *
 * **The types and the invoke calls are generated** - see `bindings.ts` and `src-tauri/src/
 * bindings.rs`. Every interface here used to be written twice, once in Rust and once in TypeScript,
 * and `svelte-check` cannot catch that drift: it flags a *use* of a missing field, not a missing
 * field, so adding one on the Rust side and forgetting this one failed nothing until somebody read
 * it.
 *
 * What is left here is the part a generator cannot produce:
 *
 * * **The error convention.** `tauri-specta` returns `{ status: 'ok' | 'error' }` rather than
 *   throwing. Studio's call sites are `try`/`catch`, and a rejected promise carrying the error is
 *   what an editor wants - a parse failure with a span has to reach a `catch`, not be checked for.
 *   `unwrap` below converts one into the other, in one place.
 * * **Names that read at the call site**, where the generated one is shaped by the Rust function:
 *   `getPipeline` rather than `pipeline`, which would shadow the variable holding it everywhere.
 * * **Which command a failure came from**, which the core cannot say and the call site knows for
 *   exactly one line - see `failure.ts`.
 */

import { Channel } from '@tauri-apps/api/core';
import { commands as generated } from './bindings';
import { namingFailures } from './failure';
import { unwrap } from './unwrap';

/**
 * The generated commands, each naming itself when it fails - see `failure.ts`.
 *
 * Here rather than at each wrapper below: the name a proxy reads off the key cannot be pasted
 * wrong, and a command added later is named without anyone remembering to.
 */
const commands = namingFailures(generated);
import type {
	Bounds,
	Compression,
	NewProblem,
	SavedServer,
	Server,
	OpenedContainer,
	OpenProgress,
	SourceKind,
	RasterAdjust_Serialize as RasterAdjust,
	Hillshade_Serialize as Hillshade,
	Recolor_Serialize as Recolor,
	LayerOverride_Serialize as LayerOverride,
	Segment_Serialize as Segment
} from './bindings';

export * from './bindings';

/**
 * Aliases for the tree types, whose generated names come from the Rust ones.
 *
 * `Node`, `Pipeline`, `Value` and `Token` are all names the DOM or the language already uses, and a
 * component importing `Node` to mean a VPL operation is a trap. The prefix says which world they
 * belong to.
 */
export type {
	Bounds,
	Browsing,
	Carried,
	Compression,
	CopyPlan,
	Coverage,
	Face,
	Family,
	Fit,
	Estimate,
	// One name each. `skip_serializing_if` makes specta emit a `_Serialize` and a `_Deserialize`
	// form; for `Recolor` and `LayerOverride` the two are character-for-character identical, and a
	// `Recipe` that came back from a command satisfies the form a command takes. The distinction is
	// the generator's, not the application's, so it stops here.
	Recipe_Serialize as Recipe,
	Recolor_Serialize as Recolor,
	RasterAdjust_Serialize as RasterAdjust,
	Resampling,
	Entry as BrowseEntry,
	Listing as BrowseListing,
	Place as BrowsePlace,
	SavedServer,
	Server,
	SftpServer,
	WebdavServer,
	SourceKind,
	Hillshade_Serialize as Hillshade,
	DemEncoding,
	Segment_Serialize as Segment,
	SourceStyle_Serialize as SourceStyle,
	Appearance_Serialize as Appearance,
	LayerOverride_Serialize as LayerOverride,
	Reference as FileReference,
	Node as VplNode,
	Pipeline as VplPipeline,
	Property as VplProperty,
	Value as VplValue,
	Token as VplToken,
	TokenKind as VplTokenKind
} from './bindings';

/** The event that says the OS asked Studio to open something while it was already running. */
export const OPENED_EVENT = 'studio://opened';

/**
 * The event that says something was chosen from the native menu (S0.1). The payload is the item's id.
 *
 * The menu is declarative in Rust and the actions stay in the window, beside the state they already
 * touch - so what crosses the boundary is a name, not a behaviour. Same shape as `OPENED_EVENT`.
 */
export const MENU_EVENT = 'studio://menu';

/** The event that says the core's list of problems is another one. Says no more: the list is fetched. */
export const PROBLEMS_EVENT = 'studio://problems';

/** The event that says a font family was installed or removed, so a map has to ask for its glyphs again. */
export const FONTS_EVENT = 'studio://fonts';

// -- shell -----------------------------------------------------------------------------------

export const appVersion = () => commands.appVersion();

/** Base URL of the embedded server. The port is ephemeral, so it must be asked for, never assumed. */
export const serverBaseUrl = () => unwrap(commands.serverBaseUrl());

/**
 * Opens a project window for `source`, hands it that path, and closes the window that asked (S7.6).
 *
 * The launcher's whole gesture. The path is not inspected here or there: a file, a project
 * directory and a URL are all the same to it, and the window that receives it decides what it is -
 * through the same code that already answers that for a double-clicked file.
 */
export const openInNewWindow = (source: string) => unwrap(commands.openInNewWindow(source));

/**
 * Opens an empty project window and closes the window that asked (S7.5).
 *
 * The launcher's fourth door, and the only one that hands the new window no work: what opens is an
 * empty workbench, where adding a graph is the next step.
 */
export const openEmptyWindow = () => unwrap(commands.openEmptyWindow());

/** Opens the launcher, or focuses the one already open (S7.5). */
export const openLauncher = () => unwrap(commands.openLauncher());

/** Files the OS has asked Studio to open since the last call. Draining, so two windows cannot both. */
export const takeOpened = () => commands.takeOpened();

// -- diagnostics -----------------------------------------------------------------------------

/** Everything that has gone wrong this session, oldest first (S6.7). */
export const diagnostics = () => unwrap(commands.diagnostics());

/**
 * What the run before this one left behind (S6.8).
 *
 * Read from the file rather than from memory, because there is none: the session this describes is
 * the one that crashed, was killed, or aborted on a panic.
 */
export const previousProblems = () => unwrap(commands.previousProblems());

/** Records a problem the webview saw, and answers how many distinct ones there now are. */
export const logDiagnostic = (report: NewProblem) => unwrap(commands.logDiagnostic(report));

/** Shows the problem log in the file manager, selected - for attaching it to something. */
export const showLog = () => unwrap(commands.showLog());

/** Writes a problem report where the user asked for it. The path comes from a native save dialog. */
export const saveReport = (path: string, text: string) => unwrap(commands.saveReport(path, text));

/** Forgets them all - for reproducing a problem cleanly before copying the report. */
export const clearDiagnostics = () => unwrap(commands.clearDiagnostics());

/** What is running this, for the header of a copied report. */
export const environment = () => unwrap(commands.environment());

/**
 * Asks the menu to look again at what this window can offer (S7.8).
 *
 * Says "look again", not "here is the answer": what the menu reads is the project in the core, so
 * there is no flag here to fall out of step with it. But for one, which only this side knows: whether
 * the selected source is drawn, and so has a tile to inspect.
 */
export const refreshMenu = (inspectable: boolean) => unwrap(commands.refreshMenu(inspectable));

// -- jobs ------------------------------------------------------------------------------------

/** Points the runner's events at this window, and returns the list as it stood at that instant. */
export const subscribeJobs = (channel: Parameters<typeof commands.subscribeJobs>[0]) =>
	unwrap(commands.subscribeJobs(channel));

/** One job's log, oldest line first. Fetched when a row is expanded, not streamed on connect. */
export const jobLog = (id: number) => unwrap(commands.jobLog(id));

/** Asks a job to stop. Idempotent - a job that has already ended stays ended. */
export const cancelJob = (id: number) => unwrap(commands.cancelJob(id));

// -- export ----------------------------------------------------------------------------------

/** What Studio can write - the file dialog's filters and the modal's wording come from here. */
export const writableFormats = () => commands.writableFormats();

/**
 * Writes a graph's output to a container, and returns the job doing it (S3.6, F2).
 *
 * Resolves when the export has *started*, not when it has finished - a conversion runs for minutes,
 * and what happens to it afterwards arrives on the jobs channel, where the bar can show progress and
 * offer to cancel. A rejection here means it never started: a target Studio cannot write, or a graph
 * that has since been removed.
 */
export const exportGraph = (
	graph: number,
	target: string,
	bounds: Bounds = {},
	compression: Compression = 'source',
	buildLevels = false
) => unwrap(commands.exportGraph(graph, target, bounds, compression, buildLevels));

/** The two ways an export of this graph can get its lower zoom levels, or `null` without a choice. */
export const lowerLevels = (graph: number, bounds: Bounds = {}) => unwrap(commands.lowerLevels(graph, bounds));

/**
 * What that export would cost, before it is started (S3.7, C6).
 *
 * Unlike `exportGraph` this resolves with the answer, because there is an answer within a couple of
 * seconds by construction - the core samples under a fixed time budget. Rejects with the same words
 * the export would have failed with, which is the point of asking first.
 */
export const estimateExport = (graph: number, bounds: Bounds = {}, compression: Compression = 'source') =>
	unwrap(commands.estimateExport(graph, bounds, compression));

// -- the project ------------------------------------------------------------------------------

/**
 * Writes the whole project into a directory (G1, S5.1, [Q6]).
 *
 * The rendered style is passed in because the generator lives here; the core holds the recipe it is
 * made from. `null` when nothing is on the map yet.
 *
 * [Q6]: ../../../docs/decisions.md
 */
export const saveProject = (dir: string, style: string | null) => unwrap(commands.saveProject(dir, style));

/**
 * Opens a project directory, replacing what is open.
 *
 * Returns the style recipe: the manifest carries what the style is made from, so the webview renders
 * it again rather than reading a `style.json` Studio wrote for other tools.
 */
export const openProject = (dir: string) => unwrap(commands.openProject(dir));

/**
 * Lays a graph's VPL out again, keeping its comments (S1.11, [vt#249]).
 *
 * Upstream's own formatter, applied to the tree that still has the comments - so Studio does not
 * have to choose between tidying a file and keeping what its author wrote.
 *
 * [vt#249]: https://github.com/versatiles-org/versatiles-rs/issues/249
 */
export const formatGraph = (id: number) => unwrap(commands.formatGraph(id));

/**
 * Narrows what an export of this graph writes (F2, S5.2, S5.4).
 *
 * The crop lives on the graph in the core, so it survives a reload and goes into the project
 * manifest - and the estimate and the write both narrow to the same one.
 */
export const setCrop = (graph: number, crop: Bounds) => unwrap(commands.setCrop(graph, crop));

/**
 * What a copy of this project would carry (S5.1) - asked before the destination is chosen, so the
 * dialog can say what it costs.
 */
export const copyPlan = () => unwrap(commands.copyPlan());

/**
 * Writes a self-contained copy: the data the pipelines name, and the pipelines rewritten to point
 * at the copies. `zip` decides whether `target` is a `.zip` file or a directory.
 */
export const saveProjectCopy = (target: string, zip: boolean, style: string | null) =>
	unwrap(commands.saveProjectCopy(target, zip, style));

/** Whether a directory holds a project, so the dialog can say why one does not. */
export const isProject = (dir: string) => commands.isProject(dir);

/**
 * Where this project lives, or `null` if it has never been saved or opened.
 *
 * What tells Save from Save As: with an answer, ⌘S writes without asking.
 */
export const projectPath = () => unwrap(commands.projectPath());

// -- assets ------------------------------------------------------------------------------------

/** Every face a label can be drawn in, from every installed family and the bundled one (#58). */
export const fontFaces = () => unwrap(commands.fontFaces());

/** One installed font's faces, and the characters each has (#62). */
export const fontCoverage = (id: string) => unwrap(commands.fontCoverage(id));

/** Every font family this build offers, and whether it is installed (G7, S4.1). */
export const fontFamilies = () => unwrap(commands.fontFamilies());

/**
 * Downloads and mounts a family, returning the job doing it.
 *
 * Resolves when the download has *started*: 48 MB is minutes, and what happens to it afterwards
 * arrives on the jobs channel where the bar can show progress and offer to cancel.
 */
export const installFont = (id: string) => unwrap(commands.installFont(id));

/**
 * Converts font files into glyphs, as a job (D9, #59). Rejects when one of them cannot be converted.
 *
 * Resolves, once it has started, to the variable fonts among them: only their default instance is
 * converted.
 */
export const addFonts = (paths: string[]) => unwrap(commands.addFonts(paths));

/** Writes installed fonts as one `.tar.gz` or `.zip`, whichever `target` is named (#61). */
export const exportFonts = (ids: string[], target: string) => unwrap(commands.exportFonts(ids, target));

/** Removes a family. Reports whether one was there. */
export const removeFont = (id: string) => unwrap(commands.removeFont(id));

// -- style ------------------------------------------------------------------------------------

/**
 * The project's style, as the recipe it is rendered from (S4.2, [Q36]).
 *
 * Not a MapLibre style: a preset, the adjustments over it, and whatever layers were changed by
 * hand. `renderStyle` in `lib/style` turns one into a style, because the generator lives here.
 *
 * [Q36]: ../../../docs/decisions.md
 */
export const style = () => unwrap(commands.style());

/** Switches which style the project starts from (D1). Returns the recipe as it now stands. */
export const setStyleTheme = (graph: number, theme: string) => unwrap(commands.setStyleTheme(graph, theme));

/**
 * Corrects what the source's tiles are being read as (S6.1).
 *
 * `null` hands the question back to `sourceKind`'s own reading, which is where it starts. Stored as
 * the *correction* rather than the answer, so a container that later gains a `tile_schema` is read
 * better rather than being stuck with what was cached about it.
 */
export const setStyleKind = (graph: number, kind: SourceKind | null) => unwrap(commands.setStyleKind(graph, kind));

/** Sets the whole raster adjustment at once (S6.3, D11). Same gesture rule as `setStyleRecolor`. */
export const setStyleRaster = (graph: number, raster: RasterAdjust) => unwrap(commands.setStyleRaster(graph, raster));

/** Sets the draw order, bottom first (S6.5). The whole list, not a move. */
export const setStyleOrder = (order: Segment[]) => unwrap(commands.setStyleOrder(order));

/** Switches one path of the layer tree on or off - the eye, at whatever depth it was pressed. */
export const setLayerHidden = (graph: number, path: string, hidden: boolean) =>
	unwrap(commands.setLayerHidden(graph, path, hidden));

/** Sets the hillshade settings for an elevation source (S6.6, D12). */
export const setStyleHillshade = (graph: number, shade: Hillshade) => unwrap(commands.setStyleHillshade(graph, shade));

/** Clears a source's overrides for layers its style no longer has (S6.7). */
export const pruneStyleOverrides = (graph: number, present: string[]) =>
	unwrap(commands.pruneStyleOverrides(graph, present));

/**
 * Sets the whole global recolouring at once (D1, D5).
 *
 * Call this when a gesture *ends*, not while it runs: the core records an undo entry per call, and
 * a colour drag that called it per frame would bury the stack. Preview locally in between.
 */
export const setStyleRecolor = (graph: number, recolor: Recolor) => unwrap(commands.setStyleRecolor(graph, recolor));

/** What Studio can write a style as - the save dialog's filters come from here. */
export const styleFormats = () => commands.styleFormats();

/**
 * Writes a style to a path the user chose (S4.6, D8).
 *
 * The webview supplies the text because the generator lives here; the core checks the destination
 * and writes it atomically, the way a `.vpl` is saved.
 */
export const exportStyle = (path: string, contents: string) => unwrap(commands.exportStyle(path, contents));

/**
 * Writes the style with the glyphs and sprites it names beside it (D8, S4.6).
 *
 * `contents` must already carry the bundle's relative asset URLs - `forExport(style, 'bundled')`.
 * Resolves to the font stacks nothing had, which is a thing to say rather than a failure.
 */
export const exportStyleBundle = (target: string, zip: boolean, contents: string, fonts: string[]) =>
	unwrap(commands.exportStyleBundle(target, zip, contents, fonts));

/** Changes one layer, or resets it by passing an empty patch (D3). */
export const setLayerOverride = (graph: number, layer: string, patch: LayerOverride) =>
	unwrap(commands.setLayerOverride(graph, layer, patch));

// -- sources ---------------------------------------------------------------------------------

/**
 * Opens a container and mounts it on the embedded server (A1). Does not touch the pipeline.
 *
 * `onProgress` hears each step of the open and how far it has got (#21). It hears nothing once the
 * open has settled, even if a message is still on its way: by then the bar says something else.
 */
export async function openContainer(
	source: string,
	onProgress: (progress: OpenProgress) => void = () => {}
): Promise<OpenedContainer> {
	let settled = false;
	const channel = new Channel<OpenProgress>();
	channel.onmessage = (progress) => {
		if (!settled) onProgress(progress);
	};
	try {
		return await unwrap(commands.openContainer(source, channel));
	} finally {
		settled = true;
	}
}

/** Recently opened sources, newest first (A7). */
export const recentSources = () => unwrap(commands.recentSources());

export const forgetRecent = (source: string) => unwrap(commands.forgetRecent(source));

// -- analysis --------------------------------------------------------------------------------

/** Walks every tile size of a graph's output, as a job (S14.1). Refused for a transformed output. */
export const measureSizes = (graph: number) => unwrap(commands.measureSizes(graph));

/** Serves a heat map of a graph's tile sizes, squares no deeper than `deepest`, on a ramp ending at `max` bytes (S14.3). */
export const mountHeat = (graph: number, deepest: number, colours: string[], max: number) =>
	unwrap(commands.mountHeat(graph, deepest, colours, max));
export const unmountHeat = (graph: number) => unwrap(commands.unmountHeat(graph));
/** One tile's stored size, from the index - `null` where there is none. */
export const tileBytes = (graph: number, z: number, x: number, y: number) => unwrap(commands.tileBytes(graph, z, x, y));
/** Reads what a graph's vector tiles hold, layer by layer per level, as a job - a sample unless `full` (S14.7). */
export const scanContents = (graph: number, full: boolean) => unwrap(commands.scanContents(graph, full));
/** The drawn tile at `z/x/y` in brief, for the map's popup (S14.6). */
export const summariseTile = (graph: number, z: number, x: number, y: number) =>
	unwrap(commands.summariseTile(graph, z, x, y));
/** The drawn tile at `z/x/y` taken apart - `null` where the source has none (S14.4). */
export const dissectTile = (graph: number, z: number, x: number, y: number) =>
	unwrap(commands.dissectTile(graph, z, x, y));

// -- the file dialog ---------------------------------------------------------------------------

/** Home, the desktop, documents and downloads - those that exist. */
export const browsePlaces = () => commands.browsePlaces();

/** A folder on this computer, or - given `null` - the one the dialog was last in, or home. */
export const browseLocal = (path: string | null) => unwrap(commands.browseLocal(path));

/**
 * A folder on a server, or - given `null` - the one last browsed there, or where it signs in to.
 *
 * `password` and `remember` are for a WebDAV server: what was typed, `null` to sign in with the one
 * already kept, and whether to keep it in the keychain.
 */
export const browseRemote = (server: Server, path: string | null, password: string | null = null, remember = false) =>
	unwrap(commands.browseRemote(server, path, password, remember));

/** Where the file dialog was, and the servers it knows. */
export const browsing = () => unwrap(commands.browsing());

/** Keeps where the dialog was when something was chosen. */
export const rememberBrowsing = (tab: string, folder: string | null, server: SavedServer | null) =>
	unwrap(commands.rememberBrowsing(tab, folder, server));

/** Takes a server off the dialog's list. */
export const forgetServer = (server: Server) => unwrap(commands.forgetServer(server));

// -- views -----------------------------------------------------------------------------------

export const listViews = () => unwrap(commands.listViews());
export const saveView = (view: Parameters<typeof commands.saveView>[0]) => unwrap(commands.saveView(view));
export const deleteView = (name: string) => unwrap(commands.deleteView(name));

/** Reorders by name and returns the order the core settled on, which is the one to render. */
export const reorderViews = (order: string[]) => unwrap(commands.reorderViews(order));

// -- layout ----------------------------------------------------------------------------------

/** The remembered pane layout. Durable state lives in the core, never the webview (Q16). */
export const getLayout = () => unwrap(commands.layout());

/** Persists the layout and returns what was actually stored - the core clamps the widths. */
export const setLayout = (layout: Parameters<typeof commands.setLayout>[0]) => unwrap(commands.setLayout(layout));

// -- VPL -------------------------------------------------------------------------------------

/** Parses VPL into a tree with spans. Rejects with a `VplError` carrying the position. */
export const vplParse = (text: string) => unwrap(commands.vplParse(text));

/**
 * Sets the value at `span`.
 *
 * The quoting is decided by the core, never here - a second implementation of VPL's quoting rules
 * in TypeScript is exactly what would drift.
 */
export const vplSetValue = (text: string, span: Parameters<typeof commands.vplSetValue>[1], value: string) =>
	unwrap(commands.vplSetValue(text, span, value));

/** Sets a parameter by node, which is how a multi-part value and an absent parameter are both set. */
export const vplSetProperty = (
	text: string,
	span: Parameters<typeof commands.vplSetProperty>[1],
	key: string,
	values: string[]
) => unwrap(commands.vplSetProperty(text, span, key, values));

/** What is wrong with a feature expression and where, its tokens, and what it reads. */
export const vplCheckExpression = (text: string) => commands.vplCheckExpression(text);

/** Adds an operation to the chain, right after the node whose name occupies `span`. */
export const vplInsertNode = (text: string, span: Parameters<typeof commands.vplInsertNode>[1], operation: string) =>
	unwrap(commands.vplInsertNode(text, span, operation));

/** Adds an operation right before the node whose name occupies `span` - the start of a branch. */
export const vplInsertNodeBefore = (
	text: string,
	span: Parameters<typeof commands.vplInsertNodeBefore>[1],
	operation: string
) => unwrap(commands.vplInsertNodeBefore(text, span, operation));

/** Gives a node another source holding just `operation` - a branch, a layer of a stack. */
export const vplAddSource = (text: string, span: Parameters<typeof commands.vplAddSource>[1], operation: string) =>
	unwrap(commands.vplAddSource(text, span, operation));

/** Gives the node whose name occupies `span` a copy of another pipeline as a source: a file's, or a graph's. */
export const insertPipeline = (
	graph: number,
	span: Parameters<typeof commands.insertPipeline>[1],
	from: Parameters<typeof commands.insertPipeline>[2]
) => unwrap(commands.insertPipeline(graph, span, from));

/** Makes everything up to the node whose name occupies `span` the first source of a new `operation`. */
export const vplCombine = (text: string, span: Parameters<typeof commands.vplCombine>[1], operation: string) =>
	unwrap(commands.vplCombine(text, span, operation));

/** Puts a node's only source in the place of the node. */
export const vplKeepSource = (text: string, span: Parameters<typeof commands.vplKeepSource>[1]) =>
	unwrap(commands.vplKeepSource(text, span));

/** Puts a node's source in another place among them. Refused for the branches of a `vector_branch`. */
export const vplMoveSource = (
	text: string,
	span: Parameters<typeof commands.vplMoveSource>[1],
	from: number,
	to: number
) => unwrap(commands.vplMoveSource(text, span, from, to));

/** Takes a source out of a node, with everything in it. */
export const vplRemoveSource = (text: string, span: Parameters<typeof commands.vplRemoveSource>[1], index: number) =>
	unwrap(commands.vplRemoveSource(text, span, index));

/** Removes a node and the separator that joined it. Refused when it would empty the pipeline. */
export const vplRemoveNode = (text: string, span: Parameters<typeof commands.vplRemoveNode>[1]) =>
	unwrap(commands.vplRemoveNode(text, span));

/** Removes the property at `span`. This is what clearing a field means (see `NodeCard`). */
export const vplRemoveProperty = (text: string, span: Parameters<typeof commands.vplRemoveProperty>[1]) =>
	unwrap(commands.vplRemoveProperty(text, span));

/** How to paint the text and what is wrong with it - one parse, so the two cannot disagree. */
export const vplReview = (text: string) => unwrap(commands.vplReview(text));

/** Every operation and its parameters. Build-time information, so it is fetched once. */
export const vplOperations = () => commands.vplOperations();

// -- imports ---------------------------------------------------------------------------------

/** Every way this build can bring data in (S3.2). Build-time information, so it is fetched once. */
export const importKinds = () => commands.importKinds();

/** Which kind a path belongs to, or null for a file Studio has no way in for. */
export const importKindFor = (path: string) => commands.importKindFor(path);

/**
 * How to open a chosen source, having read it when its name was not enough.
 *
 * Not `importKindFor`, which answers for a name alone - that is the right question for a dialog
 * filter and the wrong one at the moment somebody has actually picked something.
 */
export const importOpening = (source: string) => commands.importOpening(source);

/**
 * The read node a chosen file becomes, quoting included - and, for a CSV, its coordinate columns
 * already filled in when the header names them unambiguously (S3.4). Both are the core's decisions.
 */
export const importReadNode = (kindId: string, path: string) => unwrap(commands.importReadNode(kindId, path));

/** What every node's fields could be set to, keyed by the node's path (S3.4). */
export const fieldSuggestions = (graph: number) => unwrap(commands.fieldSuggestions(graph));

// -- the pipeline ----------------------------------------------------------------------------

/** Every graph in the project, in the order the pane shows them (Q32). */
export const listGraphs = () => unwrap(commands.graphs());

/** One graph in full, or null once it has been removed. */
export const getGraph = (id: number) => unwrap(commands.graph(id));

/** Creates a graph. The core names it after `source` - one rule for every way in ([Q35]). */
export const addGraph = (source: string | null, text: string) => unwrap(commands.addGraph(source, text));

export const removeGraph = (id: number) => unwrap(commands.removeGraph(id));

/** Renames a graph and returns the name it took. Refused when another graph has it. */
export const renameGraph = (id: number, name: string) => unwrap(commands.renameGraph(id, name));

/** Replaces a graph's text. `kind` decides undo granularity - only the caller knows which this is. */
export const setGraph = (id: number, text: string, kind: Parameters<typeof commands.setGraph>[2] = 'structured') =>
	unwrap(commands.setGraph(id, text, kind));

/** Opens a `.vpl` file as this window's pipeline (C9). Paths inside resolve against the file. */
export const openVpl = (path: string) => unwrap(commands.openVpl(path));

/** Writes a graph to a `.vpl` file and remembers it as that graph's file. */
export const saveVpl = (graph: number, path: string) => unwrap(commands.saveVpl(graph, path));

/**
 * Builds a graph's *effective* pipeline and mounts it under its own name (Q32, [Q49]).
 *
 * Effective means the document minus the nodes whose eyes are off. Three answers rather than tiles
 * or nothing: `notDrawn` and `superseded` both produce no tiles and want opposite things done about
 * the ones already on the map - see [`Mounted`].
 */
export const mountGraph = (graph: number) => unwrap(commands.mountGraph(graph));

/**
 * Forgets every build and read source this window holds, so the next `mountGraph` of each graph
 * reads its source again - the core's half of Map → Reload Map.
 */
export const forgetBuilds = () => commands.forgetBuilds();

/** Switches a graph on or off ([Q49]). Durable: it is in `project.yaml`. */
export const setGraphEnabled = (graph: number, enabled: boolean) => unwrap(commands.setGraphEnabled(graph, enabled));

/**
 * Switches one node on or off ([Q49]). Session-only, and refused for the node a chain starts with
 * and for the last source of a composite that is on.
 */
export const setNodeEnabled = (graph: number, path: number[], enabled: boolean) =>
	unwrap(commands.setNodeEnabled(graph, path, enabled));

/**
 * Steps back, or forward again. Null when there is nowhere to go.
 *
 * One stack across every graph (Q32), so what comes back may belong to a graph other than the one
 * being edited - which is why it returns the whole document rather than just its text.
 */
export const undo = () => unwrap(commands.undo());

/** Whether undo and redo have anywhere to go - for after a style edit, which answers with the style. */
export const historySteps = () => unwrap(commands.historySteps());
export const redo = () => unwrap(commands.redo());
