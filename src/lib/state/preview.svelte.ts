/**
 * Keeping the map showing what the pipeline produces (M4, C3, [Q32]).
 *
 * This is the rule that connects two things which otherwise do not know about each other: the
 * document being edited, and the tiles on screen. It lived in `App.svelte` as four functions two
 * hundred lines apart, and the rules below were enforced by the order of statements inside them -
 * true, but not visible from any one call site, and not testable at all.
 *
 * Four of those rules are the reason this is a module:
 *
 * * **The old layer comes off before the new name goes on.** Taking a mount off the map needs the
 *   name it went on under, and there is only ever one such name; overwriting it first leaks a layer
 *   that nothing can remove afterwards.
 * * **A superseded build touches nothing.** Editing again cancels the build that is now out of
 *   date, and the cancelled one must not write its result over the newer one on its way out.
 * * **An invalid document is not built at all**, and still has to quiet the status bar - nothing
 *   downstream will clear the "Opening …" the caller set.
 * * **A graph that stops serving tiles stops being drawn**, in both senses: its entry leaves the
 *   stack, and the record of what this module would draw for it goes with it. Half of that is how
 *   a graph switched off went on drawing - see [`hairlines`].
 *
 * **What takes the layers off, when `forget` cannot.** `forget` has no map, deliberately, and does
 * not need one: everything that changes `built` changes what the stack composes to, so a restyle
 * follows - and `setStyle` discards every layer added to the style it replaces. What `forget` must
 * do is make sure [`restore`] does not put them back, which is what clearing the record is for.
 * `clear` and `refresh` do hold a map, and take the layers off directly rather than waiting.
 *
 * **What this does not own: the map, or the status bar.** The map is created by `MapCanvas` and
 * bound by `App`, so it arrives as an argument. The bar is told what happened rather than written
 * to, because "what the preview did" and "what the application is saying" are different questions -
 * and a function that returns its outcome can be tested, where one that sets a status cannot.
 *
 * [Q32]: ../../../docs/decisions.md
 */

import type { Map as MaplibreMap } from 'maplibre-gl';
import { addContainerToMap, fitToBounds, removeContainerFromMap, viewInside } from '../map/add-source';
import { whyNotRenderable } from '../map/tile-format';
import { walk } from '../vpl/nodes';
import {
	mountGraph,
	openContainer,
	type DocumentView,
	type OpenedContainer,
	type OpenProgress,
	type Preview
} from '../ipc/commands';

/** What a refresh did, for the caller to say in the status bar. */
export type Refreshed =
	/** On the map. The bar can go quiet. */
	| { kind: 'shown' }
	/**
	 * There was nothing to build on - no map yet, or no graph. Nothing happened, so nothing is
	 * said: this is the reload case, where the document is back from the core before the map
	 * exists, and whatever the bar is reporting is still in progress.
	 */
	| { kind: 'unavailable' }
	/** There was a graph, and it was not built. The bar should stop claiming to be working on it. */
	| { kind: 'nothing' }
	/** A newer build owns the map. Leave the bar alone: that build is still working. */
	| { kind: 'superseded' }
	/** Built, but the map cannot draw this format. */
	| { kind: 'unrenderable'; message: string };

/** What a refresh needs to know that this module does not own. */
export interface Context {
	map: MaplibreMap | undefined;
	pipeline: DocumentView | null;
	/**
	 * Whether a style recipe is drawing these tiles - asked as a function, not passed as a value.
	 *
	 * It depends on the preview this call is about to produce, so the answer before the build is the
	 * previous preview's and would put hairlines over a styled map every other refresh.
	 */
	styled: () => boolean;
	/**
	 * Whether this window already knows where it is looking.
	 *
	 * True when the core handed back a camera for this project - which is what a *reloaded* window
	 * gets and a new one does not ([Q48](../../../docs/decisions.md), S7.4). Framing the data over
	 * the top of it would undo the one thing a reload is supposed to preserve.
	 */
	restored: boolean;
}

/**
 * Everything this module holds, as one record.
 *
 * **Together, so `reset` cannot fall behind them.** These were four separate `let`s and the test
 * seam listed them by hand - which it got wrong once already: `built` arrived with the source stack
 * (S6.5) and was not added there, so graphs mounted by one case were still in the stack for the
 * next. Naming them once means a field added next year is reset by the line that already exists.
 */
