<script lang="ts">
	import Icon from '../../common/Icon.svelte';
	import Tabs from '../../common/Tabs.svelte';
	import HelperPopover from './HelperPopover.svelte';
	import { curveFrom, readCurve, writeCurve, type Curve } from './curve';
	import { readMatch, valuesOf, writeMatch, type ByValue } from './match';
	import type { Words } from './operators';
	import type { Helper } from './properties';

	// The number helper of the property table (#51): one number on a slider, or one per zoom.
	//
	// **The slider spans the spec's range**, and where the spec gives no maximum - a width in pixels -
	// one worked out on opening from the value, so a drag does not rescale the track under the pointer.
	// The field beside it takes any number, past that end too.
	//
	// **A curve where the spec allows one**: numbers it marks as interpolated over the zoom. It reads and
	// writes one shape (`curve.ts`); an expression of any other shape gets the expression helper instead
	// (`PropertyHelper`), so this never opens on something it cannot show.
	//
	// **A number per value where the spec lets features differ** (#53): a width per road class, as a
	// `match` (`match.ts`). The values offered are those the source's tiles hold; a value in the
	// expression that is not among them stays, so reading a sample never drops a case.
	//
	// **Choosing a tab is a choice**: "Per zoom" on a number tries it as a flat curve, which draws the
	// same, and closing records that - the form the next edit starts from.

	type NumberHelper = Extract<Helper, { kind: 'number' }>;

	let {
		helper,
		value,
		words,
		label,
		onTry,
		onSet,
		onCancel
	}: {
		helper: NumberHelper;
		value: unknown;
		/** What the layer's features hold: the fields and values "By value" offers. */
		words: Words;
		label: string;
		onTry: (value: unknown) => void;
		onSet: (value: unknown) => void;
		onCancel: () => void;
	} = $props();

	/** The deepest zoom a stop may name: MapLibre draws to 24. */
	const MAX_ZOOM = 24;

	let open = $state(false);
	let button = $state<HTMLButtonElement>();
	/** What was chosen while open, `undefined` until something is. Opening alone changes nothing. */
	let chosen = $state<unknown>(undefined);
	let mode = $state<'one' | 'zoom' | 'value'>('one');
	let one = $state(0);
	let curve = $state<Curve>({ base: 1, stops: [] });
	let track = $state({ min: 0, max: 1, step: 0.01 });
	let cases = $state<ByValue>({ field: '', cases: [], fallback: 0 });

	/** The values a field is given for: the tiles' commonest, and any the expression names besides. */
	const labels = $derived.by(() => {
		const named = cases.cases.map(([label]) => label);
		return [...named, ...valuesOf(words, cases.field).filter((each) => !named.includes(each))];
	});
	const outputOf = (label: string | number) => cases.cases.find(([each]) => each === label)?.[1];

	const tabs = $derived([
		{ id: 'one', label: 'One number' },
		...(helper.byZoom ? [{ id: 'zoom', label: 'Per zoom' }] : []),
		...(helper.byValue ? [{ id: 'value', label: 'By value' }] : [])
	]);

	/** A round end for a slider: 10, 20, 50, 100… above a value. */
	function roomFor(largest: number): number {
		const want = Math.max(1, largest * 2);
		const power = 10 ** Math.floor(Math.log10(want));
		return [1, 2, 5, 10].map((each) => each * power).find((each) => each >= want) ?? want;
	}

	function toggle() {
		if (open) return close();
		const read = readCurve(value);
		const matched = helper.byValue ? readMatch(value) : null;
		const start = typeof value === 'number' ? value : (helper.fallback ?? helper.minimum ?? 0);
		mode = read && helper.byZoom ? 'zoom' : matched ? 'value' : 'one';
		one = read ? (read.stops[0]?.[1] ?? start) : matched ? matched.fallback : start;
		curve = read ?? curveFrom(one);
		cases = matched ?? { field: words.keys[0]?.key ?? '', cases: [], fallback: one };
		const min = helper.minimum ?? 0;
		const outputs = [...curve.stops.map(([, each]) => each), ...cases.cases.map(([, each]) => each)];
		const max = helper.maximum ?? roomFor(Math.max(one, ...outputs, 5));
		track = { min, max, step: max - min <= 1 ? 0.01 : max - min <= 20 ? 0.1 : 1 };
		chosen = undefined;
		open = true;
	}

	function pick() {
		if (mode === 'one') {
			if (!Number.isFinite(one)) return;
			chosen = one;
		} else if (mode === 'value') {
			if (!cases.field || !Number.isFinite(cases.fallback)) return;
			chosen = writeMatch(cases);
		} else {
			if (!curve.stops.every(([zoom, each]) => Number.isFinite(zoom) && Number.isFinite(each))) return;
			if (!(curve.base > 0)) return;
			chosen = writeCurve(curve);
		}
		onTry(chosen);
	}

	function choose(tab: string) {
		const from = mode;
		mode = tab === 'zoom' ? 'zoom' : tab === 'value' ? 'value' : 'one';
		// Back to one number: the one that was there - the curve's first, the fallback of the cases.
		if (mode === 'one' && chosen !== undefined) {
			if (from === 'zoom' && curve.stops.length > 0) one = curve.stops[0]![1];
			if (from === 'value') one = cases.fallback;
		}
		pick();
	}

	/** Gives the features with this value their own number, or - empty - the fallback again. */
	function setCase(label: string | number, output: number) {
		const rest = cases.cases.filter(([each]) => each !== label);
		cases = { ...cases, cases: Number.isFinite(output) ? [...rest, [label, output]] : rest };
		pick();
	}

	function setStop(at: number, part: 0 | 1, number: number) {
		curve = {
			...curve,
			stops: curve.stops.map((stop, index) =>
				index === at ? (part === 0 ? [number, stop[1]] : [stop[0], number]) : stop
			)
		};
		pick();
	}

	function addStop() {
		const last = curve.stops.at(-1) ?? [8, one];
		curve = { ...curve, stops: [...curve.stops, [Math.min(MAX_ZOOM, last[0] + 2), last[1]]] };
		pick();
	}

	function removeStop(at: number) {
		curve = { ...curve, stops: curve.stops.filter((_, index) => index !== at) };
		pick();
	}

	function close() {
		if (chosen !== undefined) onSet(chosen);
		open = false;
		chosen = undefined;
	}

	function cancel() {
		if (chosen !== undefined) onCancel();
		open = false;
		chosen = undefined;
		button?.focus();
	}

	const units = $derived(helper.units ? ` ${helper.units}` : '');
