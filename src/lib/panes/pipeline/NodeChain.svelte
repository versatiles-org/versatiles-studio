<script lang="ts">
	import type {
		Diagnostic,
		FieldInfo,
		Fit,
		OperationInfo,
		Span,
		Tiles,
		VplNode,
		VplPipeline
	} from '../../ipc/commands';
	import { isChainHead, isOn, problemsAt } from '../../vpl/nodes';
	import { SvelteSet } from 'svelte/reactivity';
	import Icon from '../../common/Icon.svelte';
	import NodeCard from './NodeCard.svelte';
	import { carryNodes, type NodeIds } from './source-ids';
	import NodeChain from './NodeChain.svelte';
	import Picker from '../../common/Picker.svelte';

	// The graph as a chain of nodes (C1, S2.13).
	//
	// Vertical, because pipelines are mostly linear.
	//
	// **`+ operation…` lives on the rail, outside the nodes** ([Q32]). `+ parameter…` inside a node
	// acts on the node; this acts on the chain, and drawing it where an insertion actually goes
	// means the two never have to be told apart by weight or colour. Every rail carries one - it
	// used to be only the selected node's, which is a distinction the chain no longer makes.
	//
	// **A node with sources is a box, and its sources are slots inside it.** `vector_branch`'s
	// `then` and `else`, `from_stacked`'s layers: each slot holds a chain of its own, drawn by this
	// same component one level in. So everything that belongs to the node's sources - their
	// operations, a new branch, a new source - is inside the box, and the rail below the box only
	// ever continues the chain the node is in. Drawn as one flat list, a new branch and a new
	// operation after the node were two rails next to each other, told apart by indent alone.
	let {
		pipeline,
		path = [],
		kind = 'top',
		disabled,
		enabled,
		operations = [],
		properties = [],
		fits = [],
		branchFits = [],
		tiles = null,
		suggestions = {},
		problems = [],
		onToggle,
		onCommit,
		onRemove,
		onSet,
		onRemoveNode,
		onAddOperation,
		onAddOperationBefore,
		onAddSource,
		onMoveSource,
		onRemoveSource,
		onCombine,
		onKeepSource,
		others = [],
		onInsertPipeline
	}: {
		pipeline: VplPipeline;
		/** Where this chain is: the path of the node whose slot holds it, then the slot's index. */
		path?: number[];
		/**
		 * What this chain is. `top` is the graph's own; `source` is a composite's, which reads
		 * something of its own and so starts with a read; `branch` is a `vector_branch` branch, which
		 * starts from the tiles arriving at its operation and so may gain a transform at its start.
		 */
		kind?: 'top' | 'source' | 'branch';
		/** What is wrong with the document, as the VPL tab underlines it. Each node is marked for its own. */
		problems?: Diagnostic[];
		/** Node paths switched off in this graph ([Q49]). */
		disabled: number[][];
		/** Whether the graph itself is switched on. Off, the whole chain reads as not running. */
		enabled: boolean;
		operations?: OperationInfo[];
		/** Every way in this build has, for the file dialog behind a path parameter (S3.2). */
		properties?: string[];
		/**
		 * What can be appended to what the map is showing, and why the rest cannot (S2.14).
		 *
		 * From the preview, because it is an answer about the tiles that node actually produces.
		 * Empty before the first build, which is why the picker degrades to an ungrouped list
		 * rather than to an empty one.
		 */
		fits?: Fit[];
		/**
		 * What can be a step inside a `vector_branch` branch: `fits`, with what is not per-tile
		 * refused besides. The chain of a branch is handed these as its `fits`; this chain uses them
		 * for the branches it holds empty.
		 */
		branchFits?: Fit[];
		/** The tiles this chain ends in, which are what `fits` is about. `null` before the first build. */
		tiles?: Tiles | null;
		/** By node path, then by field. Each node is handed only its own. */
		suggestions?: Record<string, Record<string, string[]>>;
		/** Switches a node on or off. The head's eye is the graph's - see `NodeCard`. */
		onToggle: (path: number[], on: boolean) => void;
		onCommit: (span: Span, value: string) => void;
		onRemove: (span: Span) => void;
		onSet: (span: Span, key: string, values: string[]) => void;
		onRemoveNode: (span: Span) => void;
		onAddOperation: (afterNameSpan: Span, operation: string) => void;
		/** Inserts before a node - the start of a branch, the one place no rail after a node reaches. */
		onAddOperationBefore?: (beforeNameSpan: Span, operation: string) => void;
		/** Gives a node another source of just this operation - a branch, or a layer of a stack. */
		onAddSource?: (nameSpan: Span, operation: string) => void | Promise<void>;
		/** Puts a node's source in another place among them. */
		onMoveSource?: (nameSpan: Span, from: number, to: number) => void;
		/** Takes a source out of a node, with everything in it. */
		onRemoveSource?: (nameSpan: Span, index: number) => void;
		/** Makes everything up to a node the first source of a new operation. */
		onCombine?: (nameSpan: Span, operation: string) => void;
		/** Puts a node's only source in the place of the node. */
		onKeepSource?: (nameSpan: Span) => void;
		/** The project's other pipelines, which a source can be a copy of. */
		others?: { id: number; name: string }[];
		/** Gives a node a copy of another pipeline as a source: one of `others`, or a file it asks for. */
		onInsertPipeline?: (nameSpan: Span, from: number | 'file') => void | Promise<void>;
	} = $props();

	/// Where each node is, and whether it runs.
	///
	/// **Each node answers for itself** ([Q49]). This used to be `feedsPreview`, which asked whether
	/// a node reached the pin - so switching one node off darkened every node after it, and one
	/// branch of a `from_stacked` darkened the other. A bypass is not a truncation: the nodes below
	/// a switched-off one carry on, which is what the pipe running through it says.
	///
	/// The graph's own switch is the head node's, so an off graph shows a chain of off eyes without
	/// this having to know about it.
	const placed = $derived(
		pipeline.nodes.map((node, index) => {
			const here = [...path, index];
			return { node, here, on: isChainHead(here) ? enabled : isOn(here, disabled) };
		})
	);

	/// Only transforms. A read node belongs at the head and gets there by adding a source (Q14);
	/// offering one here would produce a document that parses and is then immediately marked wrong.
	const transforms = $derived(
		operations.filter((operation) => operation.kind === 'transform').sort((a, b) => a.name.localeCompare(b.name))
	);

	/// What a composite's new source can start with: something that reads.
	const reads = $derived(
		operations
			.filter((operation) => operation.kind === 'read')
			.sort((a, b) => a.name.localeCompare(b.name))
			.map((operation) => ({ value: operation.name, description: operation.summary }))
	);

	/// What a composite's new source can be: a pipeline there is, or one that starts with a read. The
	/// pipelines first, since each is a whole answer and there are few of them.
	const inputs = $derived(
		onInsertPipeline
			? [
					{
						value: 'insert:file',
						label: 'VPL file…',
						description: 'Inserts a copy of the pipeline in a file. The file stays as it is.',
						group: 'Insert a pipeline'
					},
					...others.map(({ id, name }) => ({
						value: `insert:${id}`,
						label: name,
						description: `Inserts a copy of ${name}. Changing one later does not change the other.`,
						group: 'Insert a pipeline'
					})),
					...reads.map((read) => ({ ...read, group: 'Read' }))
				]
			: reads
	);

	/// Adds what was picked, and is done asking when that is: until then the box is not marked for
	/// having one source too few, also while a file is being looked for.
	async function addInput(node: VplNode, value: string) {
		const from = /^insert:(.+)$/.exec(value)?.[1];
		const asked = pipeline;
		await (from === undefined
			? onAddSource?.(node.nameSpan, value)
			: onInsertPipeline?.(node.nameSpan, from === 'file' ? 'file' : Number(from)));
		// Answered, the pipeline is another one, and this is over. The same one: refused, or no file chosen.
		if (pipeline === asked) asking = false;
	}

	/// Each operation's sources field, by name - what says whether it has slots, and what kind.
	const sourcesOf = $derived(
		new Map(
			operations.flatMap((operation) => {
				const field = operation.fields.find((candidate) => candidate.sources);
				return field ? [[operation.name, field] as const] : [];
			})
		)
	);

	// -- slots ---------------------------------------------------------------------------------

	/** One slot of a box: a source there is, or the place for the next one. */
	interface Slot {
		key: string;
		/** The source's index - where the slot's chain is, below the node's path. */
		index: number;
		name: string;
		/** What the slot is for, beside its name. */
		caption: string | null;
		source: VplPipeline | null;
		/** How an empty slot is filled: with a transform, a read, or not yet. */
		fill: 'transform' | 'read' | 'blocked' | null;
		/** What an empty slot says it does while empty. */
		empty: string;
		/** Whether it can be put in another place, and taken out: a composite's source. */
		movable: boolean;
	}

	/// The composites whose first source covers the others. `from_merged_vector` keeps everything of
	/// every source, so there is no top to speak of.
	const STACKS = new Set(['from_stacked', 'from_stacked_raster']);

	/// The nodes' own keys and their sources', carried over from one document to the next.
	let carried: NodeIds | undefined;
	const keys = $derived.by(() => {
		carried = carryNodes(carried, pipeline);
		return carried;
	});

	/**
	 * The slots a node is drawn with.
	 *
	 * **A branching operation's slots are fixed** (versatiles-rs 5.10's `max_sources`):
	 * `vector_branch` always shows `then` and `else`, and an empty `else` says what it does - the
	 * other features pass through, which is exactly what upstream does without one. So there is no
	 * "+ branch": adding an operation to `else` is what makes the branch.
	 *
	 * An `else` waits for a `then`. VPL writes a branch by its position, `[ then, else ]`, and has no
	 * way to write an empty `then` before an `else` - `[ ]` reads as no branches at all.
	 *
	 * **A composite's sources are not fixed**, so it shows the ones it has and, while upstream's
	 * limit leaves room, one empty slot to add the next.
	 */
	function slotsOf(node: VplNode, field: FieldInfo | undefined, ids: number[]): Slot[] {
		const there = node.sources.length;
		if (field?.branches) {
			const count = field.maxSources ?? there + 1;
			return Array.from({ length: count }, (_, index) => {
				const vector = node.name === 'vector_branch';
				return {
					key: `branch-${index}`,
					index,
					name: vector ? (index === 0 ? 'then' : 'else') : `branch ${index + 1}`,
					caption: vector ? (index === 0 ? 'features where expr is true' : 'all other features') : null,
					source: node.sources[index] ?? null,
					fill: index < there ? null : index === there ? 'transform' : 'blocked',
					empty:
						index === 0
							? 'Needs an operation: what the chosen features go through.'
							: index === there
								? 'Unchanged: they pass through as they are.'
								: `Unchanged. Add to ${vector ? 'then' : 'the branch before'} first.`,
					movable: false
				};
			});
		}
		const slots: Slot[] = node.sources.map((source, index) => ({
			key: `source-${ids[index]}`,
			index,
			name: `source ${index + 1}`,
			caption: STACKS.has(node.name) && index === 0 && there > 1 ? 'on top' : null,
			source,
			fill: null,
			empty: '',
			movable: true
		}));
		if (field && (field.maxSources === null || there < field.maxSources)) {
			slots.push({
				key: 'source-next',
				index: there,
				name: '',
				caption: null,
				source: null,
				fill: 'read',
				empty: 'another input',
				movable: false
			});
		}
		return slots;
	}

	// -- combining with another source -----------------------------------------------------------

	/// What takes this chain as one of its sources. Not for a branch, which reads nothing of its own.
	const composites = $derived(
		kind === 'branch' || !onCombine
			? []
			: operations
					.filter(({ name }) => sourcesOf.get(name) && !sourcesOf.get(name)?.branches)
					.sort((a, b) => a.name.localeCompare(b.name))
	);

	/// The operation picked to combine with, until the document has it.
	let combining: string | null = null;
	/// **The second source is asked for at once**: one is half of what was picked. It is the first node
	/// then, since everything before it is in its source.
	let asking = $state(false);
	$effect.pre(() => {
		const [first] = pipeline.nodes;
		asking = combining !== null && first?.name === combining && first.sources.length === 1;
		combining = null;
	});

	function add(node: VplNode, name: string) {
		if (!composites.some((composite) => composite.name === name)) return onAddOperation(node.nameSpan, name);
		combining = name;
		onCombine?.(node.nameSpan, name);
	}

	// -- folding a slot -------------------------------------------------------------------------

	/// **A slot folds to one line**, for the branch nobody is editing: its operations' names, how
	/// many, and whether any of them has a problem - a long `then`, or a `vector_branch` inside a
	/// branch, otherwise pushes everything below it out of the pane. Open by default, which is how
	/// a slot was drawn before it could fold, and kept for as long as this chain is on screen.
	///
	/// By node and slot key, so editing inside a branch leaves its fold alone, and a source that is moved
	/// stays folded.
	const folded = new SvelteSet<string>();
	const uid = $props.id();

	// -- putting the sources in order ------------------------------------------------------------

	let root = $state<HTMLElement>();
	/// The button whose source is on its way, when it was pressed with the keyboard.
	let pressed: { key: string; by: -1 | 1 } | null = null;

	function move(button: HTMLElement, node: VplNode, slot: Slot, by: -1 | 1) {
		// A click does not focus a button in WebKit, and then there is nothing to bring along.
		pressed = document.activeElement === button ? { key: slot.key, by } : null;
		onMoveSource?.(node.nameSpan, slot.index, slot.index + by);
	}

	/// **The focus goes with the source**, so pressing the key again moves it on. The browser drops it
	/// when the row is moved in the page, or leaves it on the place the source has left. At the end of the
	/// list the button is off, and the one the other way takes it.
	$effect(() => {
		void pipeline;
		if (!pressed || !root) return;
		const { key, by } = pressed;
		pressed = null;
		const find = (way: number) => root?.querySelector<HTMLButtonElement>(`[data-move="${key}:${way}"]`);
		const button = find(by);
		const held = document.activeElement;
		if (held && held !== document.body && !held.matches('[data-move]')) return;
		(button?.disabled ? find(-by) : button)?.focus();
	});

	/// What a folded slot says it holds: its chain's operations, in order.
	const summaryOf = (source: VplPipeline): string => source.nodes.map((node) => node.name).join(' → ');

	/// The problems anywhere inside a source, so folding a slot cannot hide one. An empty span is
	/// the core saying "the whole document", which no slot is marked for.
	const problemsIn = (source: VplPipeline): Diagnostic[] =>
		problems.filter(
			({ span }) => span.end > span.start && span.start >= source.span.start && span.start < source.span.end
		);

	// -- what fits (S2.14) --------------------------------------------------------------------

	/// What the picker offers: the ones that fit, then the ones that do not with their reason.
	///
	/// Refused operations stay on the list rather than being dropped - an operation someone knows
	/// exists, silently missing, is a worse answer than one shown with why it cannot go here.
	///
	/// **Unknown counts as fitting.** Before the first preview `fits` is empty, and an operation the
	/// core did not mention is one nothing is known about - offering it is the honest default, and
	/// it is what the picker did before it could ask.
	///
	/// Combining is a group of its own, after the steps: it is the chain that goes in there, and the
	/// rest of it that comes after.
	function choicesFor(refusal: Map<string, string | null>, composites: OperationInfo[] = []) {
		const reasonFor = (name: string): string | null => refusal.get(name) ?? null;
		const fitting = transforms.filter((operation) => reasonFor(operation.name) === null);
		const misfits = [...transforms, ...composites].filter((operation) => reasonFor(operation.name) !== null);
		// Group only when there is something to group by, so an ungrouped list is never labelled as
		// having been checked.
		const grouped = misfits.length > 0;
		return [
			...fitting.map((operation) => ({
				value: operation.name,
				description: operation.summary,
				group: grouped ? 'Fits these tiles' : undefined
			})),
			...composites
				.filter((operation) => reasonFor(operation.name) === null)
				.map((operation) => ({
					value: operation.name,
					description: `${operation.summary} Combines what is above, as source 1, with another.`,
					group: 'Combine with another source'
				})),
			...misfits.map((operation) => ({
				value: operation.name,
				unavailable: reasonFor(operation.name) ?? undefined,
				group: 'Not for these tiles'
			}))
		];
	}

	const refusals = (fits: Fit[]) => new Map(fits.map((fit) => [fit.name, fit.reason]));

	/// For this chain's rails, by the tiles that are there.
	///
	/// **Only where they are what the chain ends in does the build have the answer.** Before a
	/// `dem_contour` they are images and after it vector tiles, so there it is what each operation says it
	/// needs.
	const choicesAt = $derived.by(() => {
		const atEnd = choicesFor(refusals(fits), composites);
		const among = (there: Tiles) =>
			choicesFor(
				new Map(
					operations.map(({ name, tiles: needed }) => [
						name,
						needed && needed !== there ? `\`${name}\` needs ${needed} tiles; here they are ${there}` : null
					])
				),
				composites
			);
		const inside = { vector: among('vector'), raster: among('raster') };
		return (there: Tiles | null) => {
			const said = fits.length > 0 && there === tiles;
			return there === null || said ? atEnd : inside[there];
		};
	});
	/// For an empty branch of a node in this chain, which is inside that branch.
	const branchChoices = $derived(choicesFor(refusals(branchFits)));

	const needs = $derived(new Map(operations.map((operation) => [operation.name, operation.tiles])));

	/// The tiles before the first node and after each, found from the end: an operation that needs one type
	/// is given it, and one that takes any passes on what it gets. A node that is off passes on everything.
	const tilesAt = $derived.by(() => {
		const found: (Tiles | null)[] = [tiles];
		for (const { node, here } of [...placed].reverse()) {
			found.unshift((isOn(here, disabled) ? needs.get(node.name) : null) ?? found[0]);
		}
		return found;
	});
