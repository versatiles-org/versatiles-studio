<script lang="ts">
	import Icon from '../../common/Icon.svelte';
	import type { StyleSpecification } from 'maplibre-gl';
	import type { Face, LayerOverride } from '../../ipc/commands';
	import { covers, tree, type Group, type Node } from './tree';
	import { canMove, step, type Range } from './move';
	import LayerRow from './LayerRow.svelte';
	import { filledIn } from '../../map/style';
	import Note from '../../common/Note.svelte';
	import type { Vocabulary } from '../../state/vocabulary.svelte';
	import { keysOf } from '../pipeline/expression';
	import type { Words } from './operators';
	import type { Change } from './properties';

	// What the map paints, project-wide ([the layer stack](../../../../docs/layers.md)).
	//
	// **The layer tree left the Style pane.** Style says how one source is *drawn* - its preset and
	// the adjustments over it - and contributes layers; where those layers land is a question about
	// the whole map, and the whole map is one ordered list. Keeping the tree per source was what made
	// "OSM, then my data, then OSM's labels" impossible to say.
	//
	// **Rows come from the composition, not from a recipe.** `composeStyle` already walks the stack in
	// paint order and knows which source each layer came from, so this draws what is on the map
	// rather than a second opinion about it.
	//
	// **Top of the map first.** The rows arrive in paint order, bottom first, and the tree keeps that
	// order because `move.ts` reasons in it; every list here is rendered reversed, so the first row on
	// screen is what is drawn over everything else - the way the Sources list reads, and the way a
	// person thinks of a stack. "Move up" is then up the screen *and* up the map (S10.2).
	//
	// **↑/↓ before dragging.** A drag in a tall collapsible tree is the hardest interaction here -
	// autoscroll, drop indicators at four depths, and no keyboard path at all - and it is not the
	// gesture that has to exist first. Two buttons reach every arrangement the model can hold, from a
	// keyboard, today; the drag is the fast path over the same `move.ts`.
	let {
		rows = [],
		sources = {},
		choosing = () => false,
		vocabulary,
		faces = null,
		actions
	}: {
		/** Every drawn layer in paint order, from `Composed.rows`. */
		rows?: { id: string; ownId: string; source: string; type: string; hidden: string | null }[];
		/** What each source is, by name: its graph, its own style, and what was changed about it. */
		sources?: Record<
			string,
			{ graph: number; hidden: string[]; overrides: Record<string, LayerOverride>; style: StyleSpecification | null }
		>;
		/** Whether this layer's colour is being chosen, in the panel beside the pane. */
		choosing?: (source: string, layer: string) => boolean;
		/** What a source's tiles hold, for the expression helper (#55) - see `vocabulary.svelte.ts`. */
		vocabulary?: (graph: number, source: string) => Vocabulary;
		/** The faces a label can be drawn in (#58) - see `fonts.svelte.ts`. */
		faces?: Face[] | null;
		actions: {
			/** The eye on a group - a path within one source ([Q36] keeps it sparse). */
			setHidden: (graph: number, path: string, hidden: boolean) => void;
			setOverride: (graph: number, layer: string, patch: LayerOverride) => void;
			/** Shows a layer in other paint or layout without recording it, or stops (`null`). */
			previewPaint: (graph: number, source: string, layer: string, change: Change | null) => void;
			/** Records a layer's own paint or layout as one undo step (Q77). */
			commitPaint: (graph: number, source: string, layer: string, change: Change) => void;
			/** The swatch of a layer was pressed, which opens the panel beside it - or closes it. */
			colour: (graph: number, source: string, layer: string, swatch: HTMLElement) => void;
			/** Clicking a row selects its source, so Pipeline and Style follow the one selection. */
			select: (graph: number) => void;
			/** Moves the rows `[from, to)` to the gap at `at` - the whole reorder, as one gesture. */
			reorder: (range: Range, at: number) => void;
			/** Reads a source's property values, which the expression helper offers. */
			scan?: (graph: number, source: string) => void;
		};
	} = $props();

	let query = $state('');

	/// **Filtering hides rows; it does not regroup them.** A tree built from a filtered list would
	/// join runs that are not adjacent on the map - which is the one thing this tree promises not to
	/// do - so the whole stack is built and the query decides what is drawn from it.
	const stack = $derived(tree(rows));

	const needle = $derived(query.trim().toLowerCase());
	const matches = (node: Node): boolean => {
		if (!needle) return true;
		if (node.kind === 'layer') return `${node.ownId} ${node.source}`.toLowerCase().includes(needle);
		return node.label.toLowerCase().includes(needle) || node.children.some(matches);
	};

	/// Which groups are open, by the identity of the node in the stack rather than by its path: two
	/// runs of one category are two rows, and opening one must not open the other.
	let open = $state<Record<string, boolean>>({});

	/// The rows of one level, top first, each with a key that goes where the row goes.
	///
	/// **Which of its name it is, and not which row it is**: moving an open group, or adding a source over
	/// it, gave it a new place, and it closed.
	function keyed(list: Node[], at: string): { node: Node; key: string }[] {
		const met: Record<string, number> = {};
		const found = list.map((node) => {
			if (node.kind === 'layer') return { node, key: node.id };
			const name = `${at}/${node.source}:${node.path}`;
			met[name] = (met[name] ?? 0) + 1;
			return { node, key: `${name}#${met[name]}` };
		});
		return found.reverse();
	}

	/// **A filter opens what it found.** A match nobody can see is not a match, and the rows are
	/// collapsed by default - so while a query is running, a branch is open if the thing that matched
	/// is below it. A branch that matched by its own name stays as it is: showing the row is the
	/// answer, and opening it would bury it under everything it holds.
	const isOpen = (node: Group, key: string) => (needle ? node.children.some(matches) : (open[key] ?? false));

	const styleOf = (source: string) => sources[source]?.style ?? null;
	const specOf = (source: string, ownId: string) => styleOf(source)?.layers.find((layer) => layer.id === ownId);
	const overrideOf = (source: string, ownId: string) => sources[source]?.overrides[ownId] ?? {};
	/** The value Studio fills in on a layer, asked of the rule the map draws by (Q78). */
	const filledOf = (source: string, ownId: string) => {
		const spec = specOf(source, ownId);
		const style = styleOf(source);
		return spec && style ? filledIn(spec, style.layers, sources[source]?.overrides ?? {}) : [];
	};

	/** What a layer's features hold - its own source layer's properties - for the expression helper. */
	const wordsOf = (source: string, ownId: string): Words | undefined => {
		const graph = sources[source]?.graph;
		if (graph === undefined || !vocabulary) return undefined;
		const read = vocabulary(graph, source);
		const layer = (specOf(source, ownId) as { 'source-layer'?: string } | undefined)?.['source-layer'] ?? null;
		return {
			keys: keysOf(read.layers, layer),
			read: read.read,
			scanning: read.scanning,
			onScan: actions.scan ? () => actions.scan?.(graph, source) : undefined
		};
	};

	/// Whether an eye covers this group: the path itself, one above it, or the source's own row -
	/// whose path is empty and whose eye hides everything the source draws without stopping its build
	/// (`WHOLE_SOURCE` in `map/categories.ts`). The switch that stops a build is in the Sources pane.
	const closedOn = (node: Group) => {
		const hidden = sources[node.source]?.hidden ?? [];
		return hidden.find((path) => covers(path, node.path)) ?? null;
	};

	/// Where each node's layers sit in the stack, so a move knows what it is moving.
	///
	/// Read off the rows rather than carried down the tree: the tree is built from the same rows in
	/// the same order, so a node's range is where its first layer is and how many it has.
	const rangeOf = (node: Group): Range => {
		const start = rows.findIndex((row) => row.source === node.source && row.ownId === node.from);
		return [start, start + node.count];
	};

	const stepOf = (node: Group, direction: 1 | -1) => {
		const range = rangeOf(node);
		if (range[0] < 0) return null;
		const at = step(rows, range, direction);
		return at !== null && canMove(rows, range, at) ? { range, at } : null;
	};

	function toggleGroup(node: Group) {
		const graph = sources[node.source]?.graph;
		if (graph === undefined) return;
		const closed = closedOn(node);
		// Pressing an eye that is closed *above* this row opens the one that closed it - the row a
		// person is looking at is the row they mean, and there is nothing else this could do.
		if (closed !== null) actions.setHidden(graph, closed, false);
		else actions.setHidden(graph, node.path, true);
	}
