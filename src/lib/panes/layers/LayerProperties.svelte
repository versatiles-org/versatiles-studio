<script lang="ts">
	import { tick } from 'svelte';
	import type { LayerSpecification } from 'maplibre-gl';
	import type { Filled } from '../../map/style';
	import Icon from '../../common/Icon.svelte';
	import Note from '../../common/Note.svelte';
	import PropertyHelper from './PropertyHelper.svelte';
	import type { Face } from '../../ipc/commands';
	import { missingFonts } from './fonts';
	import type { Words } from './operators';
	import { addable, check, definitions, helperOf, read, rowsOf, write, type Definition, type Part } from './properties';

	// A layer's paint properties, as a table of written values (#49, Q75) - or its layout, the same way
	// in a table of its own (Q76), or the zooms it is drawn at: `part` says which.
	//
	// **Every property the spec has, not the ones we thought of.** The rows are what has a value - the
	// theme's, or one set here - and `+ property…` offers the rest of the spec for this layer type. The
	// cell is the written value, as an argument is in the pipeline pane; helpers for colours, numbers and
	// expressions will sit beside it (#50-#55) without replacing it.
	//
	// **Live while typed, one step when committed** (Q77): each keystroke that makes a value MapLibre
	// would draw is shown on the map through the store's preview, and Enter or leaving the field records
	// it as one undo step. Escape takes the map back to what is recorded.

	type Paint = Record<string, unknown>;

	let {
		id,
		type,
		spec = undefined,
		own = undefined,
		part = 'paint',
		filled = [],
		words = { keys: [], read: 'none', scanning: false },
		faces = null,
		onPreview,
		onCommit
	}: {
		/** The layer's id, for naming its fields to a screen reader. */
		id: string;
		type: string;
		/** The layer as its own style has it: where the theme's values are read. */
		spec?: LayerSpecification;
		/** The paint set on this layer, over the theme's. */
		own?: Paint;
		/** Which of the layer's properties: paint, layout, or its zoom range. */
		part?: Part;
		/** The values Studio fills in on this layer (Q78). */
		filled?: Filled[];
		/** What the layer's features hold, for the expression helper (#55). */
		words?: Words;
		/** The faces a label can be drawn in (#58), `null` until they are known. */
		faces?: Face[] | null;
		/** Shows this paint on the map without recording it, or stops showing it (`null`). */
		onPreview: (paint: Paint | null) => void;
		/** Records this paint as the layer's own - one undo step. */
		onCommit: (paint: Paint) => void;
	} = $props();

	const defs = $derived(definitions(type, part));
	/** Text being typed, by property. A property absent here shows what is recorded. */
	let drafts = $state<Record<string, string>>({});
	/** Properties added from the list that have no value yet. */
	let added = $state<string[]>([]);
	let problem = $state<{ key: string; text: string } | null>(null);
	let table = $state<HTMLElement>();
	/**
	 * The layer's paint as recorded when the edit under way began, `null` with none under way.
	 *
	 * **Not `own`**, which is what the map shows and so has the preview in it: measured against that, a
	 * value committed was always the value already there, and Enter recorded nothing.
	 */
	let recorded = $state<Paint | null>(null);
	const base = $derived(recorded ?? own ?? {});

	const rows = $derived.by(() => {
		const present = rowsOf(type, spec, base, filled, part);
		const fresh = added.filter((key) => !present.some((row) => row.key === key));
		return [...present, ...fresh.map((key) => ({ key, value: undefined, from: 'new' as const }))];
	});
	const choices = $derived(addable(type, spec, base, part).filter((key) => !added.includes(key)));

	/** What a property's text means: a value to draw, one to leave to the theme, or why neither. */
	function judge(key: string, text: string): { value: unknown } | { problem: string } {
		const result = read(text);
		if (!result.ok) return { problem: result.problem };
		if (result.value === undefined) return { value: undefined };
		const refused = check(type, key, result.value, part);
		return refused === null ? { value: result.value } : { problem: refused };
	}

	function withValue(key: string, value: unknown): Paint {
		const next = { ...base };
		if (value === undefined) delete next[key];
		else next[key] = value;
		return next;
	}

	function typed(key: string, text: string) {
		recorded ??= { ...own };
		drafts = { ...drafts, [key]: text };
		const verdict = judge(key, text);
		if ('problem' in verdict) {
			problem = { key, text: verdict.problem };
			onPreview(null);
			return;
		}
		problem = null;
		onPreview(withValue(key, verdict.value));
	}

	function forget(key: string) {
		const { [key]: _gone, ...rest } = drafts;
		drafts = rest;
	}

	function commit(key: string) {
		const text = drafts[key];
		if (text === undefined) return;
		const verdict = judge(key, text);
		// The note already says why, and the map keeps what is recorded.
		if ('problem' in verdict) return onPreview(null);
		set(key, verdict.value);
	}

	/** Records a value as the layer's own - from the field's Return, or from a helper - as one step. */
	function set(key: string, value: unknown) {
		forget(key);
		added = added.filter((each) => each !== key);
		if (problem?.key === key) problem = null;
		const next = withValue(key, value);
		const unchanged = JSON.stringify(next) === JSON.stringify(base);
		recorded = null;
		if (unchanged) return onPreview(null);
		onCommit(next);
	}

	/** Shows a value a helper is trying, in the field and on the map, without recording it. */
	function attempt(key: string, value: unknown) {
		recorded ??= { ...own };
		drafts = { ...drafts, [key]: write(value) };
		onPreview(withValue(key, value));
	}

	/** Gives up what a helper was trying. */
	function abandon(key: string) {
		forget(key);
		recorded = null;
		onPreview(null);
	}

	function escape(event: KeyboardEvent, key: string) {
		if (event.key !== 'Escape') return;
		event.preventDefault();
		forget(key);
		recorded = null;
		if (problem?.key === key) problem = null;
		onPreview(null);
	}

	function reset(key: string) {
		forget(key);
		if (problem?.key === key) problem = null;
		onCommit(withValue(key, undefined));
	}

	async function add(key: string) {
		if (!key) return;
		added = [...added, key];
		drafts = { ...drafts, [key]: '' };
		await tick();
		table?.querySelector<HTMLInputElement>(`input[data-key="${CSS.escape(key)}"]`)?.focus();
	}

	/** What a property is, for the tooltip on its name: the spec's own words and unit. */
	function about(def: Definition | undefined): string {
		if (!def) return 'Not a property of this layer type - MapLibre ignores it.';
		return [def.doc, def.units ? `In ${def.units}.` : ''].filter(Boolean).join(' ');
	}
