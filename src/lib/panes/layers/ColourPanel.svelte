<script lang="ts">
	import { untrack } from 'svelte';
	import Field from '../../common/Field.svelte';
	import Note from '../../common/Note.svelte';
	import Tabs from '../../common/Tabs.svelte';
	import { count } from '../../common/format';
	import { GRADIENTS, sample } from '../../common/gradients';
	import type { Properties } from '../../map/features-in-view';
	import { PURE } from '../../styles/tokens';
	import {
		boundaries,
		numericFields,
		fromExpression,
		swatch,
		tally,
		valuesOf,
		type ByValue,
		type Spacing
	} from './by-value';
	import { toHex } from './paint';

	// A layer's colour: one, or one for each value (#44).
	//
	// **Beside the layer and not a dialog**, because choosing colours is trying them, and a dialog
	// covers the map they are tried on. Every change is on the map at once and nothing is recorded until
	// Done, so trying ten of them is one step back.
	//
	// **One size, whatever it holds** (the invariant in docs/ui.md): the classes take the room that is
	// left and scroll in it.
	//
	// **It opens on what the layer has.** A choropleth that Studio wrote comes back with its classes as
	// they are - moved boundaries too, which is why the spacing can be neither of the two.
	let {
		layer,
		colour,
		byValue,
		features,
		onChoose,
		onRead,
		onDone,
		onCancel
	}: {
		/** The layer's id, which is its name in the pane beside this. */
		layer: string;
		/** The colour it has now: a colour, or a choropleth's expression. Read once, on opening. */
		colour: unknown;
		/** Whether a layer of this type can be coloured by a value at all. */
		byValue: boolean;
		/** What the layer's features hold, where the map is looking. */
		features: Properties[];
		/** Puts a colour on the map, without recording it. */
		onChoose: (next: string | ByValue) => void;
		/** Reads the features in view again. */
		onRead: () => void;
		onDone: () => void;
		onCancel: () => void;
	} = $props();

	const FEWEST = 2;
	const MOST = 9;

	const opening = untrack(() => {
		const found = fromExpression(colour);
		return found && fromExpression(colour, valuesOf(features, found.field)[0]);
	});

	let tab = $state(untrack(() => (opening ? 'value' : 'one')));
	let flat = $state(
		untrack(() => {
			if (typeof colour === 'string') return toHex(colour) ?? PURE.gray;
			// From a choropleth to one colour: its middle one, which is nearest to all of them.
			return opening?.colours[Math.floor(opening.colours.length / 2)] ?? PURE.gray;
		})
	);

	let field = $state(untrack(() => opening?.field ?? numericFields(features)[0] ?? ''));
	let smooth = $state(opening?.smooth ?? false);
	let classes = $state(opening?.stops.length ?? 5);
	let missing = $state(opening && opening.missing !== 'transparent' ? opening.missing : PURE.gray);
	let drawMissing = $state(opening ? opening.missing !== 'transparent' : false);

	/// **The colours a choropleth came with are one of the gradients, or its own.** They are kept as the
	/// anchors of a gradient without a name, so that a class more or fewer still has colours to take.
	const known = opening && recognise(opening.colours);
	let gradient = $state(known ? known.id : opening ? '' : 'viridis');
	let reverse = $state(known?.reverse ?? false);
	const own = opening?.colours.map((each) => each.slice(1)) ?? [];

	function recognise(colours: string[]): { id: string; reverse: boolean } | null {
		for (const { id, colors } of GRADIENTS) {
			const there = sample(colors, colours.length).map((digits) => `#${digits}`);
			if (there.join() === colours.join()) return { id, reverse: false };
			if (there.reverse().join() === colours.join()) return { id, reverse: true };
		}
		return null;
	}

	/// `null` once a boundary has been moved by hand, and for a choropleth whose boundaries these values
	/// would not give - the data changed, or the map looks elsewhere.
	let spacing = $state<Spacing | null>(untrack(() => (opening ? (spacingOf(opening) ?? null) : 'counts')));
	function spacingOf({ stops, smooth }: ByValue): Spacing | undefined {
		// From the second on: the first class's start is not in the style, see `fromExpression`.
		const from = smooth ? 0 : 1;
		const written = stops.slice(from).join();
		return (['counts', 'steps'] as const).find(
			(each) => boundaries(valuesOf(features, field), stops.length, each, smooth).slice(from).join() === written
		);
	}

	const fields = $derived([...new Set([...(opening ? [opening.field] : []), ...numericFields(features)])]);
	const values = $derived(valuesOf(features, field));
	let stops = $state<number[]>(untrack(() => opening?.stops ?? spaced('counts')));
	const counts = $derived(tally(values, stops));
	/// **Boundaries are worked out from values, so without any there is nothing to work out.** A choropleth
	/// opened while the map looks elsewhere keeps the ones it has, and its colours can still be changed.
	const unread = $derived(values.length === 0);

	const colours = $derived.by(() => {
		const anchors = GRADIENTS.find(({ id }) => id === gradient)?.colors ?? own;
		const along = sample(anchors, stops.length).map((digits) => `#${digits}`);
		return reverse ? along.reverse() : along;
	});
	const gradientPreview = $derived(swatch({ colours: colours.length > 0 ? colours : ['transparent'], smooth }));

	/// Rounded, "10.4M": in full, two populations leave no room for the name of what they count.
	function short(value: number): string {
		return value.toLocaleString('en-US', { notation: 'compact', maximumSignificantDigits: 3 });
	}

	function spaced(by: Spacing): number[] {
		return boundaries(valuesOf(features, field), classes, by, smooth);
	}

	/// Puts what the controls say on the map - after working the boundaries out anew, when a control they
	/// depend on was used. Boundaries set by hand are only given up for a control that has to.
	function choose(anew = false): void {
		if (tab === 'one') {
			onChoose(flat);
			return;
		}
		if (anew) {
			spacing ??= 'counts';
			stops = spaced(spacing);
		}
		if (stops.length < 2) return;
		onChoose({ field, smooth, stops, colours, missing: drawMissing ? missing : 'transparent' });
	}

	function show(next: string): void {
		if (next === tab) return;
		tab = next;
		// The classes as they were left, or worked out for the first time.
		choose(next === 'value' && stops.length < 2);
	}

	/// Sorted, so that a boundary moved past its neighbour goes where it now belongs. One that lands on
	/// another is not taken: two classes starting at one value are one class.
	function move(index: number, input: HTMLInputElement): void {
		const next = input.valueAsNumber;
		if (!Number.isFinite(next) || stops.some((other, at) => at !== index && other === next)) {
			input.value = String(stops[index]);
			return;
		}
		if (next === stops[index]) return;
		stops = stops.map((other, at) => (at === index ? next : other)).sort((a, b) => a - b);
		spacing = null;
		choose();
	}

	/// **Reading again is asking for boundaries that fit**, so they are worked out anew - unless someone
	/// set them, and then only the counts beside them change.
	let reading = false;
	function read(): void {
		reading = true;
		onRead();
	}
	$effect(() => {
		void features;
		untrack(() => {
			if (!reading) return;
			reading = false;
			if (!field) field = numericFields(features)[0] ?? '';
			if (spacing !== null && tab === 'value') choose(true);
		});
	});

	const problem = $derived.by(() => {
		if (features.length === 0) return 'Nothing of this layer is in view. Move the map to it, then read again.';
		if (fields.length === 0) return 'The features in view have no property that is a number.';
		if (values.length === 0) return `No feature in view has a number in “${field}”. Move the map, then read again.`;
		if (values[0] === values[values.length - 1])
			return 'Every value in view is the same, so there is nothing to tell apart.';
		return null;
	});

	let panel = $state<HTMLElement>();
	/// On the tab that is open, or on the one thing there is to set.
	$effect(() => panel?.querySelector<HTMLElement>('[aria-selected="true"], input')?.focus());