function empty() {
	return {
		/** The opened containers, each with the read node it corresponds to (Q22). */
		containers: [] as OpenedContainer[],

		/**
		 * The preview this module draws as hairlines, and whether they are on the map right now.
		 *
		 * **One record, because it used to be two and they could disagree.** `last` was "the preview
		 * that was built" and `mountedName` was "what is on the map", and only the second was ever
		 * cleared - so `forget` and `clear` left the first pointing at a graph that had just been
		 * switched off or deleted, and the next style swap put its tiles back through [`restore`].
		 * Since switching a graph off does not unmount it on the server, those tiles really did come
		 * back.
		 *
		 * `onMap` is false between a build and the layers going on, and stays false for a preview a
		 * style is drawing - the recipe's own source and layers are on the map then, and they are not
		 * this module's to take off again.
		 */
		hairlines: null as { preview: Preview; onMap: boolean } | null,

		/**
		 * Every graph built this session, by name ([S6.5](../../../docs/history.md)).
		 *
		 * **What the stack is drawn from.** A style names several sources now, so the map needs every
		 * graph's tiles and not only the one being edited. Built once - [`mountAll`] does it when a
		 * project opens, where a person already expects to wait - and refreshed one at a time
		 * afterwards, so typing costs exactly what it costs today rather than a job per graph per
		 * keystroke.
		 */
		built: {} as Record<string, Preview>,

		/**
		 * Whether the camera has already been sent to the data.
		 *
		 * Its own field rather than a reading of the one above, because the rule it decides - "frame
		 * the data when it first appears, and never again" - is about what a person can *see*. A
		 * styled preview counts even though this module drew none of it, so asking whether the
		 * hairlines are on the map would refit the map the moment a style was switched off.
		 */
		framed: false,

		/**
		 * Whether someone has just opened data, so the next build that draws should frame it - over
		 * whatever the camera was doing ([`frameNext`]).
		 *
		 * **Held until a build draws, not spent on the next call.** A build superseded on its way is
		 * not the one that shows the data, and a source whose node is still missing a field shows
		 * nothing until the field is filled in: the first sight of it is the moment to look at it.
		 */
		reframe: false
	};
}

let held = $state(empty());

/** The sources `syncContainers` is to read again, though it has them - see `rereadContainers`. */
let outdated: string[] = [];

/**
 * Opens a container and remembers it.
 *
 * Does not put it on the map - the map shows what the *pipeline* produces (C3), and a container is
 * only ever an input to that.
 *
 * `onProgress` hears how far the open has got, for the caller to show (#21).
 */
async function mount(source: string, onProgress?: (progress: OpenProgress) => void): Promise<OpenedContainer> {
	const result = await openContainer(source, onProgress);
	held.containers = [...held.containers.filter((c) => c.info.source !== result.info.source), result];
	return result;
}

/**
 * Takes this module's layers off the map, if any are on it.
 *
 * Leaves the record itself alone: `restore` puts the same preview back after a style swap, so what
 * changes here is only whether the layers are currently drawn. The callers that mean "and never
 * again" clear the record themselves.
 */
function takeOff(map: MaplibreMap | undefined): void {
	if (!held.hairlines?.onMap) return;
	if (map) removeContainerFromMap(map, held.hairlines.preview.name);
	held.hairlines = { preview: held.hairlines.preview, onMap: false };
}

/**
 * Forgets a graph's tiles - for one that has been removed, switched off, or emptied.
 *
 * A free function rather than only a method, because `rebuild` below has to call it: a graph that
 * comes back `notDrawn` has just stopped serving anything, and the entry it left in the stack is
 * what the map would otherwise go on drawing.
 *
 * **The hairlines go with the entry.** Without this the record survived its graph, and the next
 * style swap drew it again - see [`hairlines`]. Taking the layers off is left to the restyle that
 * follows, which is why this needs no map: see the invariant in the module header.
 */
function forget(name: string): void {
	if (held.hairlines?.preview.name === name) held.hairlines = null;
	if (!(name in held.built)) return;
	const next = { ...held.built };
	delete next[name];
	held.built = next;
}

