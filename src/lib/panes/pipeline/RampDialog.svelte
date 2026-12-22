<script lang="ts">
	import ColorPicker from '../../common/ColorPicker.svelte';
	import Group from '../../common/Group.svelte';
	import Icon from '../../common/Icon.svelte';
	import { untrack } from 'svelte';
	import Modal from '../../common/Modal.svelte';
	import Note from '../../common/Note.svelte';
	import { GRADIENTS } from '../../common/gradients';
	import {
		addStop,
		fromRamp,
		generateRamp,
		hasDuplicates,
		isTranslucent,
		parseRamp,
		presetUnit,
		rampGradient,
		rampName,
		rangeProblem,
		toPercent,
		withUnit,
		type Generation,
		type Presets,
		type RampStop,
		type RampUnit
	} from './ramp';

	// The helper behind `dem_colorize`'s, `dem_hillshade`'s and `dem_slope`'s `ramp`.
	//
	// **A helper, not the field**, and it commits once, on Use, for the reasons `StepsDialog` gives. What
	// this one shows that the written form hides is the colours themselves, spaced by what they stand for.
	let {
		value,
		name,
		presets,
		unit,
		onUse,
		onClose
	}: {
		/** The parameter as written. Decoded on opening; nothing is written back until `onUse`. */
		value: string;
		/** The parameter's name, for the title. */
		name: string;
		/** The ramps upstream knows by name - the field's control carries them, `default` first. */
		presets: Presets;
		/** What written-out stops are in, which for a slope is the node's `unit` - see `rampUnit`. */
		unit: RampUnit;
		onUse: (text: string) => void;
		onClose: () => void;
	} = $props();

	/// **An unset parameter opens on `default`**, because adjusting the stock colours is likelier than
	/// starting from nothing. Not "what the map shows": unset is the tint for `dem_colorize` and no
	/// colours at all for `dem_hillshade`, so the note below says neither.
	const unset = untrack(() => value.trim() === '');
	const opening = untrack(() => rampName('default', presets));

	/// **A named ramp stays a name** until one of its stops is edited. Writing `default` rather than
	/// its ten stops keeps the document short and follows upstream if its tint changes; the stops are
	/// only there to look at and to start a custom ramp from.
	let preset = $state<string | null>(untrack(() => rampName(value, presets) ?? (unset ? opening : null)));

	/// The dialog's own draft - see `StepsDialog`, which explains the `untrack`.
	let stops = $state<RampStop[]>(untrack(() => parseRamp(preset ?? value, presets)) ?? []);

	/// **What `stops` are in.** A name's are in a unit of its own: `dem_slope ramp=default` is degrees on
	/// a node that says percent too, so its stops are labelled that way until they are the document's
	/// (#36).
	const shown = $derived(preset === null ? unit : presetUnit(unit));

	const encoded = $derived(preset ?? fromRamp(stops));
	const unreadable = $derived(!unset && parseRamp(value, presets) === null);
	/// Sorting keeps the stops ascending, but not apart. Said here, rather than left for `check`.
	const duplicates = $derived(hasDuplicates(stops));

	/// Sorted on every change, so a stop moved past its neighbour goes where it now belongs. Any edit
	/// makes the ramp custom, since the name no longer says what the stops are - and from then on they
	/// are read in the node's unit, so a named ramp's go into it here rather than meaning another slope.
	function replace(next: RampStop[], from: RampUnit = shown): void {
		const sorted = [...next].sort((a, b) => a.value - b.value);
		stops = from === unit ? sorted : toPercent(sorted);
		preset = null;
	}

	/// Picking a name shows its stops; picking `custom` keeps the stops as they are, to edit.
	function choose(name: string): void {
		if (name === '') {
			replace(stops);
			return;
		}
		stops = parseRamp(name, presets) ?? [];
		preset = name;
	}

	/// **The generator** (#17): a gradient over a range, written as ordinary stops so they can be
	/// edited afterwards and need nothing new upstream. Generating replaces every stop, and shows in the
	/// preview above; as with every other edit here, nothing is written until Use, and the map does not
	/// rebuild until then.
	///
	/// Viridis first, not the rainbow: the rainbow is the one for picking out a band, and reads badly
	/// for many people as a general-purpose ramp, so it is offered and not suggested.
	let gradientId = $state('viridis');
	let low = $state<number>(untrack(() => unit.range.low));
	let high = $state<number>(untrack(() => unit.range.high));
	let reverse = $state(false);
	let outside = $state<Generation['outside']>('hold');

	const gradient = $derived(GRADIENTS.find((candidate) => candidate.id === gradientId) ?? GRADIENTS[0]);
	const problem = $derived(rangeProblem(low, high, unit));
	/// The chosen gradient on its own, beside its name, since a `<select>` cannot show colours.
	const swatch = $derived(rampGradient(generateRamp({ gradient, ...unit.range, unit, reverse, outside: 'hold' })));
	const translucent = $derived(isTranslucent(stops));

	function generate(): void {
		if (problem !== null) return;
		replace(generateRamp({ gradient, low, high, unit, reverse, outside }), unit);
	}
