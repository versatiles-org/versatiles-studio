<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from '../../common/Icon.svelte';
	import type { Diagnostic, FieldInfo, OperationInfo, Span, VplNode, VplProperty } from '../../ipc/commands';
	import {
		addableFields,
		editFor,
		fieldOf,
		missingFields,
		optionsFor,
		requiredEdit,
		settingOf,
		summarise,
		unsetFields,
		valueText
	} from './node-fields';
	import HelpTrigger from '../../common/HelpTrigger.svelte';
	import { VPL_REFERENCE } from '../../common/repository';
	import NodeArgument from './NodeArgument.svelte';
	import Picker from '../../common/Picker.svelte';

	// One node in the chain (S2.13, [Q32]).
	//
	// **A node is its form.** One row per argument, and the arguments are the node - which is why
	// there is no Parameters pane any more ([Q32]).
	//
	// **Nothing folds.** Every node shows its parameters, whether it is selected or not. The rule used
	// to be that only the selected node did - six operations in the height four took - but the cost
	// was that clicking down a chain made every node in it change height, and a list that reshuffles
	// under the pointer is harder to read than a long one. The pane scrolls; that is what it is for.
	//
	// What still follows the selection is *adding*: `+ parameter…` and the row for a parameter being
	// typed belong to the node being worked on, and one per node would be a column of invitations.
	//
	// Nothing here is written per operation. The controls come from `field_meta` by way of the core,
	// so an operation added upstream gets a working form with no change in Studio (C2).
	let {
		node,
		path,
		on,
		isHead,
		operations = [],
		properties = [],
		suggestions = {},
		problems = [],
		onToggle,
		onCommit,
		onRemove,
		onSet,
		onRemoveNode,
		inside
	}: {
		node: VplNode;
		path: number[];
		/** Whether this node runs - its eye ([Q49]). Independent of selection ([Q32]). */
		on: boolean;
		/** Whether this is the node its chain starts with - the one with no `×`, because a chain must
		 *  begin with a `from_*` node ([Q32]). That of a source goes with the source, whose own `×` is
		 *  on its slot. Not the first one of a branch, which is a transform like any other. */
		isHead: boolean;
		operations?: OperationInfo[];
		/** Every way in this build has, for the file dialog behind a path parameter (S3.2). */
		/** Property names the pipeline produces, for list fields (S3.3). */
		properties?: string[];
		/** Per-field values read from what the node points at - a CSV's own columns (S3.4). */
		suggestions?: Record<string, string[]>;
		/** What is wrong with this node itself, not with the nodes it reads from. */
		problems?: Diagnostic[];
		/** Switches this node on or off. The head node has none - see `isHead`. */
		onToggle: (path: number[], on: boolean) => void;
		onCommit: (span: Span, value: string) => void;
		onRemove: (span: Span) => void;
		/**
		 * Sets a parameter on **this** node.
		 *
		 * The node's own span goes with it. Before every node showed its parameters, this could be
		 * bound to the selected node's span and be right by construction; now that any node's form
		 * can be typed into, being right by construction means saying which node.
		 */
		onSet: (span: Span, key: string, values: string[]) => void;
		onRemoveNode: (span: Span) => void;
		/**
		 * What the node holds, drawn inside its box under the parameters: its sources, as slots
		 * (`NodeChain` draws them). A node is a widening of the pipe, so what runs inside it belongs
		 * inside its outline rather than beside it.
		 */
		inside?: Snippet;
	} = $props();

	const meta = $derived(operations.find((operation) => operation.name === node.name));

	/// The way in this node reads, when it is one - what the file dialog behind a path field
	/// filters to.
	///
	/// By the operation rather than by the field: `from_container` is the definition of "what a
	/// container file is", and it is the same list the drop target and the open dialog use. A
	/// transform's `*_file` matches nothing here and is offered every file, which is the honest
	const field = (key: string): FieldInfo | undefined => fieldOf(meta?.fields ?? [], key);

	/** Parameters the operation accepts and this node has not set. Sources are not parameters. */
	const unset = $derived(unsetFields(meta?.fields ?? [], node.properties));

	/// Required parameters with no value yet - **always shown**, empty.
	///
	/// Hiding them in `+ parameter…` made a form that conceals its own required fields and sends you
	/// hunting for them. Shown and empty, "required" needs no symbol: the field is simply there, and
	/// waiting. Most operations add no rows this way - 18 of 29 have no required parameter at all,
	/// and only three have more than one.
	const missing = $derived(missingFields(unset));
	/// What `+ parameter…` offers: the optional ones, since the required are already on screen.
	const addable = $derived(addableFields(unset));

	/// What this field could be set to - whichever end of the pipeline could answer.
	const options = (key: string, control: FieldInfo['control'] | undefined): string[] =>
		optionsFor(suggestions, properties, key, control);

	/// What a parameter of this node comes to, for a row that has to know the one beside it.
	const setting = (key: string): string => settingOf(meta?.fields ?? [], node.properties, key);

	function commit(property: VplProperty, raw: string) {
		const edit = editFor(property, raw, field(property.key)?.control);
		if (edit.kind === 'remove') onRemove(property.span);
		else if (edit.kind === 'parts') onSet(node.nameSpan, property.key, edit.values);
		else if (edit.kind === 'value') onCommit(property.value.span, edit.value);
	}

	/// Writes a required parameter once it has a value.
	function commitRequired(key: string, raw: string) {
		const values = requiredEdit(raw, control(key));
		if (values) onSet(node.nameSpan, key, values);
	}

	/// Help for the operation itself.
	///
	/// The summary, not the whole doc: four fifths of that is a prose copy of the parameter list,
	/// which the rows below already are - and editable. The `kind` is worth saying because nothing
	/// else in the form does.
	/// The whole doc is one link away: the VPL reference has a page per operation, built from the
	/// same text with every versatiles-rs release.
	const operationHelp = (operation: OperationInfo) => ({
		title: operation.name,
		summary: operation.kind === 'read' ? 'reads a source' : 'transforms tiles',
		body: operation.summary,
		reference: `${VPL_REFERENCE}${operation.name}.html`
	});

	const contentFor = (key: string, field: FieldInfo) => ({
		title: key,
		summary: summarise(field),
		body: field.doc
	});

	/// A parameter chosen from `+ parameter…` that has no value yet.
	///
	/// **Not written to the document until it has one.** Writing `filename=''` produces VPL that
	/// parses and then fails when the pipeline is built - a job error for something the user is
	/// halfway through typing. So the row exists here and the document does not know about it until
	/// there is something to know.
	let pending = $state<string | null>(null);

	/// Adds a parameter, immediately when its value is not in doubt and as a pending row otherwise.
	///
	/// A boolean has two values and a choice has a list, so picking one of those *is* the value.
	/// Everything else needs typing, and until it is typed there is nothing worth recording.
	function addParameter(key: string) {
		const control = field(key)?.control;
		if (control?.kind === 'boolean') onSet(node.nameSpan, key, ['true']);
		else if (control?.kind === 'choice' && control.options.length > 0) onSet(node.nameSpan, key, [control.options[0]]);
		else pending = key;
	}

	/// Commits the pending parameter, or drops it when nothing was typed.
	function commitPending(raw: string) {
		const key = pending;
		pending = null;
		if (!key) return;
		const values = requiredEdit(raw, control(key));
		if (values) onSet(node.nameSpan, key, values);
	}

	const control = (key: string) => field(key)?.control;

	/// What a parameter's row is told from the others by: its name, and which of that name it is.
	///
	/// **Not where it is in the text.** A longer value moves everything after it, and each of those rows
	/// was then a new one: the field someone had just tabbed to went, with what they had typed in it.
	function rowKey(index: number): string {
		const { key } = node.properties[index];
		const before = node.properties.slice(0, index).filter((other) => other.key === key).length;
		return `${key}#${before}`;
	}
