<script lang="ts">
	import Group from '../../common/Group.svelte';
	import Note from '../../common/Note.svelte';
	import { bytes, count, kilobytes, megabytes } from '../../common/format';
	import LayerShares from './LayerShares.svelte';
	import SpecChecks from './SpecChecks.svelte';
	import SizeHistogram from './SizeHistogram.svelte';
	import type { Measurement } from '../../state/analysis.svelte';
	import type { Scan } from '../../state/contents.svelte';

	// What the selected source weighs (S14.2, B1, [Q72]).
	//
	// **The right pane says what things turn out to be**, and the Inspector says what the tiles are;
	// this says what they cost. A pane of its own rather than a part of the Inspector, which keeps
	// "nothing else" - and because this one is opt-in: nothing is measured until somebody asks, since
	// a walk over a planet is not something to start because a pane was unfolded.
	//
	// **The per-level table scrolls sideways rather than wrapping.** The pane is about 300 px wide, and
	// five columns of numbers is where a table outgrows it. A number is never broken over two lines
	// (`.figures` keeps it whole), so what gives is the table's width, inside a scroller of its own,
	// which leaves the rest of the pane where it was.
	//
	// **Progress is the button's, not a line over the figures** (the invariant in docs/ui.md). A
	// note above them while a measurement ran pushed every figure down when it started and pulled it
	// back when it ended - twice for one click, and with the pointer likely on the table. Now the
	// button says it is measuring, a screen reader hears it from a status that takes no room, and the
	// figures change once: when the new ones arrive. Reading the layers works the same way.
	//
	// **The buttons open their group, not its heading.** A group's heading has room for a `.quiet`
	// word acting on it, such as "reset"; Measure and Read layers sat there in the heading's weight,
	// and read as more of its title rather than as the thing to press. First in the body, so they
	// stay where they are whatever comes below them.
	let {
		graph,
		measurement,
		stale = false,
		onMeasure,
		onShowTile,
		onInspectTile,
		vector = true,
		heatOn = false,
		onToggleHeat,
		scan,
		scanStale = false,
		onScan,
		endsInRepair = false,
		onRepair
	}: {
		/** The selected source's name, or `null` when none is selected. */
		graph: string | null;
		measurement: Measurement;
		/** Whether the figures were measured against a build the map no longer draws. */
		stale?: boolean;
		onMeasure: () => void;
		/** Frames a tile on the map. */
		onShowTile: (z: number, x: number, y: number) => void;
		/** Opens the tile dialog on a tile (S14.5). */
		onInspectTile: (z: number, x: number, y: number) => void;
		/** Whether the source's tiles are vector tiles - `true` until its build says otherwise. */
		vector?: boolean;
		/** Whether the heat map is on - the same switch as the one on the map (S14.3). */
		heatOn?: boolean;
		onToggleHeat?: () => void;
		/** What the source's layers hold, as far as they have been read (S14.7). */
		scan: Scan;
		/** Whether they were read from a build the map no longer draws. */
		scanStale?: boolean;
		/** Reads the layers - a sample, unless `full`. */
		onScan: (full: boolean) => void;
		/** Whether the chain already ends in `vector_repair` (S14.8). */
		endsInRepair?: boolean;
		/** Appends `vector_repair` to the chain; `drop` asks it to drop what it cannot mend. */
		onRepair: (drop: boolean) => void;
	} = $props();

	/** The budget a vector tile is usually held to - and the line a row is marked for crossing. */
	const BUDGET = 500_000;

	const sizes = $derived(measurement.sizes);

	/// Which level the histogram shows, or `null` for all of them (#23). Kept across a new
	/// measurement, and dropped back to all when the level it names has no tiles any more.
	let chartLevel = $state<number | null>(null);
	const charted = $derived.by(() => {
		if (!sizes) return null;
		const level = chartLevel === null ? undefined : sizes.levels.find((entry) => entry.level === chartLevel);
		return level
			? { histogram: level.histogram, p50: level.p50, p95: level.p95, label: `zoom ${level.level}` }
			: { histogram: sizes.histogram, p50: sizes.p50, p95: sizes.p95, label: 'all levels' };
	});
	const shownLevel = $derived(charted?.label === 'all levels' ? null : chartLevel);