export const preview = {
	get containers(): OpenedContainer[] {
		return held.containers;
	},

	/** The preview this module would draw as hairlines, or `null` when there is none. */
	get hairlines(): Preview | null {
		return held.hairlines?.preview ?? null;
	},

	/** Every graph built this session, by name - the stack a style is composed over (S6.5). */
	get built(): Record<string, Preview> {
		return held.built;
	},

	/**
	 * Builds every graph that has not been built yet.
	 *
	 * **Called when a project opens, not on every refresh.** Building all of them each time the text
	 * changed would be a job apiece for tiles nobody is editing, which is the cost
	 * `refresh` deliberately avoided before anything drew more than one source.
	 *
	 * Failures are per graph and silent here: one graph that will not build must not stop the others
	 * arriving, and the one being edited reports its own problems through `refresh`.
	 */
	async mountAll(ids: number[]): Promise<void> {
		// Only the tiles matter here: a graph switched off and a build that was superseded both leave
		// this with nothing to file, and neither is news to a stack that is not on screen.
		//
		// Each is filed as it arrives, not all of them once the slowest is there: a graph removed or
		// renamed meanwhile would come back with the rest.
		await Promise.all(
			ids.map(async (id) => {
				const mounted = await mountGraph(id).catch(() => null);
				if (mounted?.type === 'tiles') held.built = { ...held.built, [mounted.preview.name]: mounted.preview };
			})
		);
	},

	/**
	 * Rebuilds one graph, whatever it now produces ([Q49]).
	 *
	 * For a change to *what a graph is* rather than to which graph is on screen: switching a node
	 * off changes the tiles served under that graph's name, and the stack has to follow even when
	 * the graph is not the one being edited.
	 *
	 * **`notDrawn` takes the entry out**, which is what this said it did and did not do: switching a
	 * graph's last node off empties it, the build comes back with no tiles, and the entry left behind
	 * is a source the stack goes on drawing from tiles the graph no longer produces. `superseded` is
	 * the opposite case and leaves everything alone - a newer build of this graph is still running,
	 * and its answer is the one to keep.
	 *
	 * The name comes in rather than off the result, because a build with no tiles carries none.
	 */
	async rebuild(id: number, name: string | null): Promise<void> {
		const mounted = await mountGraph(id).catch(() => null);
		if (!mounted) return;
		if (mounted.type === 'tiles') held.built = { ...held.built, [mounted.preview.name]: mounted.preview };
		else if (mounted.type === 'notDrawn' && name !== null) forget(name);
	},

	/** Forgets a graph's tiles - for one that has been removed, or switched off. */
	forget,

	/**
	 * Has `syncContainers` read every container again - for a reload, after which what the inspector
	 * says about one must be what the file says now.
	 *
	 * **What is known stays up until the new answer is in** (the invariant in docs/ui.md): forgetting
	 * them here took the inspector's inputs away for as long as the files took to open, and moved
	 * everything under them twice.
	 */
	rereadContainers(): void {
		outdated = held.containers.map((c) => c.info.source);
	},

	/** Opens a container and remembers it. See `mount`. */
	mount,

	/**
	 * Builds what the map should show, and puts it there.
	 *
	 * This is what "instantly see the result" means (M4): changing the pipeline changes the tiles
	 * rather than a number in a form. **Which** pipeline is the eyes' to say ([Q49]): the core
	 * builds the graph's effective document, so what arrives here is the pipeline whose nodes are
	 * switched on - under the graph's own name, like any other graph in the stack.
	 */
	async refresh({ map, pipeline, styled, restored }: Context): Promise<Refreshed> {
		if (!map || !pipeline) return { kind: 'unavailable' };

		// **A document that does not validate is not built.** `+ operation…` inserts a node with its
		// required parameters unset by design - [Q33] decided that "required" is said by the field
		// being present and empty - so an invalid document is the ordinary state one second after
		// adding an operation, not an exceptional one. Building it anyway replaced a diagnostic that
		// names the node and the missing parameter with whatever the builder happened to say on its
		// way out, in the status bar, where it is furthest from the field that needs filling in.
		//
		// The map keeps what it last drew, which is what already happens while the text does not
		// parse. What the user is meant to look at is the empty field in the node they just added.
		if (pipeline.diagnostics.length > 0) return { kind: 'nothing' };

		// The build is a job in the runner's `latest` lane, so **editing again stops the build that
		// is now out of date** rather than leaving it to finish. That also removes the token this
		// used to carry: which preview is current is the runner's to know, and a second answer to
		// that question in here could only ever disagree with it.
		//
		// [Q32] wants every graph mounted so a style can name them all. That arrives with the style
		// at S4 - until something renders them, building every graph on every refresh is a job
		// apiece for tiles nobody draws. Half of it falls out already: a mount is keyed by name and
		// nothing unmounts on a graph switch, so each graph visited stays served until it is removed.
		const mounted = await mountGraph(pipeline.graph);

		// **A newer build of this graph owns the map, and this one is on its way out.** Touching
		// anything here would be a cancelled build undoing what the build that replaced it has
		// already done. The bar is that build's to set too, which is what tells this from `nothing`.
		if (mounted.type === 'superseded') return { kind: 'superseded' };

		// Stopped from the status bar: the map keeps what it has, and nothing else will clear the bar.
		if (mounted.type === 'stopped') return { kind: 'nothing' };

		// **The graph serves nothing, so what it drew is stale.** Switched off, switched off down to
		// nothing, or gone. This used to be indistinguishable from the case above and therefore had
		// to leave the map alone, which is how a graph whose eye had just been closed went on drawing
		// until something else happened to replace the style.
		if (mounted.type === 'notDrawn') {
			// The record goes too, not just the layers: there is nothing here for `restore` to put back
			// after the style swap that this is about to cause.
			takeOff(map);
			held.hairlines = null;
			return { kind: 'nothing' };
		}

		const result = mounted.preview;

		// **Whether anything was already drawn, read before it is cleared.** It decides the camera
		// below, and two lines from now the answer is gone.
		const wasFramed = held.framed;
		const asked = held.reframe;

		// Off the map before the record is overwritten - afterwards there is nothing left to remove it
		// with, and the layer stays on the map for the rest of the session.
		takeOff(map);

		held.hairlines = { preview: result, onMap: false };
		// The edited graph's entry in the stack follows what was just built, so the map shows the
		// edit rather than what this graph looked like when the project opened.
		held.built = { ...held.built, [result.name]: result };
		held.framed = true;
		held.reframe = false;

		// **The camera moves when tiles first appear, and never again on its own.** Every edit to
		// the VPL rebuilds the preview, so refitting here would drag the map back to the data's
		// extent on every keystroke that parses - panning somewhere to look at a change and being
		// thrown out of it. Framing the data again is a deliberate act with a button of its own.
		//
		// **Before the question of who draws the tiles**, which this used to sit after. Framing is
		// not one of the things a recipe takes over: whether the map is drawn by a style or by the
		// hairlines below, the first sight of data is the moment to look at it. Sitting below the
		// early return meant a window opened at null island and stayed there - and since S6.2
		// derives a style for very nearly everything, that was almost every window. "Reset view"
		// worked, which is what made it look like a missing gesture rather than a missing camera.
		//
		// **And not over a camera the window already has.** A reloaded window comes back to where it
		// was looking; a new one has nothing to come back to, so the data decides.
		//
		// **Unless someone just opened it** ([`frameNext`]): opening a source is asking to look at it,
		// in a window that has been looking elsewhere as much as in a new one. Animated when the map
		// was already showing something, so the move reads as one; instant onto an empty map.
		//
		// **Not when the view already lies inside it** (#45): the camera stays where the person was
		// working. Opening the world's elevation again from a mountain at z12.5 framed the world.
		const bbox = result.info.bbox;
		const covered = asked && bbox && viewInside(map, bbox, result.info);
		const frame = (asked && !covered) || (!wasFramed && !restored);
		if (frame && bbox) fitToBounds(map, bbox, asked && wasFramed, result.info);

		// The hairlines are what a *styled* map does not need: when the recipe renders these tiles,
		// its own layers draw them and a line over the top would be a second opinion (S4.3). Asked
		// after the build, because the answer is about the preview the build just produced.
		//
		// Nothing is mounted in that case - the recipe's own source and layers are, and they are not
		// this module's to take off again.
		if (styled()) return { kind: 'shown' };

		// A format the map cannot draw is a thing to say, not a blank map with errors in the console
		// - which is what it used to be.
		if (!addContainerToMap(map, result)) {
			return { kind: 'unrenderable', message: whyNotRenderable(result.info.tileFormat) };
		}

		held.hairlines = { preview: result, onMap: true };
		return { kind: 'shown' };
	},

	/**
	 * Makes the containers match what the pipeline reads.
	 *
	 * The read nodes are the sources (Q22), so editing one - pointing `filename` somewhere else, or
	 * deleting a node - has to move the map with it. Without this the document and the picture drift
	 * apart, which is the one thing merging the modes was meant to prevent.
	 *
	 * `onOpening` is called before each container that has to be read, which is not always instant:
	 * a remote one reads its index over the network. `onProgress` then hears how far that one has got.
	 */
	async syncContainers(
		pipeline: DocumentView,
		onOpening: (source: string) => void,
		onProgress?: (progress: OpenProgress) => void
	): Promise<void> {
		// A plain Set, not `SvelteSet`: this is a local working set inside one call, never held in
		// `$state` and never read reactively, so there is nothing for a reactive wrapper to do.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const wanted = new Set<string>();
		for (const { node } of walk(pipeline.pipeline)) {
			if (node.name !== 'from_container') continue;
			const property = node.properties.find((p) => p.key === 'filename');
			if (property?.value.kind === 'single' && property.value.value) wanted.add(property.value.value);
		}

		held.containers = held.containers.filter((c) => wanted.has(c.info.source));

		for (const source of wanted) {
			const known = held.containers.some((c) => c.info.source === source);
			if (known && !outdated.includes(source)) continue;
			onOpening(source);
			if (!known) {
				await mount(source, onProgress);
				continue;
			}
			outdated = outdated.filter((other) => other !== source);
			try {
				const again = await openContainer(source, onProgress);
				// In its place, so the order of several is the same after a reload as before it.
				held.containers = held.containers.map((c) => (c.info.source === source ? again : c));
			} catch (error) {
				// A file that has gone is not an input any more, whatever was known about it.
				held.containers = held.containers.filter((c) => c.info.source !== source);
				throw error;
			}
		}
	},

	/**
	 * Puts the preview back after a style swap, which discards every layer added to the old style.
	 *
	 * Not the hairlines when the recipe is drawing these tiles: they are the fallback for a preset
	 * that matches nothing, and adding them over a styled map would put a line over every feature
	 * the style just drew.
	 */
	restore(map: MaplibreMap | undefined, styled: boolean): void {
		// Whatever was on the map went with the old style, so it is no longer this module's to remove -
		// and the new style may well own a source of that same name.
		if (!held.hairlines) return;
		const { preview } = held.hairlines;
		held.hairlines = { preview, onMap: false };
		if (map && !styled && addContainerToMap(map, preview)) held.hairlines = { preview, onMap: true };
	},

	/**
	 * Frames the data the next build draws, whatever came before - for opening a source, which is
	 * asking to look at it. Without it, only a window's first data was framed, and a source opened
	 * into a window already showing something left the map where it was.
	 */
	frameNext(): void {
		held.reframe = true;
	},

	/**
	 * Takes the preview off the map and forgets it.
	 *
	 * For the case `refresh` cannot cover: with no graph left it returns early, so the layer it drew
	 * would outlive the document it came from - a map still showing tiles from a graph that is gone.
	 */
	clear(map: MaplibreMap | undefined): void {
		takeOff(map);
		held.hairlines = null;
		held.framed = false;
	},

	/** Takes everything off and forgets every graph's tiles - for a project replaced by another. */
	forgetAll(map: MaplibreMap | undefined): void {
		this.clear(map);
		held.built = {};
	},

	/**
	 * Test seam: the module is a singleton, and state from one case must not reach the next.
	 *
	 * **Every field, and it cannot be otherwise now.** This used to list them by hand and got it
	 * wrong once: `built` arrived with the source stack (S6.5) and was not added here, so graphs
	 * mounted by one case were still in the stack for the next - which a test only notices if it
	 * happens to assert on the whole of it. `empty()` is the one list of
	 * what is held.
	 */
	reset(): void {
		held = empty();
		outdated = [];
	}
};