</script>

<div
	bind:this={panel}
	class="panel popover"
	role="dialog"
	aria-label="Colour of {layer}"
	tabindex="-1"
	onkeydown={(event) => {
		if (event.key !== 'Escape') return;
		event.stopPropagation();
		onCancel();
	}}
>
	<strong class="truncate" title={layer}>{layer}</strong>

	{#if byValue}
		<Tabs
			items={[
				{ id: 'one', label: 'One colour' },
				{ id: 'value', label: 'By a value' }
			]}
			selected={tab}
			onSelect={show}
			label="How the layer is coloured"
		/>
	{/if}

	{#if tab === 'one'}
		<div class="rest">
			<Field label="Colour">
				<input
					type="color"
					value={flat}
					oninput={(event) => {
						flat = event.currentTarget.value;
						choose();
					}}
				/>
			</Field>
		</div>
	{:else}
		{#snippet range()}{values.length > 0 ? `${short(values[0])} – ${short(values[values.length - 1])}` : '–'}{/snippet}
		<Field label="Value" trail={range}>
			<select
				aria-label="Value"
				value={field}
				disabled={fields.length === 0}
				onchange={(event) => {
					field = event.currentTarget.value;
					choose(true);
				}}
			>
				{#each fields as name (name)}<option value={name}>{name}</option>{/each}
			</select>
		</Field>

		<!-- Two choices and not one list of their combinations: a gradient is easier to find as a word on
		     a button, and spacing its colours by counts is what makes one readable over skewed data. -->
		<Field label="Type" as="group">
			{#each [['Classes', false], ['Smooth', true]] as const as [label, value] (label)}
				<button
					type="button"
					class="button"
					class:on={smooth === value}
					aria-pressed={smooth === value}
					disabled={unread}
					onclick={() => {
						smooth = value;
						choose(true);
					}}
				>
					{label}
				</button>
			{/each}
		</Field>
		<Field label="Spacing" as="group">
			{#each [['Equal counts', 'counts'], ['Equal steps', 'steps']] as const as [label, value] (value)}
				<button
					type="button"
					class="button"
					class:on={spacing === value}
					aria-pressed={spacing === value}
					disabled={unread}
					title={value === 'counts' ? 'As many features in each' : 'As much of the range in each'}
					onclick={() => {
						spacing = value;
						choose(true);
					}}
				>
					{label}
				</button>
			{/each}
		</Field>

		<Field label="Colours">
			<select
				value={gradient}
				onchange={(event) => {
					gradient = event.currentTarget.value;
					choose();
				}}
			>
				{#if own.length > 0 && !known}<option value="">its own</option>{/if}
				{#each GRADIENTS as { id, label } (id)}<option value={id}>{label}</option>{/each}
			</select>
		</Field>
		{#snippet turned()}
			<label class="check">
				<input
					type="checkbox"
					checked={reverse}
					onchange={(event) => {
						reverse = event.currentTarget.checked;
						choose();
					}}
				/>
				Reverse
			</label>
		{/snippet}
		<Field label="Number" as="group" trail={turned}>
			<input
				type="number"
				aria-label="Number of colours"
				disabled={unread}
				min={FEWEST}
				max={MOST}
				value={classes}
				onchange={(event) => {
					const next = Math.round(event.currentTarget.valueAsNumber);
					if (next >= FEWEST && next <= MOST) {
						classes = next;
						choose(true);
					}
					event.currentTarget.value = String(classes);
				}}
			/>
		</Field>

		<div class="preview" data-testid="by-value-preview" style:background-image={gradientPreview}></div>

		<ol class="rest">
			{#each stops as stop, index (index)}
				{@const lowest = index === 0 && !smooth}
				<li>
					<span class="colour" style:background={colours[index]}></span>
					<!-- The first class has no boundary of its own: it is whatever is below the second. -->
					<input
						type="number"
						step="any"
						value={Number.isFinite(stop) ? stop : ''}
						disabled={lowest}
						aria-label={smooth ? `Value of colour ${index + 1}` : `Start of class ${index + 1}`}
						onchange={(event) => move(index, event.currentTarget)}
					/>
					{#if !smooth}
						<span class="to">{index + 1 < stops.length ? `to ${count(stops[index + 1])}` : 'and over'}</span>
						<span class="count" title="Features in view">{count(counts[index])}</span>
					{/if}
				</li>
			{/each}
		</ol>

		{#snippet without()}{count(features.length - values.length)}{/snippet}
		<Field label="No value" as="group" trail={without}>
			<select
				value={drawMissing ? 'drawn' : 'out'}
				aria-label="Features without a value"
				onchange={(event) => {
					drawMissing = event.currentTarget.value === 'drawn';
					choose();
				}}
			>
				<option value="out">not drawn</option>
				<option value="drawn">one colour</option>
			</select>
			<input
				type="color"
				class="well"
				value={missing}
				disabled={!drawMissing}
				aria-label="Colour of features without a value"
				oninput={(event) => {
					missing = event.currentTarget.value;
					choose();
				}}
			/>
		</Field>

		<div class="slot" style:--lines={2}>
			{#snippet again()}<button type="button" class="quiet" onclick={read}>read again</button>{/snippet}
			<Note tone={problem ? 'problem' : 'hint'} action={again}>
				{problem ??
					`From the ${count(features.length)} features in view${
						stops.length < classes && spacing !== null ? `, whose values make only ${stops.length} classes` : ''
					}.`}
			</Note>
		</div>
	{/if}

	<div class="actions">
		<button type="button" class="button" onclick={onCancel}>Cancel</button>
		<button type="button" class="button primary" disabled={tab === 'value' && stops.length < 2} onclick={onDone}>
			Done
		</button>
	</div>
</div>

<style>
	.panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		width: 100%;
		height: 100%;
		padding: var(--space-5);
		font-size: var(--text-sm);
	}

	.rest {
		flex: 1 1 0;
		min-height: 0;
		margin: 0;
		padding: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		list-style: none;
	}

	.check {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-family: var(--font-ui);
	}

	.preview {
		flex: none;
		height: 1rem;
		border: 1px solid var(--rule);
	}

	li {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: 1px 0;
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;

		input {
			width: 6rem;
		}
	}

	.colour {
		flex: none;
		width: 1.1rem;
		height: 1.1rem;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
	}

	.to,
	.count {
		color: var(--ink-2);
	}

	.count {
		margin-left: auto;
	}

	.well:disabled {
		opacity: var(--disabled-opacity);
	}

	.actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-3);
	}
</style>
