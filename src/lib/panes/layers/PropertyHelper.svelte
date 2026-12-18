<script lang="ts">
	import ColourHelper from './ColourHelper.svelte';
	import NumberHelper from './NumberHelper.svelte';
	import type { Helper } from './properties';

	// The helper beside a property's field, by the spec's type (Q75).
	//
	// **Beside the field, never instead of it**, as in the pipeline pane (C2): the field holds the
	// written value, which can be an expression no helper can show, and a helper only ever writes a
	// plain value into it. What a helper sets is one undo step, as Return is (Q77): a select or a
	// checkbox at once, a helper that is dragged when it closes, having shown each value meanwhile.

	let {
		helper,
		value,
		label,
		onTry,
		onSet,
		onCancel
	}: {
		helper: Helper | null;
		/** The property's value as the map has it: its own, the theme's, or nothing. */
		value: unknown;
		/** Named for a screen reader, since the control alone does not say which property it sets. */
		label: string;
		/** Shows a value on the map without recording it. */
		onTry: (value: unknown) => void;
		onSet: (value: unknown) => void;
		/** Takes the map back to what is recorded. */
		onCancel: () => void;
	} = $props();

	/** An expression, which none of these helpers can show - so they say so rather than guess. */
	const computed = $derived(Array.isArray(value));
</script>

{#if helper?.kind === 'enum'}
	<!-- **The value as it is, even when it is none of the options.** An expression, or nothing set,
	     selects the empty entry, which says which of the two it is; picking an option replaces it. -->
	<select
		class="helper"
		aria-label={label}
		value={typeof value === 'string' && helper.options.includes(value) ? value : ''}
		onchange={(event) => onSet(event.currentTarget.value)}
	>
		<option value="" disabled>{computed ? 'ƒ expression' : '—'}</option>
		{#each helper.options as option (option)}
			<option value={option}>{option}{option === helper.fallback ? ' (default)' : ''}</option>
		{/each}
	</select>
{:else if helper?.kind === 'boolean'}
	<!-- Indeterminate over an expression: neither ticked nor not, because it is decided per feature. -->
	<input
		type="checkbox"
		class="helper"
		aria-label={label}
		title={helper.fallback === undefined ? label : `${label} - ${helper.fallback} by default`}
		checked={computed ? false : ((value ?? helper.fallback) as boolean) === true}
		indeterminate={computed}
		onchange={(event) => onSet(event.currentTarget.checked)}
	/>
{:else if helper?.kind === 'color'}
	<ColourHelper {value} fallback={helper.fallback} {label} {onTry} {onSet} {onCancel} />
{:else if helper?.kind === 'number'}
	<NumberHelper {helper} {value} {label} {onTry} {onSet} {onCancel} />
{:else}
	<span></span>
{/if}

<style>
	/* As small as the field beside it: a row is one line. */
	select.helper {
		max-width: 7rem;
		padding: 0 var(--space-1);
		font-size: var(--text-xs);
	}
</style>
