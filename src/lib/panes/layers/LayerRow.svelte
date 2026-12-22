<script lang="ts">
	import Icon from '../../common/Icon.svelte';
	import type { LayerSpecification } from 'maplibre-gl';
	import type { LayerOverride } from '../../ipc/commands';
	import { fromExpression, swatch } from './by-value';
	import { colourOf, isExpression, paintedColour } from './paint';
	import { filterOf, format, isOverridden, parse } from './filter';
	import Note from '../../common/Note.svelte';
	import LayerProperties from './LayerProperties.svelte';
	import ExpressionEditor from './ExpressionEditor.svelte';
	import Group from '../../common/Group.svelte';
	import type { Face } from '../../ipc/commands';
	import type { Words } from './operators';
	import { definitions, type Change } from './properties';
	import type { Filled } from '../../map/style';

	// One layer, with everything that can be said about it in a row (D3).
	//
	// **Split out of the old `LayerTree.svelte`** when the tree became project-wide. The row is the
	// half that did not change: an eye, a swatch, a filter and its properties belong to a layer, and a
	// layer does not care whether the tree above it lists one source or four.
	//
	// **It writes through its source, not through the focused one.** The tree now shows every
	// source's layers at once, so which recipe an edit lands in is a property of the row rather than
	// of the pane - which is the bug [Q51] describes, in the place it would come back.
	let {
		id,
		type,
		spec = undefined,
		override = {},
		filled = [],
		words = { keys: [], read: 'none', scanning: false },
		faces = null,
		hiddenBy = null,
		choosing = false,
		onColour,
		onOverride,
		onPreviewPaint,
		onCommitPaint
	}: {
		/** The layer's id in its own source's style, which is what an override is keyed on. */
		id: string;
		type: string;
		/** The layer as its own style has it, for reading what the override is changing. */
		spec?: LayerSpecification;
		override?: LayerOverride;
		/** The values Studio fills in on this layer (Q78). */
		filled?: Filled[];
		/** What this layer's features hold, for the expression helper (#55). */
		words?: Words;
		/** The faces a label can be drawn in (#58). */
		faces?: Face[] | null;
		/** The path of the closed eye above this layer, if there is one. */
		hiddenBy?: string | null;
		/** Whether this layer's colour is being chosen, in the panel the swatch opens. */
		choosing?: boolean;
		/** The swatch was pressed. It hands itself over, since the panel goes beside it. */
		onColour: (swatch: HTMLElement) => void;
		onOverride: (id: string, patch: LayerOverride) => void;
		/** Shows other paint, layout or zooms on the map without recording it, or stops (`null`) - the tables. */
		onPreviewPaint: (change: Change | null) => void;
		/** Records the layer's own paint, layout or zooms as one undo step (Q77). */
		onCommitPaint: (change: Change) => void;
	} = $props();

	const visible = $derived(override.visible !== false && hiddenBy === null);
	const touched = $derived(Object.keys(override).length > 0);
	/// The zooms set on this layer, by the names the style has for them.
	const zooms = $derived({
		...(override.minZoom == null ? {} : { minzoom: override.minZoom }),
		...(override.maxZoom == null ? {} : { maxzoom: override.maxZoom })
	});
	/// What the swatch shows: the one colour, or a choropleth's. `null` for a layer without one and for an
	/// expression the panel could not show all of.
	const colour = $derived.by(() => {
		if (!spec) return null;
		const classes = fromExpression(paintedColour(spec, override.paint));
		return classes ? swatch(classes) : colourOf(spec, override.paint);
	});

	function setVisible(next: boolean) {
		// `undefined` rather than `true`: a layer visible because the style says so and one visible
		// because someone said so are the same layer, and storing the second leaves a mark on a layer
		// nobody changed.
		onOverride(id, { ...override, visible: next ? undefined : false });
	}

	/// Whether the filter editor is open. One at a time is the pane's business, so it says so.
	let editing = $state(false);
	/// What is in the box, which is not the filter until it parses.
	let draft = $state('');
	/// What the box held when it opened, so opening one is not itself an edit.
	let loaded = $state('');
	let settled = $state(true);

	function toggleFilter() {
		if (editing) {
			// Commit before collapsing. The pause that batches typing is only 400 ms, but closing
			// inside it would drop the edit without saying so.
			commit();
			editing = false;
			return;
		}
		const current = filterOf(spec, override);
		draft = loaded = current === null ? '' : format(current);
		settled = true;
		editing = true;
	}

	const parsed = $derived(parse(draft));

	function commit() {
		if (draft === loaded) return;
		const result = parse(draft);
		if (!result.ok) return; // the box already says why, and the map keeps what worked
		loaded = draft;
		onOverride(id, { ...override, filter: result.filter ?? undefined });
		settled = true;
	}

	/// Applies the filter, live, once typing pauses.
	///
	/// **Live, because a filter is guesswork about data you cannot see** and the map is the only
	/// thing that answers it. **After a pause, because every commit is an undo entry** ([Q36]):
	/// changing `"river"` to `"stream"` keeps the JSON valid at every keystroke, so applying on each
	/// one would put a dozen steps on the stack for one edit.
	$effect(() => {
		const text = draft;
		if (!editing || text === loaded) return;
		settled = false;
		const timer = setTimeout(commit, 400);
		return () => clearTimeout(timer);
	});

	/// Leaving the editor applies what is in it at once: the row can be gone before the pause is over, with
	/// its group folded or another source selected, and the edit went with it.
	function leaving(event: FocusEvent & { currentTarget: HTMLElement }) {
		if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) commit();
	}

	function clearFilter() {
		draft = loaded = '';
		settled = true;
		onOverride(id, { ...override, filter: undefined });
	}
