<script lang="ts">
	import Icon from '../../common/Icon.svelte';
	import { untrack } from 'svelte';
	import Modal from '../../common/Modal.svelte';
	import Note from '../../common/Note.svelte';
	import { describeSteps, fromSteps, parseSteps, type Step } from './steps';

	// The helper behind a per-zoom curve - `raster_format`'s `quality` (S3.4, C2), `raster_mask`'s
	// `buffer` and `blur`, `dem_hillshade`'s `exaggeration`.
	//
	// **A helper, not the field.** The value stays a text box in the row, the way a path does: the
	// written form is what the VPL holds, what a person pastes from the CLI, and what `check` reports
	// on, so a control that replaced it would put the parameter one dialog away from being read. This
	// is the `…` beside it - see `NodeArgument`, where the same argument is made for a filename.
	//
	// **What the helper is for.** The written form is three rules pretending to be one value:
	// `80,70,14:50` means "80 at zoom 0, 70 from zoom 1, 50 from zoom 14", and none of that is
	// visible. A bare number is positional, so the comma advances a counter that starts before zoom 0;
	// every entry then fills forward to the last zoom. This shows the curve as the breakpoints it is
	// made of, and says underneath which zooms actually get what.
	//
	// **It commits once, on Use.** Editing the rows changes nothing until then, so a dialog opened to
	// look at a value and closed again leaves the document exactly as it was.
	let {
		value,
		integer,
		min,
		max,
		step: press,
		maxZoom,
		fallback,
		name,
		onUse,
		onClose
	}: {
		/** The parameter as written. Decoded on opening; nothing is written back until `onUse`. */
		value: string;
		/** Whether each value is a whole number. */
		integer: boolean;
		/** `null` where the operation takes any number. */
		min: number | null;
		max: number | null;
		/** How far the spinner goes, where upstream says. */
		step: number | null;
		/** The deepest zoom a breakpoint may name - the parser's own bound, not the source's. */
		maxZoom: number;
		/** The parameter's default, or empty: what the first step of an empty curve starts with. */
		fallback: string;
		/** The parameter's name, for the title and the labels. */
		name: string;
		onUse: (text: string) => void;
		onClose: () => void;
	} = $props();

	/// **The dialog's own copy, and the only place one is right.** The row's text box is the value
	/// while the dialog is shut; while it is open these rows are a draft, and a draft that wrote
	/// through on every keystroke would be a Cancel button that cancelled nothing.
	/// `untrack` because decoding happens once, when the dialog opens: following the prop afterwards
	/// would throw away whatever had been edited the moment the row's text box was touched behind it.
	let steps = $state<Step[]>(untrack(() => parseSteps(value, { integer, min, max, maxZoom })) ?? []);

	/// What the rows currently encode to - shown, so the text this will write is never a surprise.
	const encoded = $derived(fromSteps(steps));
	/// The curve that is, in its order rather than the rows'.
	const written = $derived(parseSteps(encoded, { integer, min, max, maxZoom }) ?? []);

	/// A value the parser refuses cannot be drawn as rows, and opening on an empty editor would look
	/// like the parameter was empty. Said instead, with the text left alone until Use is pressed.
	const unreadable = $derived(parseSteps(value, { integer, min, max, maxZoom }) === null);

	function change(index: number, part: Partial<Step>): void {
		steps = steps.map((step, at) => (at === index ? { ...step, ...part } : step));
	}

	/// **The first step is an endpoint, the rest continue the one before.** Adding to an empty curve
	/// starts at the default, which changes nothing. A quality has none; there the top of the range
	/// changes the image least. Every later row carries the previous row's value down, so adding a row alone
	/// is never a change to the curve.
	function add(): void {
		const first = fallback !== '' && Number.isFinite(Number(fallback)) ? Number(fallback) : (max ?? 0);
		const last = steps.at(-1);
		steps = [
			...steps,
			last ? { zoom: Math.min(last.zoom + 1, maxZoom), value: last.value } : { zoom: 0, value: first }
		];
	}

	/// A number typed into a row, held to the range the control carries so the operation is never
	/// asked to refuse what the form could have.
	const clamp = (raw: string, whole: boolean, lowest: number, highest: number): number | null => {
		const parsed = Number(raw);
		if (raw.trim() === '' || !Number.isFinite(parsed) || (whole && !Number.isInteger(parsed))) return null;
		return Math.min(Math.max(parsed, lowest), highest);
	};
