<script lang="ts">
	import { isExpression } from '@maplibre/maplibre-gl-style-spec';
	import Picker from '../../common/Picker.svelte';
	import type { Face } from '../../ipc/commands';
	import ColourHelper from './ColourHelper.svelte';
	import ExpressionHelper from './ExpressionHelper.svelte';
	import NumberHelper from './NumberHelper.svelte';
	import { fontItems } from './fonts';
	import { readCurve } from './curve';
	import { readMatch } from './match';
	import type { Words } from './operators';
	import type { Definition, Helper } from './properties';

	// The helper beside a property's field, by the spec's type (Q75).
	//
	// **Beside the field, never instead of it**, as in the pipeline pane (C2): the field holds the
	// written value, which can be an expression no helper can show, and a helper only ever writes a
	// plain value into it. What a helper sets is one undo step, as Return is (Q77): a select or a
	// checkbox at once, a helper that is dragged when it closes, having shown each value meanwhile.

	let {
		helper,
		def,
		key,
		words,
		faces,
		judge,
		value,
		label,
		onTry,
		onSet,
		onCancel
	}: {
		helper: Helper | null;
		/** The property's definition, if the spec knows it: what the expression helper offers by. */
		def: Definition | undefined;
		key: string;
		words: Words;
		/** The faces a label can be drawn in (#58), `null` until they are known. */
		faces: Face[] | null;
		/** MapLibre's objection to a value for this property, or `null`. */
		judge: (value: unknown) => string | null;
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

	/**
	 * Which helper goes beside the field: the type's, where it can show the value, and the expression
	 * helper where it cannot (#55) - a type without a helper, or an expression the type's cannot read,
	 * which for a number is anything but a curve or a number per value (#53). An expression is an array that begins with a name;
	 * `[2, 1]` is a dash pattern.
	 */
	const shown = $derived.by(() => {
		if (helper === null) return null;
		// A list of fonts begins with a name as well, so only the spec can tell it from an expression.
		if (helper.kind === 'font') return isExpression(value) ? null : helper;
		const expression = Array.isArray(value) && typeof value[0] === 'string';
		if (!expression) return helper;
		if (helper.kind !== 'number') return null;
		if (helper.byZoom && readCurve(value) !== null) return helper;
		return helper.byValue && readMatch(value) !== null ? helper : null;
	});
</script>

{#if shown?.kind === 'enum'}
	<!-- The value as it is, even when it is none of the options: nothing set selects the empty entry,
	     and picking an option replaces it. -->
	<select
		class="helper"
		aria-label={label}
		value={typeof value === 'string' && shown.options.includes(value) ? value : ''}
		onchange={(event) => onSet(event.currentTarget.value)}
	>
		<option value="" disabled>—</option>
		{#each shown.options as option (option)}
			<option value={option}>{option}{option === shown.fallback ? ' (default)' : ''}</option>
		{/each}
	</select>
{:else if shown?.kind === 'boolean'}
	<input
		type="checkbox"
		class="helper"
		aria-label={label}
		title={shown.fallback === undefined ? label : `${label} - ${shown.fallback} by default`}
		checked={((value ?? shown.fallback) as boolean) === true}
		onchange={(event) => onSet(event.currentTarget.checked)}
	/>
{:else if shown?.kind === 'color'}
	<ColourHelper {value} fallback={shown.fallback} {label} {onTry} {onSet} {onCancel} />
{:else if shown?.kind === 'font'}
	<!-- One face, not a stack: glyphs are served by a face's name, and a stack of two is no face's.
	     Two letters, because this column's width comes off every field in the table. -->
	<Picker label="Aa" name={label} items={fontItems(faces ?? [])} onPick={(id) => onSet([id])} />
{:else if shown?.kind === 'number'}
	<NumberHelper helper={shown} {value} {words} {label} {onTry} {onSet} {onCancel} />
{:else if def}
	<ExpressionHelper {value} {def} {key} {words} {label} {judge} {onTry} {onSet} {onCancel} />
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