</script>

{#snippet read()}
	<button type="button" class="button" disabled={scan.running} onclick={() => onScan(false)}>
		{scan.running ? 'Reading…' : scan.contents ? 'Read again' : 'Read layers'}
	</button>
{/snippet}

{#snippet measure()}
	<button type="button" class="button" disabled={measurement.running} onclick={onMeasure}>
		{measurement.running ? 'Measuring…' : sizes ? 'Measure again' : 'Measure'}
	</button>
{/snippet}

<div class="pane-body">
	{#if !graph}
		<Note tone="empty">No source selected.</Note>
	{:else}
		<Group title="Tile sizes">
			<div class="toolbar">{@render measure()}</div>
			<span class="visually-hidden" role="status">{measurement.running ? "Reading every tile's size…" : ''}</span>
			<!-- One place for what the button has to say: what it does, that its answer is old, or why
			     there is none. The figures below it stay put while they are measured again. -->
			<div class="slot" style:--lines={2}>
				{#if measurement.error}
					<Note tone="problem">{measurement.error}</Note>
				{/if}
				{#if sizes && stale}
					<Note tone="aside">Measured before the last change to this source.</Note>
				{:else if !sizes && !measurement.error}
					<Note>Measure reads every tile's size from the container's index - seconds, not minutes.</Note>
				{/if}
			</div>
			{#if sizes}
				<!-- Sizes as stored - compressed, where the container compresses - because that is what
				     crosses the wire, and what a tile budget is about. -->
				<dl class="facts">
					<dt>Tiles</dt>
					<dd>{count(sizes.tiles)}</dd>
					<dt>Total</dt>
					<dd>{bytes(sizes.bytes)}</dd>
					<dt>Median</dt>
					<dd>{kilobytes(sizes.p50)}</dd>
					<dt>95%</dt>
					<dd>{kilobytes(sizes.p95)}</dd>
					<dt>Largest</dt>
					<dd>{kilobytes(sizes.max)}</dd>
				</dl>

				{#if charted}
					<dl class="facts">
						<dt><label for="histogram-level">Sizes of</label></dt>
						<dd>
							<select
								id="histogram-level"
								value={shownLevel ?? ''}
								onchange={(event) => {
									const picked = event.currentTarget.value;
									chartLevel = picked === '' ? null : Number(picked);
								}}
							>
								<option value="">all levels</option>
								{#each sizes.levels as level (level.level)}
									<option value={level.level}>zoom {level.level}</option>
								{/each}
							</select>
						</dd>
					</dl>
					<SizeHistogram
						histogram={charted.histogram}
						p50={charted.p50}
						p95={charted.p95}
						budget={BUDGET}
						label={charted.label}
					/>
				{/if}

				<!-- Focusable because it scrolls: a region that only a mouse can scroll is one a keyboard
				     cannot read the end of. -->
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div class="scroll" role="region" aria-label="Sizes per zoom level" tabindex="0">
					<table class="figures" aria-label="Sizes per zoom level">
						<thead>
							<tr>
								<th scope="col">Zoom</th><th scope="col">Tiles</th><th scope="col">Total</th><th scope="col">
									Mean
								</th><th scope="col">Max</th>
							</tr>
						</thead>
						<tbody>
							{#each sizes.levels as level (level.level)}
								<tr>
									<!-- The level is also the way to chart it: the row is where the question comes up. -->
									<th scope="row">
										<button
											type="button"
											class="link"
											aria-pressed={shownLevel === level.level}
											aria-label="Chart the sizes at zoom {level.level}"
											onclick={() => (chartLevel = shownLevel === level.level ? null : level.level)}
										>
											{level.level}
										</button>
									</th>
									<td>{count(level.tiles)}</td>
									<!-- One unit down the column, so the levels compare at a glance - see `megabytes`. -->
									<td>{megabytes(level.bytes)}</td>
									<td>{kilobytes(level.tiles === 0 ? 0 : level.bytes / level.tiles)}</td>
									<!-- Marked rather than coloured whole: the row is fine, one tile in it is not. -->
									<td class={{ over: level.max > BUDGET }} title={level.max > BUDGET ? 'over 500 kB' : undefined}>
										{kilobytes(level.max)}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
			{#if onToggleHeat}
				<!-- Here as well as on the map: this is where the question is asked, and the map is where
				     the answer is drawn. Only to switch it on - once it is, the map's own button and
				     legend are where it is looked at and switched off, and this one is faded, not gone. -->
				<button type="button" class="link alone" disabled={heatOn} onclick={onToggleHeat}>Show the heat map</button>
			{/if}
		</Group>

		{#if sizes && sizes.biggest.length > 0}
			<Group title="Biggest tiles">
				<table class="figures" aria-label="Biggest tiles">
					<thead>
						<tr>
							<th scope="col">Tile</th><th scope="col">Size</th><th scope="col">
								<span class="visually-hidden">Inspect</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{#each sizes.biggest as tile (`${tile.z}/${tile.x}/${tile.y}`)}
							<tr>
								<th scope="row">
									<button
										type="button"
										class="link"
										title="Show this tile on the map"
										onclick={() => onShowTile(tile.z, tile.x, tile.y)}
									>
										{tile.z}/{tile.x}/{tile.y}
									</button>
								</th>
								<td class={{ over: tile.bytes > BUDGET }}>{kilobytes(tile.bytes)}</td>
								<td>
									<button
										type="button"
										class="link"
										aria-label="Inspect {tile.z}/{tile.x}/{tile.y}"
										onclick={() => onInspectTile(tile.z, tile.x, tile.y)}
									>
										Inspect
									</button>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</Group>
		{/if}

		<!-- Layers and their checks are a vector tile's: a raster one has no layers to read. -->
		{#if vector}
			<Group title="Layers">
				<div class="toolbar">{@render read()}</div>
				<span class="visually-hidden" role="status">{scan.running ? 'Decoding tiles…' : ''}</span>
				<div class="slot" style:--lines={3}>
					{#if scan.error}
						<Note tone="problem">{scan.error}</Note>
					{/if}
					{#if scan.contents && scanStale}
						<Note tone="aside">Read before the last change to this source.</Note>
					{:else if !scan.contents && !scan.error}
						<Note>
							Read layers decodes a sample of the tiles the map draws, splits each layer's bytes and checks them against
							the spec.
						</Note>
					{/if}
				</div>
				{#if scan.contents}
					<LayerShares contents={scan.contents} />
					<!-- Disabled rather than gone, while reading and once every tile is read, so the checks below
					     stay where they are. -->
					<button
						type="button"
						class="link alone"
						disabled={scan.running || !scan.contents.sampled}
						onclick={() => onScan(true)}
					>
						Read every tile
					</button>
				{/if}
			</Group>

			{#if scan.contents}
				<Group title="Checks">
					<SpecChecks
						checks={scan.contents.checks}
						sampled={scan.contents.sampled}
						{endsInRepair}
						onInspect={onInspectTile}
						{onRepair}
					/>
				</Group>
			{/if}
		{/if}
	{/if}
</div>

<style>
	/* What this pane decides for itself: which figure is over the budget. */
	.over {
		color: var(--error);
	}

	/* The per-level table, wider than the pane once it has five columns. `min-width: 0` because the
	   group lays its children out as flex items, which otherwise grow to fit the table and push the
	   pane wide instead of scrolling. */
	.scroll {
		min-width: 0;
		overflow-x: auto;
	}

	/* A link on a line of its own, not stretched across the pane by the group's column. */
	.alone {
		align-self: flex-start;
	}
</style>