</script>

<Modal title="By zoom: {name}" width="26rem" height="32rem" {onClose}>
	<Note>
		{#if unreadable}
			<!-- Said rather than corrected: the value is somebody's, and `check` is what explains what is
			     wrong with it, in the operation's own words. Use would overwrite it, so it says so. -->
			<code>{value}</code> is not a per-zoom curve, so there is nothing to show. Building one here replaces it.
		{:else}
			Each value holds from its zoom until the next one.
		{/if}
	</Note>

	<div class="steps slot">
		{#each steps as step, index (index)}
			<div class="step">
				<input
					type="number"
					class="value"
					value={step.value}
					min={min ?? undefined}
					max={max ?? undefined}
					step={press ?? (integer ? 1 : 'any')}
					aria-label="Value from zoom {step.zoom}"
					onblur={(event) => {
						const next = clamp(event.currentTarget.value, integer, min ?? -Infinity, max ?? Infinity);
						if (next !== null) change(index, { value: next });
						// What is held, if what was typed was refused or brought into range.
						event.currentTarget.value = String(next ?? step.value);
					}}
				/>
				<span class="from">from zoom</span>
				<input
					type="number"
					class="zoom"
					value={step.zoom}
					min="0"
					max={maxZoom}
					step="1"
					aria-label="First zoom for value {step.value}"
					onblur={(event) => {
						const next = clamp(event.currentTarget.value, true, 0, maxZoom);
						if (next !== null) change(index, { zoom: next });
						event.currentTarget.value = String(next ?? step.zoom);
					}}
				/>
				<button
					type="button"
					class="icon danger drop"
					title="Remove"
					aria-label="Remove the step at zoom {step.zoom}"
					onclick={() => (steps = steps.filter((_, at) => at !== index))}
				>
					<Icon name="remove" size="1em" />
				</button>
			</div>
		{/each}

		<button type="button" class="add" onclick={add}>+ step</button>
	</div>

	<!-- The two things the written form hides: which zooms get what, and what will actually be
	     written. Both read-only, so neither can come to disagree with the rows. -->
	<dl class="facts reading">
		<dt>Resolves to</dt>
		<dd class="slot">{describeSteps(written)}</dd>
		<dt>Writes</dt>
		<dd class="slot"><code>{encoded || '(nothing - clears the parameter)'}</code></dd>
	</dl>

	{#snippet actions()}
		<button type="button" class="button" onclick={onClose}>Cancel</button>
		<button type="button" class="button primary" onclick={() => onUse(encoded)}>Use</button>
	{/snippet}
</Modal>

<style>
	/* What the dialog leaves, however many steps there are. */
	.steps {
		display: flex;
		flex: 1 1 0;
		flex-direction: column;
		gap: var(--space-2);
		min-width: 0;
	}

	.step {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
	}

	/* Both boxes are narrow on purpose: a distance is a few digits and a zoom at most two, and a row
	   that filled the dialog would read as one field rather than as a pair. */
	.value {
		width: 6rem;
	}

	.zoom {
		width: 4.5rem;
	}

	.from {
		color: var(--ink-2);
		font-size: var(--text-sm);
		white-space: nowrap;
	}

	/* At the far end of the row, where every other row's × is. */
	.drop {
		margin-left: auto;
	}

	/* Set apart from the rows above: it is what they come to, not another of them. */
	.reading {
		padding-top: var(--space-3);
		border-top: 1px solid var(--rule);

		/* Two lines each, so a step added above does not lift the line it is added on. */
		dd {
			height: 3em;
			line-height: 1.5;
		}
	}
</style>