</script>

<div class={['node', { faulty: problems.length > 0 }]}>
	<div class="title">
		<!-- **The switch is what runs, not what is being looked at** ([Q49]). Off, this operation is
		     not in the pipeline that builds - the pipe runs *through* it rather than stopping at it,
		     which is what the ghosted row below says and what tells this from the pin it replaces.

		     The head node's switch is the graph's: a chain that reads nothing is not a chain, so
		     switching it off is switching the graph off, and the row in the sources list is the same
		     switch seen from the other end. A power glyph rather than an eye, because an eye means
		     "painted" in the Layers pane and this means "run" (S10.6). -->
		<button
			type="button"
			class={['switch', { on }]}
			title={on ? `Switch off ${node.name}. The pipeline runs without it.` : `Switch on ${node.name}`}
			aria-pressed={on}
			aria-label={on ? `Switch off ${node.name}` : `Switch on ${node.name}`}
			onclick={() => onToggle(path, !on)}
		>
			<Icon name="power" size="100%" />
		</button>

		<!-- A name, not a control. Clicking a node used to select it, and selection used to decide
		     which node showed its form; now every node shows one and there is nothing left for the
		     click to do. A button that does nothing still says it does something - the cursor, the
		     focus ring, the press - so it stops being one. Its tooltip starts with the name, which a
		     narrow card cuts short. -->
		<span class="nm truncate" title={[node.name, meta?.summary].filter(Boolean).join('\n')}>{node.name}</span>

		{#if meta}
			<!-- The operation's own help. A `?` rather than the name, because the name's click is
			     already selection - and hovering names would flash a popover per node while scanning a
			     chain ([Q33]). -->
			<HelpTrigger content={operationHelp(meta)} />
		{/if}

		{#if problems.length > 0}
			<!-- **On the node, not only in the VPL tab** - the badge there says how many, and this says
			     where. The messages are the tab's, in full, on hover. -->
			<span
				class="problem"
				role="img"
				aria-label={problems.map((p) => p.message).join('\n')}
				title={problems.map((p) => p.message).join('\n')}
			>
				<Icon name="problem" size="1em" />
			</span>
		{/if}

		{#if !isHead}
			<button
				type="button"
				class="icon danger drop"
				title="Remove this operation"
				aria-label="Remove"
				onclick={() => onRemoveNode(node.nameSpan)}
			>
				<Icon name="remove" size="1em" />
			</button>
		{/if}
	</div>

	<dl class="args">
		<!-- Set parameters. A required one has no ×: you cannot remove what must exist, which is
			     how that rule is said ([Q33]) - the same way the head node has no ×. -->
		{#each node.properties as property, index (rowKey(index))}
			{const field = $derived(fieldOf(meta?.fields ?? [], property.key))}
			<NodeArgument
				name={property.key}
				{field}
				value={valueText(property)}
				help={field ? contentFor(property.key, field) : undefined}
				suggestions={options(property.key, field?.control)}
				{setting}
				placeholder={valueText(property) === '' ? 'needs a value' : undefined}
				onCommit={(raw) => commit(property, raw)}
				onRemove={field?.required ? undefined : () => onRemove(property.span)}
			/>
		{/each}

		<!-- Required and not yet set. Always shown, so "required" needs no symbol: the field is
			     simply there, and empty ([Q33]). -->
		{#each missing as field (field.name)}
			<NodeArgument
				name={field.name}
				{field}
				value=""
				help={contentFor(field.name, field)}
				suggestions={options(field.name, field.control)}
				{setting}
				placeholder="needs a value"
				onCommit={(raw) => commitRequired(field.name, raw)}
			/>
		{/each}

		<!-- Chosen from + parameter… and not yet given a value. Real in the pane and unknown to
			     the document until there is something to record: `filename=''` parses and then fails
			     when the pipeline is built. -->
		{#if pending}
			{const field = $derived(fieldOf(meta?.fields ?? [], pending))}
			<NodeArgument
				name={pending}
				{field}
				value=""
				help={field ? contentFor(pending, field) : undefined}
				suggestions={options(pending, field?.control)}
				{setting}
				placeholder="a value"
				tentative
				onCommit={commitPending}
				onRemove={() => (pending = null)}
				removeLabel="Cancel"
			/>
		{/if}

		{#if addable.length > 0}
			<div class="more">
				<!-- The documentation was a `title` the platform showed at its own discretion, and
					     for a parameter list that is where the difference between two similarly named
					     fields lives. Here it is a line under the name. -->
				<Picker
					label="+ parameter…"
					placeholder="Filter parameters…"
					items={addable.map((field) => ({
						value: field.name,
						description: field.doc
					}))}
					onPick={addParameter}
				/>
			</div>
		{/if}
	</dl>

	{#if inside}
		{@render inside()}
	{/if}
</div>

<style>
	/* No `overflow: hidden` here, deliberately: the `?` documentation is positioned and would be
	   clipped by it. The title rounds its own top corners instead, which is the only thing the
	   clipping was for. */
	.node {
		min-width: 0;
		/* The same line as the connector between nodes, because they are the same object: a node is
		   a widening of the pipe, not a card that happens to sit near one. */
		border: var(--pipe-width) solid var(--pipe);
		border-radius: var(--radius);
		background: var(--surface);

		/* A node with a problem keeps its shape and takes the error colour on its edge, so a long
		   chain can be scanned for it without reading each title. */
		&.faulty {
			border-color: var(--error);
		}
	}

	.problem {
		flex: none;
		color: var(--error);
	}

	/* The header sits on its own ground, above the arguments. This used to belong to the selected
	   node, because it was the only one that had arguments under it to be separated from. */
	.title {
		background: var(--chrome);
		border-bottom: 1px solid var(--rule);
		border-radius: var(--radius) var(--radius) 0 0;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		padding: var(--space-2) var(--space-3);
	}

	.switch {
		flex: none;
		width: 14px;
		height: 14px;
		color: var(--ink-2);

		&.on {
			color: var(--accent);
		}
	}

	/* An item's title, in the regular weight as the kit's `Disclosure` is (Q70): bold made each node
	   a heading stronger than the pane's own. The card's outline is what sets a node apart. */
	.nm {
		/* **The one part of the title that gives way.** The signs after it - the `?`, the problem, the
		   × - have to stay on the card whatever the operation is called. */
		flex: 0 1 auto;
		min-width: 0;
		font-family: var(--font-mono);
		font-size: var(--text-sm);
		text-align: left;
	}

	/* Only the head node has one, and only when collapsed. */

	/* At the right edge, where the parameter rows put theirs - those sit in a grid column of their
	   own, so the two ×s do the same job one level apart and now read the same way. `margin-left`
	   rather than a spacer, so it lands last whatever precedes it: a `?` when the operation has
	   documentation, the name when it does not.
	   
	   It had no rule at all before, which is also why it wore the title's colour rather than the
	   quieter one every other × here has. */
	.drop {
		margin-left: auto;
	}

	/* The rule between two arguments belongs to neither of them: it is the relationship. Svelte
	   scopes `.arg` per component, so reaching the child's class is the only way to say it. */

	.args {
		margin: 0;
		display: flex;
		flex-direction: column;
		position: relative;

		:global(.arg + .arg) {
			border-top: 1px solid color-mix(in srgb, var(--rule) 60%, transparent);
		}
	}

	/* Right-aligned so the digits line up down the column, and tabular so they do not shuffle as
	   the value changes. */
	/* A path is identified by its end. Truncated from the right, every file in a folder shows the
	   same `/Users/someone/projects/…` and nothing that tells them apart.
	   
	   Two mechanisms, because an input and a span truncate differently: an input scrolls its value,
	   so `text-align: right` reveals the end; a span's ellipsis sits at the end of the line whatever
	   the alignment, so it needs `direction: rtl` to clip from the other side. The path itself still
	   reads left-to-right, because its characters are strong LTR. */
	/* Sized from the type scale rather than to a pixel: a `?` small enough to look right at 9px is
	   also small enough to miss with a trackpad. */
	/* Overlays the rows below rather than displacing them: help that reflows what you were reading
	   moves the target while you aim at it, and worst on the long chains this design is for. */
	/* Marked as not-yet-real: it is in the pane and not in the document until it has a value. */
	.more {
		padding: var(--space-1) var(--space-3) var(--space-2);
	}
</style>
