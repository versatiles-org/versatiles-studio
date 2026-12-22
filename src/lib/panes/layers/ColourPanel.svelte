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
		blended,
		grounded,
		likelyField,
		merge,
		moved,
		otherFields,
		resized,
		split,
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
	// **What somebody set stays set.** Boundaries are either worked out by Studio, and then follow every
	// control they depend on, or set by hand, and then only change where they are changed - and which of
	// the two it is can be read off the Spacing. Colours are the same: a gradient's, or somebody's own.
	//
	// **It opens on what the layer has.** A choropleth that Studio wrote comes back with its boundaries as
	// they are. Those these features would not give are as good as set by hand.
	let {
		layer,
		colour,
		byValue,
		features,
		nothing = 'Nothing of this layer is in view.',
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
		/** Why that is nothing, when it is. */
		nothing?: string;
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
		return found && fromExpression(colour, valuesOf(features, found.field, found.except)[0]);
	});

	let tab = $state(untrack(() => (opening ? 'value' : 'one')));
	let flat = $state(
		untrack(() => {
			if (typeof colour === 'string') return toHex(colour) ?? PURE.gray;
			// From a choropleth to one colour: its middle one, which is nearest to all of them.
			return opening?.colours[Math.floor(opening.colours.length / 2)] ?? PURE.gray;
		})
	);

	let field = $state(untrack(() => opening?.field ?? likelyField(features)));
	let smooth = $state(opening?.smooth ?? false);
	let classes = $state(opening?.stops.length ?? 5);
	let missing = $state(opening && opening.missing !== 'transparent' ? opening.missing : PURE.gray);
	let except = $state.raw<number[]>(opening?.except ?? []);
	let drawMissing = $state(opening ? opening.missing !== 'transparent' : false);

	/// **The colours are one of the gradients, or somebody's own**, which are kept while a gradient is tried
	/// so that there is a way back. In the gradient's order, so that Reverse turns these round too.
	const known = opening && recognise(opening.colours);
	let gradient = $state(known ? known.id : opening ? '' : 'viridis');
	let reverse = $state(known?.reverse ?? false);
	let own = $state.raw<string[]>(known ? [] : (opening?.colours ?? []));

	function recognise(colours: string[]): { id: string; reverse: boolean } | null {
		for (const { id, colors } of GRADIENTS) {
			const there = sample(colors, colours.length).map((digits) => `#${digits}`);
			if (there.join() === colours.join()) return { id, reverse: false };
			if (there.reverse().join() === colours.join()) return { id, reverse: true };
		}
		return null;
	}

	let spacing = $state<Spacing | 'hand'>(untrack(() => (opening ? (spacingOf(opening) ?? 'hand') : 'counts')));
	/// Boundaries set by hand, of the properties left since: they fit no other, and are there on the way back.
	const left: Record<string, number[]> = {};
	function spacingOf({ stops, smooth }: ByValue): Spacing | undefined {
		// From the second on: the first class's start is not in the style, see `fromExpression`.
		const from = smooth ? 0 : 1;
		const written = stops.slice(from).join();
		return (['counts', 'steps'] as const).find(
			(each) =>
				boundaries(valuesOf(features, field, except), stops.length, each, smooth)
					.slice(from)
					.join() === written
		);
	}

	const fields = $derived([...new Set([...(opening ? [opening.field] : []), ...numericFields(features)])]);
	const others = $derived(otherFields(features).filter(({ name }) => !fields.includes(name)));
	const values = $derived(valuesOf(features, field, except));
	let stops = $state.raw<number[]>(untrack(() => opening?.stops ?? spaced('counts')));
	const counts = $derived(tally(values, stops));
	/// **Boundaries are worked out from values, so without any there is nothing to work out.** A choropleth
	/// opened while the map looks elsewhere keeps the ones it has, and everything else can be changed.
	const unread = $derived(values.length === 0);
	const stuck = $derived(unread && spacing !== 'hand');

	const colours = $derived.by(() => {
		const named = GRADIENTS.find(({ id }) => id === gradient);
		// Values that make fewer classes than asked for leave the rest of somebody's colours for later.
		const along = named
			? sample(named.colors, stops.length).map((digits) => `#${digits}`)
			: resized(own, Math.max(own.length, stops.length)).slice(0, stops.length);
		return reverse ? along.reverse() : along;
	});
	const gradientPreview = $derived(swatch({ colours: colours.length > 0 ? colours : ['transparent'], smooth }));

	/// Rounded, "10.4M": in full, two populations leave no room for the name of what they count.
	function short(value: number): string {
		return value.toLocaleString('en-US', { notation: 'compact', maximumSignificantDigits: 3 });
	}

	function spaced(by: Spacing): number[] {
		return boundaries(valuesOf(features, field, except), classes, by, smooth);
	}

	/// Puts what the controls say on the map - after working the boundaries out anew, when a control they
	/// depend on was used and they are not set by hand.
	function choose(anew = false): void {
		if (tab === 'one') {
			onChoose(flat);
			return;
		}
		// Without any values the ones there are stay: the map moved away, and they are no worse for it.
		if (anew && spacing !== 'hand' && !unread) stops = spaced(spacing);
		if (stops.length < 2) return;
		if (smooth && !Number.isFinite(stops[0])) stops = grounded(stops, values[0]);
		onChoose({
			field,
			smooth,
			stops,
			colours,
			missing: drawMissing ? missing : 'transparent',
			...(except.length > 0 ? { except } : {})
		});
	}

	function show(next: string): void {
		if (next === tab) return;
		tab = next;
		// The classes as they were left, or worked out for the first time.
		choose(next === 'value' && stops.length < 2);
	}

	/// A boundary that lands on another is not taken: two classes starting at one value are one class.
	function move(index: number, input: HTMLInputElement): void {
		const to = input.valueAsNumber;
		if (to === stops[index]) return;
		const next = Number.isFinite(to) ? moved(stops, index, to, smooth, values[0]) : null;
		if (!next) {
			input.value = Number.isFinite(stops[index]) ? String(stops[index]) : '';
			return;
		}
		stops = next;
		spacing = 'hand';
		choose();
	}

	/// Boundaries set for one property say nothing about another, so this is the one control that puts them
	/// aside.
	function pick(next: string): void {
		if (spacing === 'hand') left[field] = stops;
		else delete left[field];
		field = next;
		if (left[next]) {
			stops = left[next];
			spacing = 'hand';
		} else {
			if (spacing === 'hand') spacing = 'counts';
			stops = [];
		}
		choose(true);
	}

	/// The numbers that say there is no value. What is not a list of numbers is not taken.
	function exclude(input: HTMLInputElement): void {
		const next = input.value
			.split(/[\s,;]+/)
			.filter(Boolean)
			.map(Number);
		if (next.every(Number.isFinite) && next.join() !== except.join()) {
			except = [...new Set(next)];
			choose(true);
		}
		input.value = except.join(', ');
	}

	/// One colour, which makes all of them somebody's own.
	function paint(index: number, colour: string): void {
		const from = gradient !== '' ? (reverse ? [...colours].reverse() : colours) : own;
		const at = reverse ? stops.length - 1 - index : index;
		own = resized(from, Math.max(from.length, stops.length)).map((each, other) => (other === at ? colour : each));
		gradient = '';
		choose();
	}

	/// **One more and one less again is where it started.** Splitting and merging do not undo each other, so
	/// a number gone past by one press would cost a boundary or a colour somebody chose. Each size is kept
	/// until something else is changed.
	type Size = { stops: number[]; own: string[] };
	let sizes: { last: Size; known: Record<number, Size> } | null = null;

	/// How many there are. Worked out anew, or - set by hand - split and merged one by one.
	function resize(wanted: number): void {
		const hand = spacing === 'hand';
		if (!sizes || sizes.last.own !== own || (hand && sizes.last.stops !== stops)) {
			sizes = { last: { stops, own }, known: {} };
		}
		sizes.known[hand ? stops.length : classes] = { stops, own };
		const before = sizes.known[wanted];
		if (before) {
			own = before.own;
			if (hand) stops = before.stops;
		} else if (hand) step(wanted);
		else if (gradient === '') own = resized(own, wanted);
		classes = hand ? stops.length : wanted;
		choose(true);
		sizes.last = { stops, own };
	}

	function step(wanted: number): void {
		let shown = colours;
		while (stops.length !== wanted) {
			const more = stops.length < wanted;
			const next = more ? split(values, stops) : merge(values, stops, smooth);
			if (!next) break;
			// The outermost colours stay the outermost: the last class is split below its colour, and gives
			// it to the one it is merged with.
			const last = shown.length - 1;
			shown = more
				? blended(shown, Math.min(next.at, last))
				: shown.filter((_, index) => index !== (next.at === last ? last - 1 : next.at));
			stops = next.stops;
		}
		if (gradient === '') own = reverse ? [...shown].reverse() : shown;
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
			if (!field) field = likelyField(features);
			if (spacing !== 'hand' && tab === 'value') choose(true);
		});
	});

	const problem = $derived.by(() => {
		if (features.length === 0) return nothing;
		if (fields.length === 0) return 'The features in view have no property that is a number.';
		if (values.length === 0) return `No feature in view has a number in “${field}”. Move the map, then read again.`;
		if (values[0] === values[values.length - 1])
			return 'Every value in view is the same, so there is nothing to tell apart.';
		return null;
	});

	/// Where the numbers come from - and, when most features have none, that: it is how a table looks that was
	/// joined on the wrong column.
	const said = $derived.by(() => {
		const without = features.length - values.length;
		const from =
			without > features.length / 2
				? `Of the ${count(features.length)} features in view, ${count(without)} have no value.`
				: `From the ${count(features.length)} features in view.`;
		const fewer = stops.length < classes && spacing !== 'hand';
		return fewer ? `${from} Their values make only ${stops.length} classes.` : from;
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
				disabled={fields.length + others.length === 0}
				onchange={(event) => pick(event.currentTarget.value)}
			>
				{#if field === ''}<option value="" disabled>{others.length > 0 ? 'none is a number' : 'none'}</option>{/if}
				{#each fields as name (name)}<option value={name}>{name}</option>{/each}
				{#each others as { name, holds } (name)}<option value={name} disabled>{name} ({holds})</option>{/each}
			</select>
		</Field>

		<!-- Two choices and not one list of their combinations: a gradient is easier to find as a word on
		     a button, and spacing its colours by counts is what makes one readable over skewed data. -->
		<Field label="Type" as="group">
			{#each [['Classes', false], ['Smooth', true]] as const as [label, value] (label)}
				<button
					type="button"
					class={['button', { on: smooth === value }]}
					aria-pressed={smooth === value}
					disabled={stuck}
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
					class={['button', { on: spacing === value }]}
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
			<!-- Lit by typing a boundary too. Pressed, it keeps the ones there are - to see the same ones
			     in classes and smooth, say. -->
			<button
				type="button"
				class={['button', { on: spacing === 'hand' }]}
				aria-pressed={spacing === 'hand'}
				disabled={stops.length < 2}
				title="Keep these numbers, and change them below"
				onclick={() => (spacing = 'hand')}
			>
				By hand
			</button>
		</Field>

		<Field label="Colours">
			<select
				value={gradient}
				onchange={(event) => {
					gradient = event.currentTarget.value;
					choose();
				}}
			>
				{#if own.length > 0}<option value="">Own colours</option>{/if}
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
				disabled={stuck}
				min={FEWEST}
				max={MOST}
				value={spacing === 'hand' ? stops.length : classes}
				onchange={(event) => {
					const next = Math.round(event.currentTarget.valueAsNumber);
					if (next >= FEWEST && next <= MOST) resize(next);
					event.currentTarget.value = String(spacing === 'hand' ? stops.length : classes);
				}}
			/>
		</Field>

		<div class="preview" data-testid="by-value-preview" style:background-image={gradientPreview}></div>

		<!-- What the numbers are is the one thing the two types disagree on, and why they differ. -->
		<div class="heading" aria-hidden="true">
			<span>{smooth ? 'exactly at' : 'from'}</span>
			{#if !smooth}<span>in view</span>{/if}
		</div>
		<ol class="rest">
			{#each stops as stop, index (index)}
				{const lowest = $derived(index === 0 && !smooth)}
				<li>
					<input
						type="color"
						class="colour"
						value={colours[index]}
						aria-label={smooth ? `Colour ${index + 1}` : `Colour of class ${index + 1}`}
						oninput={(event) => paint(index, event.currentTarget.value)}
					/>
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

		<Field label="Also no value">
			<input
				type="text"
				value={except.join(', ')}
				placeholder="such as -999"
				spellcheck="false"
				onchange={(event) => exclude(event.currentTarget)}
			/>
		</Field>

		<!-- Beside the sentence and not at its end, which is somewhere else for every sentence. -->
		<div class="slot origin" style:--lines={2}>
			<Note tone={problem ? 'problem' : 'hint'}>{problem ?? said}</Note>
			<button type="button" class="quiet" onclick={read}>read again</button>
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
	.origin {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-3);

		button {
			flex: none;
		}
	}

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

	/* Over the column of numbers, which starts past the colours. */
	.heading {
		display: flex;
		justify-content: space-between;
		margin-bottom: calc(-1 * var(--space-2));
		padding-left: calc(1.4rem + var(--space-3));
		color: var(--ink-2);
		font-size: var(--text-xs);
	}

	li {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: 1px 0;
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;

		input[type='number'] {
			width: 6rem;
		}
	}

	.colour {
		flex: none;
		inline-size: 1.4rem;
		block-size: 1.2rem;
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