</script>

<div
	class="properties"
	bind:this={table}
	role="group"
	aria-label="{{ paint: 'Paint', layout: 'Layout', zoom: 'Zoom' }[part]} properties of {id}"
>
	{#each rows as row (row.key)}
		{const def = $derived(defs[row.key])}
		<!-- None for a zoom: two digits are typed sooner than picked, and no expression may compute them. -->
		{const helper = $derived(part === 'zoom' ? null : helperOf(def))}
		{const missing = $derived(helper?.kind === 'font' ? missingFonts(row.value, faces) : [])}
		<span class={['key', { unknown: !def }]} title={about(def)}>
			{row.key}{#if row.from === 'rule'}<span class="follows">
					{` · follows ${row.follows}`}
				</span>{/if}{#if missing.length > 0}<span
					class="missing"
					title="Studio has no glyphs for it. Choose another font, or install its family under Fonts."
				>
					{` · not installed: ${missing.join(', ')}`}
				</span>{/if}
		</span>
		<input
			type="text"
			class={['value', { theme: row.from !== 'own' && drafts[row.key] === undefined }]}
			data-key={row.key}
			spellcheck="false"
			aria-label="{row.key} of {id}"
			aria-invalid={problem?.key === row.key}
			placeholder={def?.default === undefined ? '' : write(def.default)}
			value={drafts[row.key] ?? write(row.value)}
			oninput={(event) => typed(row.key, event.currentTarget.value)}
			onchange={() => commit(row.key)}
			onkeydown={(event) => escape(event, row.key)}
		/>
		<PropertyHelper
			{helper}
			def={part === 'zoom' ? undefined : def}
			key={row.key}
			{words}
			{faces}
			judge={(value) => check(type, row.key, value, part)}
			value={row.value}
			label="{row.key} of {id}, from its values"
			onTry={(value) => attempt(row.key, value)}
			onSet={(value) => set(row.key, value)}
			onCancel={() => abandon(row.key)}
		/>
		<!-- Always rendered, hidden where there is nothing to undo, as the row's own reset is. -->
		<button
			type="button"
			class={['icon back', { idle: row.from !== 'own' }]}
			tabindex={row.from === 'own' ? 0 : -1}
			aria-hidden={row.from !== 'own'}
			aria-label="Reset {row.key} of {id}"
			title="Back to the style’s own {row.key}"
			onclick={() => reset(row.key)}
		>
			<Icon name="undo" size="1em" />
		</button>
	{/each}
</div>

<div class="slot" style:--lines={2}>
	{#if problem}
		<Note live tone="problem">{problem.key}: {problem.text}</Note>
	{/if}
</div>

{#if choices.length > 0}
	<label class="more">
		<span class="visually-hidden">Add a {part} property to {id}</span>
		<select value="" onchange={(event) => void add(event.currentTarget.value)}>
			<option value="" disabled>+ property…</option>
			{#each choices as key (key)}
				<option value={key}>{key}</option>
			{/each}
		</select>
	</label>
{/if}

<style>
	/* The name on a line of its own, and the value under it the whole width with its helper and its
	   reset beside it. A pane is about 260 px wide, and a name beside its value left an expression a
	   dozen characters. */
	.properties {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto auto;
		align-items: center;
		gap: 0 var(--space-1);
		font-size: var(--text-xs);
	}

	.key {
		grid-column: 1 / -1;
		margin-top: var(--space-1);
		/* Wrapped, not cut: what a filled-in value follows is the part worth reading. */
		overflow-wrap: anywhere;
		font-family: var(--font-mono);
		color: var(--ink-2);

		/* What a filled-in value follows: said once, beside the name, in the font of a sentence. */
		.follows {
			font-family: var(--font-ui);
		}

		.missing {
			font-family: var(--font-ui);
			color: var(--error);
		}

		/* A key the spec does not know does nothing on the map, which is worth seeing. */
		&.unknown {
			color: var(--error);
			text-decoration: line-through;
		}
	}

	.value {
		min-width: 0;
		padding: 0 var(--space-1);
		font-family: var(--font-mono);
		font-size: var(--text-xs);

		/* The theme's value, set by nobody here: readable, but quieter than one someone chose. */
		&.theme {
			color: var(--ink-2);
		}

		&[aria-invalid='true'] {
			border-color: var(--error);
		}
	}

	/* In its own column where a row has no helper beside its value. */
	.back {
		grid-column: 3;
	}

	.idle {
		visibility: hidden;
	}

	/* No wider than its row: its own width is that of the longest property there is. */
	.more select {
		max-width: 100%;
		padding: 0 var(--space-1);
		font-size: var(--text-xs);
	}
</style>
