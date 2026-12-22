<script lang="ts">
	import Icon from '../../common/Icon.svelte';
	import VplEditor from './VplEditor.svelte';
	import NodeChain from './NodeChain.svelte';
	import {
		vplReview,
		type VplToken,
		type Diagnostic,
		type Span,
		type DocumentView,
		type Fit,
		type OperationInfo,
		type GraphInfo,
		type Tiles,
		type Bounds
	} from '../../ipc/commands';
	import CropSection from './CropSection.svelte';
	import Note from '../../common/Note.svelte';
	import Tabs from '../../common/Tabs.svelte';

	// The Pipeline pane's contents (Q22, [Q31]).
	//
	// The pane *wrapper* - title, fold, which sidebar - is `Sidebar`'s business; this is only what
	// goes inside one. That separation is the whole of Q31: where a pane sits became data, so this
	// file has no opinion about it.
	//
	// **One graph: the selected one.** The list of graphs is the Sources pane above ([Q50]) - a list
	// of graphs is the project, a chain is one document, and they fold separately. This pane shows the
	// chain of whichever row is highlighted there, its crop, and what it writes. Which graph that is
	// is not said here; the header the sidebar draws around this says it (S10.4).
	//
	// How the graph is *drawn* is the Style pane's, and where its layers land is the Layers pane's
	// ([Q62]). Export here writes tiles - what this chain produces - and nothing about the style.
	let {
		operations = [],
		properties = [],
		fits = [],
		branchFits = [],
		tiles = null,
		suggestions = {},
		graph = null,
		others = [],
		pipeline,
		pipelineRevision,
		crop,
		cropActions,
		nodeActions,
		documentActions
	}: {
		/** Every way in this build has, for the file dialog behind a path parameter (S3.2). */
		/** Every known operation, for the transform picker. Empty until the one-off fetch lands. */
		operations?: OperationInfo[];
		/** Property names the pipeline produces, for list fields (S3.3). */
		properties?: string[];
		/** What can be appended to what the map is showing (S2.14). */
		fits?: Fit[];
		/** What can be a step inside a `vector_branch` branch of it. */
		branchFits?: Fit[];
		/** The tiles the pipeline ends in. */
		tiles?: Tiles | null;
		/** Per-field values read from what a node points at, by node path then by field (S3.4). */
		suggestions?: Record<string, Record<string, string[]>>;
		/** The graph being edited, as the sources list holds it - its eyes and its counts ([Q49]). */
		graph?: GraphInfo | null;
		/** The project's other graphs, which this one can take a copy of as a source. */
		others?: { id: number; name: string }[];
		/** This window's pipeline, owned by the core (Q25). */
		pipeline: DocumentView | null;
		/** What an export of this graph is narrowed to, and what that costs (F2, C6, S5.2). */
		crop: {
			bounds: Bounds;
			drawing: boolean;
		} | null;
		/** Bumped only when the document changes from *outside* the editor. Keying the editor on the
		 *  text itself would remount it on its own edits and throw the caret away. */
		pipelineRevision: number;

		// Grouped by what they act on rather than passed one by one. Most of these this file never
		// calls - it receives them and hands them to `GraphList` or `Chain` - and fourteen loose
		// callbacks made a signature where the six it *does* use were impossible to pick out.

		/** Acting on the crop. It lives on the graph in the core, so all three go out. */
		cropActions: {
			set: (bounds: Bounds) => void;
			/** Turns rectangle-drawing on the map on or off. */
			draw: () => void;
			/** Crops to what the map is showing. */
			useView: () => void;
		};
		/** Acting on a node or one of its arguments. */
		nodeActions: {
			/** Switches a node on or off - the eye on its row in the chain ([Q49]). */
			setEnabled: (path: number[], enabled: boolean) => void;
			/** Inserts a transform after the node whose name occupies `span`. */
			addOperation: (afterNameSpan: Span, operation: string) => void;
			/** Inserts a transform before the node whose name occupies `span` - the start of a branch. */
			addOperationBefore: (beforeNameSpan: Span, operation: string) => void;
			/** Gives the node whose name occupies `span` another source, of just that operation. */
			addSource: (nameSpan: Span, operation: string) => void | Promise<void>;
			/** Gives that node a copy of another graph as a source, or of a file it asks for. */
			insertPipeline: (nameSpan: Span, from: number | 'file') => void | Promise<void>;
			/** Puts a source of that node in another place among them. */
			moveSource: (nameSpan: Span, from: number, to: number) => void;
			/** Takes a source out of that node, with everything in it. */
			removeSource: (nameSpan: Span, index: number) => void;
			/** Makes everything up to that node the first source of a new operation. */
			combine: (nameSpan: Span, operation: string) => void;
			/** Puts that node's only source in its place. */
			keepSource: (nameSpan: Span) => void;
			remove: (span: Span) => void;
			commitValue: (span: Span, value: string) => void;
			removeProperty: (span: Span) => void;
			setProperty: (nameSpan: Span, key: string, values: string[]) => void;
		};
		/** Acting on the document as a whole. One undo stack for every view (G6). */
		documentActions: {
			change: (text: string) => void;
			undo: () => void;
			redo: () => void;
			/** Lays the VPL out again, keeping its comments (S1.11). */
			format: () => void;
			/** `true` to choose a new file rather than writing to the one already open. */
			save: (chooseFile: boolean) => void;
			/** Opens the export modal for this graph - a run, not an edit ([Q32]). */
			export: () => void;
		};
	} = $props();

	/// The row for the graph being shown, which is where its eyes live ([Q49]). The list itself
	/// belongs to the Sources pane now ([Q50]); this pane needs one entry from it.
	const current = $derived(graph);

	// Q15: one pane, two tabs over one document - not two panes.
	let tab = $state<'graph' | 'vpl'>('graph');

	// **Neither tab moves a selection any more.** [Q15](../../../docs/decisions.md) had one running
	// both ways between them, so that switching landed you on the node you were looking at. It was
	// worth that when the graph showed one node's form; now every node shows its own, and there is
	// nothing for a selection to reveal on either side.

	// Typing produces text that is often mid-edit and invalid; the *document* never is (Q25). The
	// editor keeps the text, so what is tracked here is only what has to be painted over it.
	//
	// **All three belong to one document**, which is what `pipelineRevision` moving means they no
	// longer do - see the effect below.
	let draftError = $state<{ message: string; span: Span } | null>(null);
	let draftTokens = $state<VplToken[] | null>(null);
	let draftDiagnostics = $state<Diagnostic[] | null>(null);

	const tokens = $derived(draftTokens ?? pipeline?.tokens ?? []);
	/** A parse failure is one problem at one place; a parsed document can have several (C4). */
	const problems = $derived<Diagnostic[]>(
		draftError ? [draftError] : (draftDiagnostics ?? pipeline?.diagnostics ?? [])
	);

	// Ordering guard: keystrokes race, and an older reply must not repaint over a newer one.
	let typed = 0;

	// **The draft is about the document it was typed into, and nothing else.**
	//
	// `pipelineRevision` is already the signal for "changed from outside the editor" - selecting
	// another graph, an undo, a reformat, a reload - and it is what remounts `VplEditor` with the new
	// text. These were left behind by that, so the new text was painted with the *previous*
	// document's token spans, and a parse error typed into the old one still hid the graph: the tab
	// said "The graph returns when the text parses" over a document that parses perfectly well.
	//
	// The counter moves with them, or a review already in flight for the old text lands afterwards
	// and puts it all back.
	$effect(() => {
		void pipelineRevision;
		typed += 1;
		draftError = null;
		draftTokens = null;
		draftDiagnostics = null;
	});

	async function type(next: string) {
		const mine = ++typed;
		try {
			const review = await vplReview(next);
			if (mine !== typed) return;
			draftTokens = review.tokens;
			draftDiagnostics = review.diagnostics;
			draftError = null;
			// A document that parses is worth keeping even when it does not yet make sense - the
			// diagnostics say what is wrong, and the graph and preview can still show the shape.
			documentActions.change(next);
		} catch (error) {
			if (mine !== typed) return;
			// Text that does not parse is normal while typing: mark it, keep the last good
			// highlighting so the editor does not go blank, and leave the document as it was.
			draftError = toVplError(error);
		}
	}

	function toVplError(error: unknown): { message: string; span: Span } {
		if (typeof error === 'object' && error !== null && 'span' in error && 'message' in error) {
			return error as { message: string; span: Span };
		}
		return { message: String(error), span: { start: 0, end: 0 } };
	}