</script>

<div class={['layer list-row', { hidden: !visible }]}>
	<button
		type="button"
		class="icon eye"
		disabled={hiddenBy !== null}
		title={hiddenBy !== null
			? `Hidden by the eye on ${hiddenBy}`
			: visible
				? 'Hide this layer. Its source is still built.'
				: 'Show this layer'}
		aria-pressed={visible}
		aria-label={visible ? `Hide ${id}` : `Show ${id}`}
		onclick={() => setVisible(!visible)}
	>
		<Icon name={visible ? 'eye' : 'eye-off'} size="1em" />
	</button>

	{#if colour !== null}
		<button
			type="button"
			class="swatch"
			style:background={colour}
			title="Colour of {id}"
			aria-label="Colour of {id}"
			aria-haspopup="dialog"
			aria-expanded={choosing}
			onclick={(event) => onColour(event.currentTarget)}
		></button>
	{:else if spec && isExpression(spec, override.paint)}
		<!-- An expression is a real value this cannot show as one swatch, and saying so is better than
		     a colour picker that would delete it ([Q37]). -->
		<span class="swatch none" title="This colour is an expression">ƒ</span>
	{:else}
		<span class="swatch none" title="{type} layers have no colour of their own">·</span>
	{/if}

	<span class="name truncate" title="{id} - {type}">{id}</span>

	<button
		type="button"
		class={['icon funnel', { set: isOverridden(override), open: editing }]}
		title="Edit this layer: which features it draws, at which zooms, and how"
		aria-expanded={editing}
		aria-label="Filter for {id}"
		onclick={toggleFilter}
	>
		<span class={['chevron', { open: editing }]}><Icon name="chevron" size="1em" /></span>
	</button>

	<!-- Always rendered, hidden when there is nothing to undo, as the sliders' are: it took its room from
	     the name, and so moved the field that had just been changed. A glyph, because that room is now
	     kept in every row. -->
	<button
		type="button"
		class={['icon undo', { idle: !touched }]}
		tabindex={touched ? 0 : -1}
		aria-hidden={!touched}
		aria-label="Reset {id}"
		title="Undo the changes to this layer"
		onclick={() => onOverride(id, {})}
	>
		<Icon name="undo" size="1em" />
	</button>
</div>

{#if editing}
	<!-- Under the row it belongs to, not in a modal: a filter is guesswork about data you cannot see,
	     so the map has to stay visible while it is typed. -->
	<div class="editor" onfocusout={leaving}>
		<!-- The one expression editor, the same a property's panel has (#55): a filter is an expression
		     that gives true or false. -->
		<ExpressionEditor
			bind:text={draft}
			def="filter"
			key="filter"
			{words}
			label="Filter expression for {id}"
			invalid={!parsed.ok}
		/>

		{#snippet useOwn()}
			{#if isOverridden(override)}
				<button type="button" class="quiet" onclick={clearFilter}>use the style’s own</button>
			{/if}
		{/snippet}
		<!-- A live note of the kit: what the box says arrives on its own, and the room round it holds its
		     height so the row under it does not jump as the message changes length. -->
		<div class="slot" style:--lines={2}>
			<Note live tone={parsed.ok ? 'hint' : 'problem'} action={useOwn}>
				{#if !parsed.ok}
					{parsed.problem}
				{:else if !settled}
					applying…
				{:else}
					on the map
				{/if}
			</Note>
		</div>

		<!-- The zooms it is drawn at, with the filter because both say what is drawn. Here rather than in the
		     row, where two fields nobody had filled in took their room from every layer's name. -->
		<Group title="Zoom range">
			<LayerProperties
				{id}
				{type}
				{spec}
				part="zoom"
				own={zooms}
				onPreview={(zoom) => onPreviewPaint(zoom === null ? null : { zoom })}
				onCommit={(zoom) => onCommitPaint({ zoom })}
			/>
		</Group>

		<!-- The layer's paint, every property the spec has for its type (#49), then its layout (Q76). Under
		     the filter, because the filter says what is drawn and these how. -->
		<Group title="Paint">
			<LayerProperties
				{id}
				{type}
				{spec}
				own={override.paint as Record<string, unknown> | undefined}
				{filled}
				{words}
				onPreview={(paint) => onPreviewPaint(paint === null ? null : { paint })}
				onCommit={(paint) => onCommitPaint({ paint })}
			/>
		</Group>
		{#if Object.keys(definitions(type, 'layout')).length > 0}
			<Group title="Layout">
				<LayerProperties
					{id}
					{type}
					{spec}
					part="layout"
					own={override.layout as Record<string, unknown> | undefined}
					{words}
					{faces}
					onPreview={(layout) => onPreviewPaint(layout === null ? null : { layout })}
					onCommit={(layout) => onCommitPaint({ layout })}
				/>
			</Group>
		{/if}
	</div>
{/if}

<style>
	/* The row is the kit's `.list-row`, its glyphs the kit's `.icon` (S12.6); what is here is what a
	   layer row alone has - a swatch, a funnel that remembers whether it is set. */
	.layer {
		padding: 1px 0;

		/* Dimmed rather than removed: a hidden layer is still a layer, and finding it again should
		   not mean clearing the filter. */
		&.hidden .name {
			color: var(--ink-2);
			text-decoration: line-through;
		}

		.name {
			flex: 1;
			min-width: 0;
		}

		/* A disclosure triangle rather than an `ƒ`: the swatch beside it already means "this value is
		   an expression", and two of those in one row would be two things with one name. Always
		   present, so rows do not shift when a layer gains a filter; quiet until it carries an
		   override of the user's. */
		.funnel {
			&.set {
				color: var(--accent);
			}

			&.open {
				color: var(--ink);
			}
		}

		.undo.idle {
			visibility: hidden;
		}
	}

	/* Indented under its row, so a tree of 324 layers still reads as a tree with one open. */
	.editor {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		margin: var(--space-1) 0 var(--space-2) var(--space-4);
		padding-left: var(--space-2);
		border-left: 2px solid var(--rule);
	}

	/* Smaller than the kit's colour well: a row is one line tall. */
	.swatch {
		flex: none;
		inline-size: 1.1rem;
		block-size: 1.1rem;
		padding: 0;
		border: 1px solid var(--rule);
		border-radius: var(--radius);

		&[aria-expanded='true'] {
			border-color: var(--accent);
		}
	}

	/* Not a well: a span standing where one would be, framed the same way but dashed. */
	.none {
		display: grid;
		place-items: center;
		border-style: dashed;
		color: var(--ink-2);
		font-size: var(--text-xs);
	}
</style>