</script>

<!-- A graph that is off is a chain that is not running, whatever each node's own eye says - the
     same reading as a hidden layer whose filters keep their switches. -->
<div class={['chain', { off: kind === 'top' && !enabled }]} bind:this={root}>
	<!-- **The start of a branch** takes a transform too: it begins from the tiles arriving at its
	     operation, where a chain that reads has to begin with its read. -->
	{#if kind === 'branch' && onAddOperationBefore && transforms.length > 0 && placed.length > 0}
		<div class={['rail', { inactive: !enabled }]} data-testid="branch-start">
			<span class="stem" aria-hidden="true"></span>
			<Picker
				label="+ operation…"
				placeholder="Filter operations…"
				items={choicesAt(tilesAt[0])}
				onPick={(name) => onAddOperationBefore(placed[0].node.nameSpan, name)}
			/>
		</div>
	{/if}

	{#each placed as { node, here, on }, index (keys.ids[index])}
		{const field = $derived(sourcesOf.get(node.name))}
		{const slots = $derived(
			node.sources.length > 0 || field ? slotsOf(node, field, keys.sources.get(keys.ids[index])?.ids ?? []) : []
		)}
		<!-- What its sources end in: what it needs, or, where it takes any, what comes out of it. -->
		{const ends = $derived(needs.get(node.name) ?? tilesAt[index + 1])}

		{#snippet box()}
			<div class="slots">
				{#each slots as slot (slot.key)}
					{const key = $derived(`${keys.ids[index]}:${slot.key}`)}
					{const shut = $derived(folded.has(key))}
					{const id = $derived(`${uid}-${index}-${slot.index}`)}
					<section class="input" aria-label={slot.name || 'another source'}>
						{#if slot.source}
							{const trouble = $derived(problemsIn(slot.source))}
							<div class="slot-head">
								<button
									type="button"
									class="disclosure slot-name"
									aria-expanded={!shut}
									aria-controls={id}
									onclick={() => (shut ? folded.delete(key) : folded.add(key))}
								>
									<span class={['chevron', { open: !shut }]} aria-hidden="true">
										<Icon name="chevron" size="1em" />
									</span>
									<span class="name">{slot.name}</span>
									{#if shut}
										<span class="summary">{summaryOf(slot.source)}</span>
										<span class="count">{slot.source.nodes.length}</span>
										{#if trouble.length > 0}
											<span
												class="problem"
												role="img"
												aria-label={trouble.map((p) => p.message).join('\n')}
												title={trouble.map((p) => p.message).join('\n')}
											>
												<Icon name="problem" size="1em" />
											</span>
										{/if}
									{:else if slot.caption}
										<span class="caption truncate">{slot.caption}</span>
									{/if}
								</button>
								{#if slot.movable && onMoveSource && onRemoveSource}
									{const count = $derived(node.sources.length)}
									{const stacks = $derived(STACKS.has(node.name))}
									<!-- Always there, off where there is nowhere to go, as in the Layers pane. -->
									<button
										type="button"
										class="icon"
										data-move="{slot.key}:-1"
										disabled={slot.index === 0}
										aria-label="Move {slot.name} up"
										title="Move {slot.name} up{stacks && slot.index > 0 ? `, over source ${slot.index}` : ''}"
										onclick={(event) => move(event.currentTarget, node, slot, -1)}
									>
										<Icon name="up" size="1em" />
									</button>
									<button
										type="button"
										class="icon"
										data-move="{slot.key}:1"
										disabled={slot.index === count - 1}
										aria-label="Move {slot.name} down"
										title="Move {slot.name} down{stacks && slot.index < count - 1
											? `, under source ${slot.index + 2}`
											: ''}"
										onclick={(event) => move(event.currentTarget, node, slot, 1)}
									>
										<Icon name="down" size="1em" />
									</button>
									<button
										type="button"
										class="icon danger"
										disabled={count === 1}
										aria-label="Remove {slot.name}"
										title={count === 1 ? 'The only source there is' : `Remove ${slot.name}, with everything in it`}
										onclick={() => onRemoveSource(node.nameSpan, slot.index)}
									>
										<Icon name="remove" size="1em" />
									</button>
								{/if}
							</div>
						{:else if slot.name}
							<p class="slot-name">
								<span class="name">{slot.name}</span>
								{#if slot.caption}<span class="caption">{slot.caption}</span>{/if}
							</p>
						{/if}
						{#if slot.source && !shut}
							<div {id}>
								<NodeChain
									pipeline={slot.source}
									path={[...here, slot.index]}
									kind={field?.branches ? 'branch' : 'source'}
									{disabled}
									{enabled}
									{operations}
									{properties}
									fits={ends !== tiles ? [] : field?.branches ? branchFits : fits}
									{branchFits}
									tiles={ends}
									{suggestions}
									{problems}
									{onToggle}
									{onCommit}
									{onRemove}
									{onSet}
									{onRemoveNode}
									{onAddOperation}
									{onAddOperationBefore}
									{onAddSource}
									{onMoveSource}
									{onRemoveSource}
									{onCombine}
									{onKeepSource}
									{others}
									{onInsertPipeline}
								/>
							</div>
						{:else if !slot.source}
							<!-- An empty slot says what it does while empty, and is where it is filled. -->
							<div class={['vacant', { next: slot.fill === 'read' }]}>
								{#if slot.fill === 'read' && onAddSource && reads.length > 0}
									<Picker
										label="+ source…"
										placeholder="Filter sources…"
										items={inputs}
										onPick={(value) => void addInput(node, value)}
										opened={asking && index === 0}
										onClose={() => (asking = false)}
									/>
								{/if}
								{#if slot.fill === 'read' && node.sources.length === 1 && onKeepSource}
									<button
										type="button"
										class="link says"
										title="Put source 1 in the place of {node.name}"
										onclick={() => onKeepSource(node.nameSpan)}
									>
										Keep source 1 alone
									</button>
								{:else}
									<span class="says">{slot.empty}</span>
								{/if}
								{#if slot.fill === 'transform' && onAddSource && transforms.length > 0}
									<Picker
										label="+ operation…"
										placeholder="Filter operations…"
										items={branchChoices}
										onPick={(name) => onAddSource(node.nameSpan, name)}
									/>
								{/if}
							</div>
						{/if}
					</section>
				{/each}
			</div>
		{/snippet}

		<div class={['row', { inactive: !on }]}>
			<NodeCard
				{node}
				path={here}
				{on}
				isHead={isChainHead(here) || (kind === 'source' && index === 0)}
				{operations}
				{properties}
				suggestions={suggestions[here.join('.')] ?? {}}
				problems={asking && index === 0 ? [] : problemsAt(node, problems)}
				{onToggle}
				{onCommit}
				{onRemove}
				{onSet}
				{onRemoveNode}
				inside={slots.length > 0 ? box : undefined}
			/>
		</div>

		{#if index < placed.length - 1 || transforms.length > 0}
			<!-- **The pipe does not go dark under a switched-off node** ([Q49]), because the tiles
			     still flow: they skip it. What is dark is the node itself. The whole chain goes dark
			     with the graph, which is the one case where nothing is flowing at all. -->
			<div class={['rail', { inactive: !enabled }]}>
				<span class="stem" aria-hidden="true"></span>
				{#if transforms.length > 0}
					<Picker
						label="+ operation…"
						placeholder="Filter operations…"
						items={choicesAt(tilesAt[index + 1])}
						onPick={(name) => add(node, name)}
					/>
				{/if}
			</div>
		{/if}
	{/each}
</div>

<style>
	.chain {
		display: flex;
		flex-direction: column;
		min-width: 0;

		&.off {
			opacity: 0.55;
		}
	}

	.row {
		min-width: 0;
	}

	/* The rail's content box matches the row's, so a percentage inside it is a percentage of the
	   node above - which is what lets the stem sit under the node's middle rather than near its
	   left edge. */
	.rail {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--space-5);
	}

	/* **The slots are inside the box**, on the chrome, so they read as the node's own and the
	   chain inside each as a chain of its own. */
	.slots {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-3) var(--space-3);
	}

	/* **Not `.slot`**, which is the kit's: room of one size for what comes and goes. It cut every source
	   to a line. */
	.input {
		min-width: 0;
		padding: var(--space-2) var(--space-3) var(--space-3);
		border-radius: var(--radius);
		background: var(--chrome);
	}

	.slot-name {
		display: flex;
		align-items: baseline;
		gap: var(--space-3);
		margin: 0 0 var(--space-1);
		font-size: var(--text-xs);
		color: var(--ink-2);

		/* The parameter the sources go into - `sources`, `overlay` - so an identifier, in its own face.
		   **Not bold capitals**, which is the pane title's look (Q70): inside a node card it made a
		   slot read as the top of the pane. Under the node's name by where it is, not by its weight. */
		.name {
			flex: none;
			font-family: var(--font-mono);
			color: var(--ink);
		}
	}

	.slot-head {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		margin-bottom: var(--space-1);
	}

	/* The slot's heading as a disclosure: the whole line is the control, as `Group`'s is - but for what
	   acts on the source, at its end. */
	.disclosure {
		flex: 1;
		min-width: 0;
		margin: 0 var(--space-2) 0 0;
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		font-size: var(--text-xs);
		text-align: left;
		color: var(--ink-2);
		align-items: center;

		/* Folded, the line is the chain: its operations by name, cut short at the edge rather than
		   wrapping, since a summary that took three lines would not be one. */
		.summary {
			flex: 1;
			min-width: 0;
			overflow: hidden;
			white-space: nowrap;
			text-overflow: ellipsis;
			font-family: var(--font-mono);
		}

		.count {
			flex: none;
			font-variant-numeric: tabular-nums;
		}

		.problem {
			flex: none;
			color: var(--error);
		}
	}

	/* An empty slot is drawn as a place, dashed, rather than as nothing - what it does while empty
	   is part of what the node does. */
	.vacant {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-2);
		padding: var(--space-3) var(--space-4);
		border: 1.5px dashed color-mix(in srgb, var(--ink-2) 55%, transparent);
		border-radius: var(--radius);

		&.next {
			flex-direction: row;
			align-items: center;
		}

		.says {
			font-size: var(--text-xs);
			color: var(--ink-2);
		}
	}

	/* **The pipe, and the node's outline, are one object.** Same colour and same width, so a chain
	   reads as something joined rather than as cards stacked near a hairline - which is what it
	   looked like when this was 1px of `--rule` and the nodes were bordered in the same grey as
	   every other separator in the pane. */
	/* **A switched-off node is a ghost, not a gap** ([Q49]). It keeps its place and its form - the
	   parameters are still there to read and to edit - and says it is not running by going quiet.
	   The pipe around it stays live, because the tiles still flow; they skip it. */
	.inactive {
		--pipe: var(--rule);
		opacity: 0.55;
	}

	.stem {
		width: var(--pipe-width);
		/* Half its own width back from the middle, so the line is centred rather than starting
		   there. */
		margin-left: calc(50% - var(--pipe-width) / 2);
		align-self: stretch;
		background: var(--pipe);
		flex: none;
	}
</style>
