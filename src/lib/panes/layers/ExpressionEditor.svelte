<script lang="ts">
	import { tick } from 'svelte';
	import { insertAt, operatorPiece, operatorsFor, propertyPiece, valuePiece, type Words } from './operators';
	import type { Definition } from './properties';

	// The one expression editor of the Layers pane (#55): a layer's filter, and any property's value.
	//
	// **Text, not a builder** (Q37, amended by #55): the text is the expression, and what is picked below
	// it is written into the text at the caret - an operator valid for what is edited, a property of the
	// source, one of the values it holds. So nothing has to be typed that can be picked, and nothing the
	// palette does not know is out of reach.
	//
	// **It holds no opinion on when to apply.** The filter applies after a pause, a property's panel on
	// every valid keystroke and records when it closes; both hear about every change through `onEdit`.

	let {
		text = $bindable(),
		def,
		key,
		words,
		label,
		invalid = false,
		rows = 5,
		onEdit
	}: {
		text: string;
		/** What is edited, for the operators: a property's definition, or a filter. */
		def: Definition | 'filter';
		key: string;
		words: Words;
		label: string;
		invalid?: boolean;
		rows?: number;
		onEdit?: (text: string) => void;
	} = $props();

	const keys = $derived(words.keys);

	let area = $state<HTMLTextAreaElement>();
	/** The property whose values are offered: the last one inserted. */
	let picked = $state<string | null>(null);

	const groups = $derived(operatorsFor(def, key));
	const values = $derived(keys.find((each) => each.key === picked)?.values ?? []);

	async function insert(piece: string, caret?: number) {
		const start = area?.selectionStart ?? text.length;
		const end = area?.selectionEnd ?? text.length;
		const next = insertAt(text, start, end, piece, caret);
		text = next.text;
		onEdit?.(text);
		await tick();
		area?.focus();
		area?.setSelectionRange(next.caret, next.caret);
	}

	/** A select that acts and goes back to its prompt, so the same choice can be made twice. */
	function act(event: Event & { currentTarget: HTMLSelectElement }, run: (value: string) => void) {
		const value = event.currentTarget.value;
		event.currentTarget.value = '';
		if (value !== '') run(value);
	}
</script>

<textarea
	bind:this={area}
	class="expression"
	{rows}
	spellcheck="false"
	aria-label={label}
	aria-invalid={invalid}
	bind:value={text}
	oninput={() => onEdit?.(text)}></textarea>

<div class="palette">
	<select
		aria-label="Insert an operator into {label}"
		onchange={(event) =>
			act(event, (name) => {
				const { piece, caret } = operatorPiece(name);
				void insert(piece, caret);
			})}
	>
		<option value="">ƒ operator…</option>
		{#each groups as { group, operators } (group)}
			<optgroup label={group}>
				{#each operators as operator (operator.name)}
					<option value={operator.name} title={operator.doc}>{operator.name}</option>
				{/each}
			</optgroup>
		{/each}
	</select>

	<select
		aria-label="Insert a property into {label}"
		disabled={keys.length === 0}
		onchange={(event) =>
			act(event, (name) => {
				picked = name;
				void insert(propertyPiece(name));
			})}
	>
		<option value="">{keys.length === 0 ? 'no properties' : 'property…'}</option>
		{#each keys as each (each.key)}
			<option value={each.key}>{each.key}</option>
		{/each}
	</select>

	{#if values.length > 0}
		<select
			aria-label="Insert a value of {picked} into {label}"
			onchange={(event) => act(event, (literal) => void insert(valuePiece(literal)))}
		>
			<option value="">value…</option>
			{#each values as { literal, count } (literal)}
				<option value={literal}>{valuePiece(literal)}{count ? ` · ${count}` : ''}</option>
			{/each}
		</select>
	{:else if picked !== null && words.read === 'none' && words.onScan}
		<button type="button" class="quiet" disabled={words.scanning} onclick={words.onScan}>
			{words.scanning ? 'reading values…' : 'read its values'}
		</button>
	{/if}
</div>

<style>
	.expression {
		width: 100%;
		padding: var(--space-1);
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--ink);
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		line-height: 1.45;
		tab-size: 2;
		resize: vertical;

		&[aria-invalid='true'] {
			border-color: var(--error);
		}
	}

	.palette {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1);

		select {
			max-width: 8rem;
			font-size: var(--text-xs);
		}
	}
</style>
