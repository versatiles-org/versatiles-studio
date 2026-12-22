<script lang="ts">
	import { PURE } from '../../styles/tokens';
	import HelperPopover from './HelperPopover.svelte';
	import { colourOf, colourText } from './properties';

	// The colour helper of the property table (#50): a swatch, and under it a colour well with an opacity.
	//
	// **An opacity of its own**, because the browser's colour well has none in every WebView Studio runs
	// in, and a colour's alpha is half of why anyone opens this - a halo or a line half seen.
	//
	// **Tried while it is open, recorded when it closes** (Q77), as every helper's panel is: see
	// `HelperPopover`.

	let {
		value,
		fallback,
		label,
		onTry,
		onSet,
		onCancel
	}: {
		value: unknown;
		/** The spec's default, which is what the map draws when nothing is set. */
		fallback?: string;
		label: string;
		onTry: (value: string) => void;
		onSet: (value: string) => void;
		onCancel: () => void;
	} = $props();

	const shown = $derived(colourOf(value ?? fallback));
	let open = $state(false);
	/** What was chosen while open, `null` until something is. Opening alone changes nothing. */
	let chosen = $state<{ hex: string; alpha: number } | null>(null);
	let swatch = $state<HTMLButtonElement>();

	// Black under an expression, as the spec's own default colour is: something the well can start from.
	const current = $derived(chosen ?? shown ?? { hex: PURE.black, alpha: 1 });

	function toggle() {
		if (open) return close();
		open = true;
		chosen = null;
	}

	function pick(next: { hex: string; alpha: number }) {
		chosen = next;
		onTry(colourText(next.hex, next.alpha));
	}

	/** Closes, recording what was chosen - or nothing, if nothing was. */
	function close() {
		if (chosen) onSet(colourText(chosen.hex, chosen.alpha));
		open = false;
		chosen = null;
	}

	function cancel() {
		if (chosen) onCancel();
		open = false;
		chosen = null;
		swatch?.focus();
	}
</script>

<button
	bind:this={swatch}
	type="button"
	class={['swatch', { empty: shown === null }]}
	style:--colour={colourText(current.hex, current.alpha)}
	aria-label={label}
	aria-expanded={open}
	title={shown === null ? `${label} - an expression, or not a colour` : label}
	onclick={toggle}
></button>

{#if open && swatch}
	<HelperPopover anchor={swatch} {label} onClose={close} onCancel={cancel}>
		<label class="row">
			<span>Colour</span>
			<input
				type="color"
				value={current.hex}
				oninput={(event) => pick({ hex: event.currentTarget.value, alpha: current.alpha })}
			/>
		</label>
		<label class="row">
			<span>Opacity</span>
			<input
				type="range"
				min="0"
				max="100"
				value={Math.round(current.alpha * 100)}
				oninput={(event) => pick({ hex: current.hex, alpha: Number(event.currentTarget.value) / 100 })}
			/>
			<output>{Math.round(current.alpha * 100)} %</output>
		</label>
	</HelperPopover>
{/if}

<style>
	/* A colour well's size, showing the colour over a checkerboard so that an alpha can be seen. */
	.swatch {
		inline-size: 1.1rem;
		block-size: 1.1rem;
		padding: 0;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background:
			linear-gradient(var(--colour), var(--colour)),
			repeating-conic-gradient(var(--ink-2) 0 25%, var(--surface) 0 50%) 0 0 / 0.5rem 0.5rem;

		&[aria-expanded='true'] {
			border-color: var(--accent);
		}

		/* An expression or something unreadable: hatched, as the pipeline's empty well is. */
		&.empty {
			background: linear-gradient(135deg, transparent 45%, var(--ink-2) 45%, var(--ink-2) 55%, transparent 55%);
		}
	}

	.row {
		display: grid;
		grid-template-columns: var(--label-width) minmax(0, 1fr) auto;
		align-items: center;
		gap: var(--space-1);
	}
</style>