</script>

<div class="pane-body">
	<!-- The tabs and what they switch between are one thing: a tab that floated a section's distance
	     from its own body would name something it does not appear to own. -->
	<div class="editor">
		<!-- Q15: the VPL tab carries the badge when the text does not parse (C4). The strip is the
		     kit's `Tabs`; the history buttons ride at its far end. -->
		<Tabs
			items={[
				{ id: 'graph', label: 'Graph' },
				{ id: 'vpl', label: 'VPL', badge: { count: problems.length, label: `${problems.length} problems` } }
			]}
			selected={tab}
			onSelect={(id) => (tab = id as 'graph' | 'vpl')}
			label="Pipeline view"
		>
			{#snippet trailing()}
				<!-- In the VPL tab only: the graph tab has no layout of its own to tidy, and a button
			     that did nothing visible from there would read as broken. -->
				{#if tab === 'vpl'}
					<button
						type="button"
						class="icon"
						disabled={!pipeline}
						title="Tidy the layout, keeping comments"
						aria-label="Format"
						onclick={documentActions.format}
					>
						<Icon name="format" size="1em" />
					</button>
				{/if}
				<button
					type="button"
					class="icon"
					disabled={!pipeline?.canUndo}
					title="Undo (⌘Z)"
					aria-label="Undo"
					onclick={documentActions.undo}
				>
					<Icon name="undo" size="1em" />
				</button>
				<button
					type="button"
					class="icon"
					disabled={!pipeline?.canRedo}
					title="Redo (⇧⌘Z)"
					aria-label="Redo"
					onclick={documentActions.redo}
				>
					<Icon name="redo" size="1em" />
				</button>
			{/snippet}
		</Tabs>

		{#if tab === 'vpl'}
			<!-- Remounted only when the document changes from outside the editor, which is what lets the
			     editor own its buffer without the parent fighting it (Q25). -->
			{#key pipelineRevision}
				<VplEditor initialText={pipeline?.text ?? ''} {tokens} {problems} onInput={(next) => void type(next)} />
			{/key}
			<!-- Under the editor, in room of its own: above it, they pushed the line being typed. -->
			<div class="slot" style:--lines={3}>
				{#each problems as problem (problem.span.start + problem.message)}
					<Note tone="problem">{problem.message}</Note>
				{/each}
			</div>
		{:else if draftError}
			<!-- Q15: the graph never shows a stale render. While the text does not parse there is no
			     tree to draw, and the last good one would be a picture of something that is no longer
			     on screen. -->
			<Note tone="problem">{draftError.message}</Note>
			<Note tone="empty">The graph returns when the text parses.</Note>
		{:else if !pipeline || pipeline.pipeline.nodes.length === 0}
			<Note tone="empty">No source selected.</Note>
		{:else}
			<!-- Another graph's nodes are other nodes, so what a card holds half done stays behind. -->
			{#key pipeline.graph}
				<NodeChain
					pipeline={pipeline.pipeline}
					disabled={current?.disabled ?? []}
					enabled={current?.enabled ?? true}
					{operations}
					{properties}
					{fits}
					{branchFits}
					{tiles}
					{suggestions}
					{problems}
					onToggle={nodeActions.setEnabled}
					onCommit={nodeActions.commitValue}
					onRemove={nodeActions.removeProperty}
					onSet={(span, key, values) => nodeActions.setProperty(span, key, values)}
					onRemoveNode={nodeActions.remove}
					onAddOperation={nodeActions.addOperation}
					onAddOperationBefore={nodeActions.addOperationBefore}
					onAddSource={nodeActions.addSource}
					onMoveSource={nodeActions.moveSource}
					onRemoveSource={nodeActions.removeSource}
					onCombine={nodeActions.combine}
					onKeepSource={nodeActions.keepSource}
					{others}
					onInsertPipeline={nodeActions.insertPipeline}
				/>
			{/key}
		{/if}
	</div>

	<!-- Below the chain and above the actions, which is where it belongs in the reading: this is
	     what the graph will be narrowed to, between what it is and what to do with it. -->
	{#if crop && pipeline}
		<CropSection
			graph={graph?.id ?? null}
			crop={crop.bounds}
			drawing={crop.drawing}
			onChange={cropActions.set}
			onDraw={cropActions.draw}
			onUseView={cropActions.useView}
		/>
	{/if}

	<!-- Actions on the pipeline itself, available from either tab. Saving a *project* is a
		     different command with a different scope (G1, S5.1); this writes the pipeline as the
		     `.vpl` the CLI already reads. -->
	<div class="toolbar actions">
		<button
			type="button"
			class="button"
			disabled={!pipeline || (!pipeline.dirty && pipeline.path !== null)}
			title={pipeline?.path ?? 'Choose where to save'}
			onclick={() => documentActions.save(false)}
		>
			<!-- Its room is kept, or the first edit after a save would widen the button. -->
			Save{#if pipeline?.dirty && pipeline.path}<span class="dot" aria-label="unsaved changes">•</span>{:else}<span
					class="dot idle"
					aria-hidden="true"
				>
					•
				</span>{/if}
		</button>
		<button type="button" class="button" disabled={!pipeline} onclick={() => documentActions.save(true)}>
			Save as…
		</button>
		<!-- Exporting is per graph ([Q32]): this writes what *this* chain produces, and the modal is
		     where the run is committed. The primary one: it is what the other two lead to. Named for
		     what it writes, because the Style pane below has an export too and it writes the map's
		     style (S10.6). -->
		<button type="button" class="button primary" disabled={!pipeline} onclick={documentActions.export}>
			Export tiles…
		</button>
	</div>
</div>

<style>
	/* The column is the kit's `.pane-body` (S12.4): one section gap between the groups, and the groups
	   hold their own parts closer. What is here is what is true of this pane alone - the tabs, the
	   history buttons beside them, and the rule above the actions. */
	.editor {
		display: flex;
		flex-direction: column;
		gap: var(--gap-group);
		min-width: 0;
	}

	/* Centred, and set apart from the chain above by a rule of its own: these are what the pane is
	   for, and they had been sitting in the far corner at the smallest size in the application -
	   read as a footnote rather than as the three things you came here to do. */
	.actions {
		justify-content: center;
		padding-top: var(--gap-section);
		border-top: 1px solid var(--rule);
	}

	.dot {
		color: var(--accent);
		margin-left: 1px;

		&.idle {
			visibility: hidden;
		}
	}
</style>