</script>

<Modal title="Colours by {unit.quantity}: {name}" width="26rem" height="44rem" {onClose}>
	<Note>
		{#if unreadable}
			<code>{value}</code> is not a list of stops or a ramp's name, so there is nothing to show. Building one here replaces
			it.
		{:else}
			{unset ? 'Not set. ' : ''}Use writes the colours below into the parameter.
		{/if}
	</Note>

	<dl class="facts">
		<dt><label for="ramp-preset">Colours</label></dt>
		<dd>
			<select id="ramp-preset" value={preset ?? ''} onchange={(event) => choose(event.currentTarget.value)}>
				{#each presets as { name } (name)}
					<option value={name}>{name}</option>
				{/each}
				<option value="">custom</option>
			</select>
		</dd>
	</dl>

	<div class="preview" data-testid="ramp-preview" style:background-image={rampGradient(stops)}></div>

	<!-- **What scrolls**: the generator when it is open, and the stops, of which a named ramp has as many
	     as it likes. -->
	<div class="work slot">
		<details class="generate">
			<summary>Generate from a gradient</summary>
			<dl class="facts">
				<dt><label for="ramp-gradient">Gradient</label></dt>
				<dd class="gradient">
					<select id="ramp-gradient" bind:value={gradientId}>
						{#each GRADIENTS as option (option.id)}
							<option value={option.id}>{option.label}</option>
						{/each}
					</select>
					<span class="swatch" style:background-image={swatch}></span>
				</dd>
				<dt><label for="ramp-low">From</label></dt>
				<dd>
					<input id="ramp-low" type="number" class="value" step="any" bind:value={low} />
					<span class="unit">{unit.symbol}</span>
				</dd>
				<dt><label for="ramp-high">To</label></dt>
				<dd>
					<input id="ramp-high" type="number" class="value" step="any" bind:value={high} />
					<span class="unit">{unit.symbol}</span>
				</dd>
				<dt><label for="ramp-outside">Outside</label></dt>
				<dd>
					<select id="ramp-outside" bind:value={outside}>
						<option value="hold">keep the end colours</option>
						<option value="transparent">transparent</option>
					</select>
				</dd>
				<dt></dt>
				<dd><label><input type="checkbox" bind:checked={reverse} /> Reverse</label></dd>
			</dl>
			<div class="slot">
				{#if problem}<Note>{problem}</Note>{/if}
			</div>
			<button type="button" class="button" disabled={problem !== null} onclick={generate}>Replace the stops</button>
		</details>

		<!-- Adding is on the heading's line: at the foot of the list it went up and down with the number of
	     stops the picked ramp has. -->
		<Group title="Stops">
			{#snippet action()}
				<button type="button" class="add" onclick={() => replace(addStop(stops, shown))}>+ stop</button>
			{/snippet}
			<div class="stops">
				{#each stops as stop, index (index)}
					{const at = $derived(withUnit(stop.value, shown))}
					<div class="stop">
						<input
							type="number"
							class="value"
							value={stop.value}
							step="any"
							aria-label="{shown.quantity === 'slope' ? 'Slope' : 'Elevation'} of stop {index + 1}, in {shown.name}"
							onblur={(event) => {
								const next = event.currentTarget.valueAsNumber;
								if (Number.isFinite(next) && next !== stop.value) {
									replace(stops.map((other, i) => (i === index ? { ...other, value: next } : other)));
								} else event.currentTarget.value = String(stop.value);
							}}
						/>
						<span class="unit">{shown.symbol}</span>
						<ColorPicker
							value={stop.color}
							spelling="hex"
							label="Colour at {at}"
							onPick={(color) => replace(stops.map((other, i) => (i === index ? { ...other, color } : other)))}
						/>
						<code class="digits">{stop.color}</code>
						<button
							type="button"
							class="icon danger drop"
							title="Remove"
							aria-label="Remove the stop at {at}"
							onclick={() => replace(stops.filter((_, i) => i !== index))}
						>
							<Icon name="remove" size="1em" />
						</button>
					</div>
				{/each}
			</div>
		</Group>
	</div>

	<!-- What there is to say about the colours above, in room it has to itself - first what stops Use. -->
	<div class="slot" style:--lines={4}>
		{#if duplicates}
			<Note>Two stops share {unit.one}. Move one of them to use this.</Note>
		{/if}
		{#if shown !== unit}
			<Note tone="aside">
				<code>{preset}</code> is in {shown.name} whatever <code>unit</code> says. Editing it writes its stops out in {unit.name},
				and the colours between them shift slightly.
			</Note>
		{/if}
		{#if translucent}
			<!-- Said because it is invisible in the preview and shows up in the file size. -->
			<Note tone="aside">
				Transparent colours make RGBA tiles, and a JPEG source's tiles become PNG, which are larger.
			</Note>
		{/if}
	</div>

	<dl class="facts reading">
		<dt>Writes</dt>
		<dd class="slot"><code>{encoded || '(nothing - clears the parameter)'}</code></dd>
	</dl>

	{#snippet actions()}
		<button type="button" class="button" onclick={onClose}>Cancel</button>
		<button type="button" class="button primary" disabled={duplicates} onclick={() => onUse(encoded)}>Use</button>
	{/snippet}
</Modal>

<style>
	.preview {
		flex: none;
		height: 1.5rem;
		border: 1px solid var(--rule);
	}

	.work {
		flex: 1 1 0;
		/* Room for the scrollbar with or without one, or a longer ramp moves every row's ×. */
		scrollbar-gutter: stable;
	}

	/* Folded away by default: most opens adjust a ramp rather than build one. */
	.generate {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin-bottom: var(--space-3);
		padding-bottom: var(--space-3);
		border-bottom: 1px solid var(--rule);

		summary {
			cursor: pointer;
			font-size: var(--text-sm);
		}

		/* Not stretched across the dialog: it is one action of several here, not the dialog's own. */
		button {
			align-self: flex-start;
		}
	}

	.gradient {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.swatch {
		flex: 1;
		height: 1rem;
		border: 1px solid var(--rule);
	}

	.stops {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		min-width: 0;
	}

	.stop {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
	}

	.value {
		width: 6rem;
	}

	.unit {
		color: var(--ink-2);
		font-size: var(--text-sm);
	}

	.digits {
		font-size: var(--text-sm);
	}

	/* At the far end of the row, where every other row's × is. */
	.drop {
		margin-left: auto;
	}

	/* Set apart from the rows above: it is what they come to, not another of them. */
	.reading {
		padding-top: var(--space-3);
		border-top: 1px solid var(--rule);

		/* A name is a word and its stops are a paragraph; this is the same two lines for either. */
		dd {
			height: 3em;
			line-height: 1.5;
		}
	}
</style>