</script>

{#snippet nodes(list: Node[], at: string, depth: number)}
	<!-- Reversed at every depth: the last layer painted is the first row read. -->
	{#each keyed(list, at) as { node, key } (key)}
		{#if matches(node)}
			{#if node.kind === 'layer'}
				<div class="row" style="--depth: {depth}">
					<LayerRow
						id={node.ownId}
						type={node.type}
						spec={specOf(node.source, node.ownId)}
						override={overrideOf(node.source, node.ownId)}
						filled={filledOf(node.source, node.ownId)}
						words={wordsOf(node.source, node.ownId)}
						{faces}
						hiddenBy={node.hidden}
						choosing={choosing(node.source, node.ownId)}
						onColour={(swatch) => {
							const graph = sources[node.source]?.graph;
							if (graph !== undefined) actions.colour(graph, node.source, node.ownId, swatch);
						}}
						onOverride={(layer, patch) => {
							const graph = sources[node.source]?.graph;
							if (graph !== undefined) actions.setOverride(graph, layer, patch);
						}}
						onPreviewPaint={(change) => {
							const graph = sources[node.source]?.graph;
							if (graph !== undefined) actions.previewPaint(graph, node.source, node.ownId, change);
						}}
						onCommitPaint={(change) => {
							const graph = sources[node.source]?.graph;
							if (graph !== undefined) actions.commitPaint(graph, node.source, node.ownId, change);
						}}
					/>
				</div>
			{:else}
				{const closed = $derived(closedOn(node))}
				{const shown = $derived(isOpen(node, key))}
				{const up = $derived(stepOf(node, 1))}
				{const down = $derived(stepOf(node, -1))}
				<div class="row list-row" style="--depth: {depth}">
					<button
						type="button"
						class="icon"
						aria-expanded={shown}
						aria-label={shown ? `Collapse ${node.label}` : `Expand ${node.label}`}
						onclick={() => (open = { ...open, [key]: !shown })}
					>
						<span class={['chevron', { open: shown }]} aria-hidden="true"><Icon name="chevron" size="1em" /></span>
					</button>
					<button
						type="button"
						class="icon eye"
						aria-pressed={closed === null}
						aria-label={closed === null ? `Hide ${node.label}` : `Show ${node.label}`}
						title={closed !== null && closed !== node.path
							? `Hidden by the eye on ${closed === '' ? node.source : closed}`
							: closed === null
								? `Hide ${node.label}. Its source is still built.`
								: `Show ${node.label}`}
						onclick={() => toggleGroup(node)}
					>
						<Icon name={closed === null ? 'eye' : 'eye-off'} size="1em" />
					</button>
					<button
						type="button"
						class={['label truncate', { hidden: closed !== null }]}
						title={depth === 0 ? `Edit ${node.source}` : node.path}
						onclick={() => {
							const graph = sources[node.source]?.graph;
							if (graph !== undefined) actions.select(graph);
						}}
					>
						{node.label}
					</button>
					<span class="count">{node.count}</span>
					<!-- Always rendered, disabled where there is nowhere to go: a control that appears and
					     disappears as the stack changes is one you cannot learn the position of. -->
					<button
						type="button"
						class="icon"
						disabled={up === null}
						aria-label="Move {node.label} up"
						title="Move {node.label} up the list, so it is drawn over the run above it"
						onclick={() => up && actions.reorder(up.range, up.at)}
					>
						<Icon name="up" size="1em" />
					</button>
					<button
						type="button"
						class="icon"
						disabled={down === null}
						aria-label="Move {node.label} down"
						title="Move {node.label} down the list, so it is drawn under the run below it"
						onclick={() => down && actions.reorder(down.range, down.at)}
					>
						<Icon name="down" size="1em" />
					</button>
				</div>
				{#if shown}
					{@render nodes(node.children, key, depth + 1)}
				{/if}
			{/if}
		{/if}
	{/each}
{/snippet}

{#if rows.length === 0}
	<Note tone="empty">Nothing is being drawn yet.</Note>
{:else}
	<input type="text" class="filter" placeholder="Filter layers…" bind:value={query} aria-label="Filter layers" />
	<div class="tree">
		{@render nodes(stack, '', 0)}
	</div>
{/if}

<style>
	.filter {
		width: 100%;
		font-size: var(--text-sm);
	}

	/* Its own scroll: the stack runs to a few hundred layers across every source, and the panes above
	   it should not have to be scrolled past to reach the pipeline. */
	.tree {
		max-height: 24rem;
		overflow-y: auto;
		margin-top: var(--space-2);
	}

	/* What is this tree's own: the indent, the dimming of a hidden branch, the count. The rows are the
	   kit's `.list-row` and the glyphs its `.icon` (S12.6). */
	.row {
		/* One indent per level, so the depth is readable without a guide line. */
		padding-left: calc(var(--depth) * var(--space-4));
		padding-top: 1px;
		padding-bottom: 1px;

		.label {
			flex: 1;
			min-width: 0;
			text-align: left;

			/* Dimmed rather than removed: a hidden branch is still one you have to be able to find. */
			&.hidden {
				color: var(--ink-2);
				text-decoration: line-through;
			}
		}

		.count {
			flex: none;
			color: var(--ink-2);
			font-variant-numeric: tabular-nums;
		}
	}
</style>