</script>

<button
	bind:this={button}
	type="button"
	class="icon"
	aria-label={label}
	aria-expanded={open}
	title={tabs.length > 1 ? `${label}: ${tabs.map((tab) => tab.label.toLowerCase()).join(', or ')}` : label}
	onclick={toggle}
>
	<Icon name="steps" size="1em" />
</button>

{#if open && button}
	<HelperPopover anchor={button} {label} width={tabs.length > 2 ? 272 : 232} onClose={close} onCancel={cancel}>
		{#if tabs.length > 1}
			<Tabs items={tabs} selected={mode} onSelect={choose} label="How {label} is given" />
		{/if}
		{#if mode === 'one'}
			<label class="row">
				<input
					type="range"
					aria-label="Value"
					min={track.min}
					max={track.max}
					step={track.step}
					value={Math.min(one, track.max)}
					oninput={(event) => {
						one = Number(event.currentTarget.value);
						pick();
					}}
				/>
				<input
					type="number"
					class="exact"
					aria-label="Exact value"
					min={helper.minimum}
					max={helper.maximum}
					step={track.step}
					value={one}
					oninput={(event) => {
						one = event.currentTarget.valueAsNumber;
						pick();
					}}
				/>
			</label>
			{#if units}<span class="units">{units.trim()}</span>{/if}
		{:else if mode === 'value'}
			<label class="row by">
				<span>Feature property</span>
				<select
					aria-label="Feature property"
					value={cases.field}
					onchange={(event) => {
						// The cases were values of the other field, and mean nothing for this one.
						cases = { ...cases, field: event.currentTarget.value, cases: [] };
						pick();
					}}
				>
					{#each words.keys as { key } (key)}
						<option value={key}>{key}</option>
					{/each}
					{#if cases.field && !words.keys.some(({ key }) => key === cases.field)}
						<option value={cases.field}>{cases.field}</option>
					{/if}
				</select>
			</label>
			<div class="cases" role="group" aria-label="{label} by {cases.field}">
				{#each labels as each (each)}
					<span class="label">{typeof each === 'string' ? each : String(each)}</span>
					<input
						type="number"
						aria-label="Value for {each}"
						min={helper.minimum}
						max={helper.maximum}
						step={track.step}
						placeholder={String(cases.fallback)}
						value={outputOf(each) ?? ''}
						oninput={(event) => setCase(each, event.currentTarget.valueAsNumber)}
					/>
				{/each}
				<span class="label other">every other</span>
				<input
					type="number"
					aria-label="Value for every other feature"
					min={helper.minimum}
					max={helper.maximum}
					step={track.step}
					value={cases.fallback}
					oninput={(event) => {
						cases = { ...cases, fallback: event.currentTarget.valueAsNumber };
						pick();
					}}
				/>
			</div>
			{#if labels.length === 0}
				{#if words.read === 'none' && words.onScan}
					<button type="button" class="quiet" disabled={words.scanning} onclick={words.onScan}>
						{words.scanning ? 'reading values…' : `read the values of ${cases.field || 'the properties'}`}
					</button>
				{:else}
					<span class="units">No values of {cases.field || 'any property'} in what was read.</span>
				{/if}
			{/if}
		{:else}
			<div class="stops" role="group" aria-label="Stops of {label}">
				<span class="head">Zoom</span>
				<span class="head">Value{units}</span>
				<span></span>
				{#each curve.stops as [zoom, each], at (at)}
					<input
						type="number"
						aria-label="Zoom of stop {at + 1}"
						min="0"
						max={MAX_ZOOM}
						step="0.5"
						value={zoom}
						oninput={(event) => setStop(at, 0, event.currentTarget.valueAsNumber)}
					/>
					<input
						type="number"
						aria-label="Value at stop {at + 1}"
						min={helper.minimum}
						max={helper.maximum}
						step={track.step}
						value={each}
						oninput={(event) => setStop(at, 1, event.currentTarget.valueAsNumber)}
					/>
					<button
						type="button"
						class="icon"
						aria-label="Remove stop {at + 1}"
						disabled={curve.stops.length <= 1}
						onclick={() => removeStop(at)}
					>
						<Icon name="remove" size="1em" />
					</button>
				{/each}
			</div>
			<div class="foot">
				<button type="button" class="button" onclick={addStop}>+ stop</button>
				<label
					title="How the value goes between stops: 1 is a straight line, above 1 it changes faster at the deeper zoom - as a width seen on the ground does."
				>
					<span>Base</span>
					<input
						type="number"
						aria-label="Base of the curve"
						min="0.1"
						step="0.1"
						value={curve.base}
						oninput={(event) => {
							curve = { ...curve, base: event.currentTarget.valueAsNumber };
							pick();
						}}
					/>
				</label>
			</div>
		{/if}
	</HelperPopover>
{/if}

<style>
	.row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 4.5rem;
		align-items: center;
		gap: var(--space-1);
	}

	.units,
	.head,
	.other {
		color: var(--ink-2);
	}

	.by {
		grid-template-columns: auto minmax(0, 1fr);
	}

	/* A value and its number, as many as the field has: scrolls rather than growing past the window. */
	.cases {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 4.5rem;
		align-items: center;
		gap: var(--space-1);
		max-height: 14rem;
		overflow-y: auto;

		.label {
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}
	}

	.stops {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
		align-items: center;
		gap: var(--space-1);
		max-height: 12rem;
		overflow-y: auto;
	}

	.foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-1);

		label {
			display: flex;
			align-items: center;
			gap: var(--space-1);
		}

		input {
			width: 4rem;
		}
	}
</style>
