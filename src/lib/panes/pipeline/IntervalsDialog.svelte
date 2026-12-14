<script lang="ts">
	import Icon from '../../common/Icon.svelte';
	import { untrack } from 'svelte';
	import Modal from '../../common/Modal.svelte';
	import Note from '../../common/Note.svelte';
	import {
		describeIntervals,
		formatIntervals,
		parseEvery,
		parseIntervals,
		problemOf,
		type Interval
	} from './intervals';

	// The helper behind `dem_contour`'s `intervals`: how far apart its lines are, by zoom level.
	//
	// **A helper, not the field**, and it commits once, on Use, for the reasons `StepsDialog` gives.
	let {
		value,
		fallback,
		maxZoom,
		unit,
		name,
		onUse,
		onClose
	}: {
		/** The parameter as written, empty when it is not set. */
		value: string;
		/** What the operation uses when it is not set. Meant for metres, so there is none for feet. */
		fallback: string;
		maxZoom: number;
		/** The node's `unit`. */
		unit: string;
		name: string;
		onUse: (text: string) => void;
		onClose: () => void;
	} = $props();

	const feet = $derived(unit === 'feet');
	const symbol = $derived(feet ? 'ft' : 'm');

	/// What is drawn when nothing is written, so that an unset parameter opens on the lines it has.
	const unset = $derived(feet ? '' : fallback);

	/// The dialog's own draft - see `StepsDialog`, which explains the `untrack`.
	let rows = $state<Interval[]>(untrack(() => parseIntervals(value.trim() || unset, maxZoom)) ?? []);

	const unreadable = $derived(parseIntervals(value, maxZoom) === null);
	const problem = $derived(rows.map(problemOf).find((each) => each !== null) ?? null);

	/// **The default is not written down**: an unset parameter that was only looked at stays unset, and
	/// follows whatever upstream makes the default next.
	const encoded = $derived.by(() => {
		const text = formatIntervals(rows);
		return value.trim() === '' && text === unset ? '' : text;
	});

	function change(index: number, part: Partial<Interval>): void {
		rows = rows.map((row, at) => (at === index ? { ...row, ...part } : row));
	}

	/// A new row goes on with the lines of the last, so adding one alone changes nothing.
	function add(): void {
		const last = rows.at(-1);
		rows = [...rows, last ? { ...last, zoom: Math.min(last.zoom + 1, maxZoom) } : { zoom: 10, every: [100, 500] }];
	}

	/// Puts back what the row holds when what was typed is not it.
	function commit(
		input: HTMLInputElement,
		index: number,
		read: (text: string) => Partial<Interval> | null,
		held: string
	) {
		const part = read(input.value);
		if (part) change(index, part);
		else input.value = held;
	}

	const zoomOf = (text: string) => (/^\d+$/.test(text.trim()) ? { zoom: Math.min(Number(text), maxZoom) } : null);

	/// The distance alone, with the major lines it has.
	function minorOf(text: string, row: Interval) {
		const every = parseEvery(text);
		return every?.length === 1 ? { every: [every[0], ...row.every.slice(1)] } : null;
	}

	/// The major lines, of which there can be none, and of more than one kind: `500/1000`.
	function majorOf(text: string, row: Interval) {
		const majors = text.trim() === '' ? [] : parseEvery(text);
		return majors && { every: [row.every[0], ...majors] };
	}
</script>

<Modal title="Contour lines by zoom: {name}" width="30rem" height="34rem" {onClose}>
	<div class="slot" style:--lines={2}>
		{#if unreadable}
			<Note tone="problem"><code>{value}</code> cannot be read. Building one here replaces it.</Note>
		{:else if problem}
			<Note tone="problem">{problem}</Note>
		{:else}
			<Note>
				Each row holds from its zoom level until the next one. Below the first there are no lines. Major lines have a
				<code>level</code> of 1 in the tiles, to be drawn thicker.
			</Note>
		{/if}
	</div>

	<div class="rows">
		{#each rows as row, index (index)}
			<div class="row">
				<span class="says">from zoom</span>
				<input
					type="number"
					class="zoom"
					value={row.zoom}
					min="0"
					max={maxZoom}
					step="1"
					aria-label="First zoom of row {index + 1}"
					onblur={(event) => commit(event.currentTarget, index, zoomOf, String(row.zoom))}
				/>
				<span class="says">every</span>
				<input
					type="number"
					class="height"
					value={row.every[0]}
					min="1"
					step="1"
					aria-label="Distance between lines from zoom {row.zoom}, in {feet ? 'feet' : 'metres'}"
					onblur={(event) => commit(event.currentTarget, index, (text) => minorOf(text, row), String(row.every[0]))}
				/>
				<span class="says">{symbol}, major</span>
				<input
					type="text"
					class="height"
					value={row.every.slice(1).join('/')}
					placeholder="none"
					inputmode="numeric"
					aria-label="Distance between major lines from zoom {row.zoom}, in {feet ? 'feet' : 'metres'}"
					onblur={(event) =>
						commit(event.currentTarget, index, (text) => majorOf(text, row), row.every.slice(1).join('/'))}
				/>
				<span class="says">{symbol}</span>
				<button
					type="button"
					class="icon danger drop"
					title="Remove"
					aria-label="Remove the lines from zoom {row.zoom}"
					onclick={() => (rows = rows.filter((_, at) => at !== index))}
				>
					<Icon name="remove" size="1em" />
				</button>
			</div>
		{/each}

		<button type="button" class="add" onclick={add}>+ zoom level</button>
	</div>

	<dl class="facts reading">
		<dt>Draws</dt>
		<dd class="slot">{rows.length > 0 ? describeIntervals(rows, symbol) : unset ? 'the default' : 'nothing'}</dd>
		<dt>Writes</dt>
		<dd class="slot"><code>{encoded || (unset ? '(nothing - the default applies)' : '(nothing)')}</code></dd>
	</dl>

	{#snippet actions()}
		<button type="button" class="button" onclick={onClose}>Cancel</button>
		<button type="button" class="button primary" disabled={problem !== null} onclick={() => onUse(encoded)}>Use</button>
	{/snippet}
</Modal>

<style>
	/* What the dialog leaves, however many rows there are. */
	.rows {
		display: flex;
		flex: 1 1 0;
		flex-direction: column;
		gap: var(--space-2);
		min-width: 0;
		min-height: 0;
		/* Room for the ring round a focused field, which scrolling would cut off. */
		margin: calc(-1 * var(--space-1));
		padding: var(--space-1);
		overflow-y: auto;
	}

	.row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
	}

	.zoom {
		width: 4rem;
	}

	.height {
		width: 5rem;
		text-align: right;
	}

	.says {
		color: var(--ink-2);
		font-size: var(--text-sm);
		white-space: nowrap;
	}

	/* At the far end of the row, where every other row's × is. */
	.drop {
		margin-left: auto;
	}

	.reading {
		padding-top: var(--space-3);
		border-top: 1px solid var(--rule);

		/* Three lines each: the default alone has seven zoom levels. */
		dd {
			height: 4.5em;
			line-height: 1.5;
		}
	}
</style>
