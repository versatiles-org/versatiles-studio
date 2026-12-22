<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import type { Map as MaplibreMap } from 'maplibre-gl';
	import { BACKGROUNDS, hasLabels, isPlain, swatchOf, type BackgroundId } from './background';
	import Dropdown from './Dropdown.svelte';
	import Tooltip from './Tooltip.svelte';
	import LocationField from './LocationField.svelte';
	import { degreeStep, limitLat, limitLng, LOCATION_WIDTHS, locationParts, locationText, wrapped } from './location';
	import Icon from '../common/Icon.svelte';
	import Group from '../common/Group.svelte';
	import { GRID_TONES, type GridTone } from '../styles/tokens';

	// The controls that act on the map rather than on the pipeline.
	//
	// **Two clusters, by the question each answers.** They used to be five loose chips down the left
	// edge - each with its own shadow, two in lowercase, the coordinate box looking like a sixth button
	// - and read as stickers rather than as controls. What they do splits cleanly:
	//
	// * *Where am I looking* - search for a place, coordinate or tile, the saved views, fit to the
	//   data. One strip, top left, shaped like the search box it is.
	// * *What is drawn* - the background, the tile grid, and the zoom and compass that every map has
	//   and this one did not. One column of square buttons, top right.
	//
	// And a readout, bottom left, of the zoom and the coordinate under the pointer - the number a tile
	// tool is asked most often, which nothing on screen used to show - with a button that copies where
	// the map is, for the search field to take back. Each number is a field that moves the map (#57).
	//
	// What belongs here is anything about *looking* at the result, and nothing about what the result
	// is - that is the left pane's business.

	let {
		map,
		views,
		jump,
		background,
		showGrid,
		gridLevel,
		gridNudged = false,
		gridTone = 'dark',
		onGridTone = () => {},
		canReset,
		onBackground,
		backgroundLabels = true,
		onBackgroundLabels = () => {},
		onToggleGrid,
		onGridLevel,
		heat = null,
		onToggleHeat = () => {},
		onHeatLevel = () => {},
		heatLegend,
		onReset
	}: {
		/** For the zoom buttons, the compass and the readout. Absent until the map exists. */
		map?: MaplibreMap;
		/** The saved-views control, set into the strip beside the coordinate field. */
		views?: Snippet;
		/** The search field. Passed in: this file arranges, App composes. */
		jump?: Snippet;
		background: BackgroundId;
		showGrid: boolean;
		/** The level the grid is drawing, which is the source's own unless someone walked off it. */
		gridLevel: number;
		/** Whether that is off the level MapLibre is actually requesting. */
		gridNudged?: boolean;
		/** Whether the grid is drawn dark or light - for a light map or a dark one. */
		gridTone?: GridTone;
		onGridTone?: (tone: GridTone) => void;
		/** False when there is nothing open, so there is no extent to return to. */
		canReset: boolean;
		onBackground: (id: BackgroundId) => void;
		/** Whether the background draws its own labels - the switch at the foot of its menu. */
		backgroundLabels?: boolean;
		onBackgroundLabels?: (on: boolean) => void;
		onToggleGrid: () => void;
		/** Walks the grid a level in or out; `0` puts it back on the source's own. */
		onGridLevel: (by: number) => void;
		/**
		 * The heat map (S14.3): whether it is on, the detail level it draws, and the levels it may.
		 * `null` hides the button - a source with no index has no sizes to draw.
		 *
		 * `max` is the deepest level the squares can stand for *at this zoom*, and `deepest` the
		 * source's own; while `max` is short of `deepest`, going deeper is a matter of zooming in.
		 */
		heat?: { on: boolean; level: number; min: number; max: number; deepest?: number } | null;
		onToggleHeat?: () => void;
		/** Walks the detail level a level in or out. */
		onHeatLevel?: (by: number) => void;
		/** What the colours mean, hung under the heat map's stepper while it is on. */
		heatLegend?: Snippet;
		onReset: () => void;
	} = $props();

	/** Grouped by what a background is for - see `BACKGROUNDS`. */
	const groups = $derived([
		{ label: '', items: BACKGROUNDS.filter((b) => b.group === 'off') },
		{ label: 'Plain', items: BACKGROUNDS.filter((b) => b.group === 'plain') },
		{ label: 'For data', items: BACKGROUNDS.filter((b) => b.group === 'data') },
		{ label: 'Full map', items: BACKGROUNDS.filter((b) => b.group === 'context') },
		{ label: 'Imagery', items: BACKGROUNDS.filter((b) => b.group === 'imagery') }
	]);

	const backgroundLabel = $derived(BACKGROUNDS.find((item) => item.id === background)?.label ?? 'No background');

	/// The camera, as far as the compass and the readout need it.
	let zoom = $state<number | null>(null);
	let bearing = $state(0);
	let pitch = $state(0);
	/// Under the pointer while it is over the map, the centre otherwise - so the readout always says
	/// *somewhere*, and the place you are pointing at when you are pointing.
	let at = $state<{ lng: number; lat: number } | null>(null);
	let pointer = $state<{ lng: number; lat: number } | null>(null);

	$effect(() => {
		const m = map;
		if (!m) return;
		const camera = () => {
			zoom = m.getZoom();
			bearing = m.getBearing();
			pitch = m.getPitch();
			const centre = m.getCenter();
			at = { lng: centre.lng, lat: centre.lat };
			// What was said about the last copy was about another place.
			copied = null;
		};
		const moved = (event: { lngLat: { lng: number; lat: number } }) => (pointer = event.lngLat);
		const left = () => (pointer = null);
		camera();
		m.on('move', camera);
		m.on('mousemove', moved);
		m.on('mouseout', left);
		return () => {
			m.off('move', camera);
			m.off('mousemove', moved);
			m.off('mouseout', left);
		};
	});

	/// Whether one of the readout's numbers is being edited: it is the centre's then, not the pointer's.
	let editing = $state(false);
	const shown = $derived(editing ? at : (pointer ?? at));

	/// The readout's three fields. Each moves the map in its own number and leaves the others exactly as
	/// the map has them, not as the readout rounds them. The map has the last word on what it can show.
	const fields = $derived.by(() => {
		if (!map || zoom === null || !at || !shown) return [];
		const m = map;
		const text = locationParts(zoom, shown);
		const step = degreeStep(zoom);
		return [
			{
				label: 'Zoom',
				value: zoom,
				step: 0.1,
				set: (to: number) => m.jumpTo({ zoom: Math.min(m.getMaxZoom(), Math.max(m.getMinZoom(), to)) })
			},
			{
				label: 'Longitude',
				value: wrapped(at.lng),
				step,
				set: (to: number) => m.jumpTo({ center: [limitLng(to), m.getCenter().lat] })
			},
			{
				label: 'Latitude',
				value: at.lat,
				step,
				set: (to: number) => m.jumpTo({ center: [m.getCenter().lng, limitLat(to)] })
			}
		].map((field, index) => ({ ...field, text: text[index], width: LOCATION_WIDTHS[index] }));
	});
	/// What the button copies: the centre, because that is what a zoom goes with - and by the time the
	/// pointer is on the button it is no longer on the map.
	const here = $derived(zoom !== null && at ? locationText(zoom, at) : '');
	const turned = $derived(Math.abs(bearing) > 0.5 || pitch > 0.5);

	/// What the copy button last did. The clipboard is invisible, so the button has to say.
	let copied = $state<'yes' | 'no' | null>(null);
	/// Whether the pointer or the keyboard is on it.
	let onCopy = $state(false);
	let hereText = $state<HTMLElement>();

	async function copy() {
		try {
			await navigator.clipboard.writeText(here);
			copied = 'yes';
		} catch {
			// A webview can refuse the clipboard. Selecting the text needs no permission, and ⌘C then
			// does what the button could not - so this note stays up after the pointer leaves.
			copied = 'no';
			await tick();
			if (hereText) window.getSelection()?.selectAllChildren(hereText);
		}
	}

	function leaveCopy() {
		onCopy = false;
		if (copied === 'yes') copied = null;
	}
</script>

<div class="controls">
	<!-- Where am I looking. One strip, like a search box: the field is what it mostly is, and the two
	     buttons set into its end are the other two ways of saying where. -->
	<div class="strip">
		<span class="lead" aria-hidden="true"><Icon name="search" /></span>
		{@render jump?.()}
		{@render views?.()}
		<button
			type="button"
			class="map-button"
			disabled={!canReset}
			onclick={onReset}
			aria-label="Fit to the data"
			title="Fit the map to what is open"
		>
			<Icon name="fit" />
		</button>
	</div>

	<!-- What is drawn, then how the camera sits: two groups down the right edge, the zoom in the
	     place every other map keeps it. -->
	<div class="column">
		<div class="cluster">
			<!-- **A dropdown, not a `<select>`.** A native popup on macOS obeys none of the map's chrome.
			     `Dropdown` is the saved views' own control, so the two match by construction. -->
			<Dropdown
				label="Background map"
				title={isPlain(background)
					? `Background map: ${backgroundLabel}`
					: `Background map: ${backgroundLabel} - its tiles come from versatiles.org`}
				width="13rem"
				placement="left"
				bare
			>
				{#snippet icon()}<Icon name="layers" />{/snippet}
				{#snippet panel(close: () => void)}
					<div class="backgrounds" role="group" aria-label="Background map">
						{#each groups as group (group.label)}
							{#snippet options()}
								{#each group.items as item (item.id)}
									{@const swatch = swatchOf(item.id)}
									<button
										type="button"
										class="option"
										class:chosen={item.id === background}
										aria-pressed={item.id === background}
										onclick={() => {
											onBackground(item.id);
											close();
										}}
									>
										<!-- Land, water and a road: enough to tell the palettes apart at a glance, which
									     two called "Colorful" and "Muted" would not. -->
										<span
											class="swatch"
											class:none={!swatch}
											style:--land={swatch?.land}
											style:--water={swatch?.water}
											style:--road={swatch?.road}
											aria-hidden="true"
										></span>
										{item.label}
									</button>
								{/each}
							{/snippet}
							{#if group.label}
								<Group title={group.label}>{@render options()}</Group>
							{:else}
								{@render options()}
							{/if}
						{/each}
					</div>
					<!-- One switch for every background rather than a labelled and an unlabelled copy of
					     each: a background's names are what collide with the data's own. Left open on
					     change, because flipping it is how you compare. -->
					<label class="labels" class:off={!hasLabels(background)}>
						<input
							type="checkbox"
							checked={backgroundLabels}
							disabled={!hasLabels(background)}
							onchange={(event) => onBackgroundLabels(event.currentTarget.checked)}
						/>
						Labels
					</label>
				{/snippet}
			</Dropdown>

			<!-- The stepper opens to the *left* of the grid button, out of the column into the map: it
			     belongs to that button, and only while the grid is drawn - a stepper for a grid that is
			     not on would be a permanent control for an occasional question. -->
			<div class="grid-row">
				{#if showGrid}
					<!-- Three targets and no mode names, because the offset is not a constant: one level for
					     a 256px source, nought or one for imagery depending on the zoom, and no single right
					     answer for a stack whose sources disagree. A nudge covers every case. -->
					<div class="stepper" role="group" aria-label="Grid level and colour">
						<!-- Named, because its − and + sit right above the map's own and step something else:
						     the grid's level, not the camera's. -->
						<span class="tag" aria-hidden="true">grid</span>
						<button type="button" onclick={() => onGridLevel(-1)} disabled={gridLevel === 0} title="One level out">
							&minus;
						</button>
						<!-- The number is the readout *and* the way back: what changed is the level, so the level
						     carries the mark and undoes it. -->
						<button
							type="button"
							class="level"
							class:nudged={gridNudged}
							onclick={() => onGridLevel(0)}
							title={gridNudged ? 'Back to the level being requested' : 'The level MapLibre is requesting'}
						>
							z{gridLevel}
						</button>
						<button type="button" onclick={() => onGridLevel(1)} title="One level in">+</button>
						<!-- The colour the grid is drawn in, as a swatch: no theme can know whether the tiles
						     under it are light or dark, so this is the user's. -->
						<button
							type="button"
							class="tone"
							aria-label="Light grid"
							aria-pressed={gridTone === 'light'}
							title={gridTone === 'light'
								? 'Draw the grid dark, for light maps'
								: 'Draw the grid light, for dark maps and imagery'}
							onclick={() => onGridTone(gridTone === 'light' ? 'dark' : 'light')}
						>
							<span
								class="tone-swatch"
								style:background={GRID_TONES[gridTone].line}
								style:border-color={GRID_TONES[gridTone].halo}
							></span>
						</button>
					</div>
				{/if}
				<button
					type="button"
					class="map-button"
					class:on={showGrid}
					aria-pressed={showGrid}
					onclick={onToggleGrid}
					aria-label="Tile grid"
					title="Show the z/x/y tile grid (A5)"
				>
					<Icon name="grid" />
				</button>
			</div>

			<!-- The heat map, laid out like the grid: the button keeps its place in the column, and the
			     level it draws hangs off its left while it is on. The level is the *detail* level - the
			     tiles each square stands for - not the level the map is showing (S14.3). -->
			{#if heat}
				<div class="grid-row">
					{#if heat.on}
						<div class="stepper" role="group" aria-label="Heat map detail level">
							<span class="tag" aria-hidden="true">heat</span>
							<button
								type="button"
								onclick={() => onHeatLevel(-1)}
								disabled={heat.level <= heat.min}
								title="Squares for a level further out"
							>
								&minus;
							</button>
							<span class="level" title="The level each square is a tile of">z{heat.level}</span>
							<button
								type="button"
								onclick={() => onHeatLevel(1)}
								disabled={heat.level >= heat.max}
								title={heat.level >= heat.max && heat.max < (heat.deepest ?? heat.max)
									? 'Zoom in for squares of a deeper level'
									: 'Squares for a level further in'}
							>
								+
							</button>
						</div>
					{/if}
					<button
						type="button"
						class="map-button"
						class:on={heat.on}
						aria-pressed={heat.on}
						onclick={onToggleHeat}
						aria-label="Heat map"
						title="Colour each tile of a deeper level by its size (B1)"
					>
						<Icon name="heat" />
					</button>
					{#if heat.on && heatLegend}
						<div class="legend">{@render heatLegend()}</div>
					{/if}
				</div>
			{/if}
		</div>

		<div class="cluster">
			<button
				type="button"
				class="map-button"
				disabled={!map}
				onclick={() => map?.zoomIn()}
				aria-label="Zoom in"
				title="Zoom in"
			>
				<Icon name="plus" />
			</button>
			<button
				type="button"
				class="map-button"
				disabled={!map}
				onclick={() => map?.zoomOut()}
				aria-label="Zoom out"
				title="Zoom out"
			>
				<Icon name="minus" />
			</button>
			<!-- Turns with the map, so it is a reading as well as a button: north is where it points. -->
			<button
				type="button"
				class="map-button compass"
				class:turned
				disabled={!map}
				onclick={() => map?.resetNorthPitch()}
				aria-label="Reset bearing and pitch"
				title={turned ? 'Point north and look straight down' : 'North is up'}
			>
				<span style:transform="rotate({-bearing}deg)"><Icon name="compass" /></span>
			</button>
		</div>
	</div>

	{#if fields.length > 0}
		<!-- The button can sit at the end because the numbers never change width. -->
		<div class="location" aria-live="off">
			<div class="above">
				<Tooltip id="copy-location-note" shown={onCopy || copied === 'no'}>
					{#if copied === 'yes'}
						Copied - paste it into the search field
					{:else}
						<div>{copied === 'no' ? 'Selected - press ⌘C' : 'Copy the map centre and zoom'}</div>
						<div class="here" bind:this={hereText}>{here}</div>
					{/if}
				</Tooltip>
			</div>
			<div class="readout" role="group" aria-label="Map location">
				{#each fields as field, index (field.label)}
					{#if index > 0}<span>/</span>{/if}
					<LocationField
						label={field.label}
						text={field.text}
						value={field.value}
						width={field.width}
						step={field.step}
						strong={index === 0}
						onSet={field.set}
						onOpen={(open) => (editing = open)}
					/>
				{/each}
			</div>
			<button
				type="button"
				class="copy"
				class:done={copied === 'yes'}
				aria-label="Copy the map location"
				aria-describedby="copy-location-note"
				onclick={() => void copy()}
				onpointerenter={() => (onCopy = true)}
				onpointerleave={leaveCopy}
				onfocus={() => (onCopy = true)}
				onblur={leaveCopy}
			>
				<Icon name={copied === 'yes' ? 'check' : 'copy'} size={14} />
			</button>
		</div>
	{/if}
</div>

<style>
	/* Over the whole map, letting the pointer through everywhere but the controls themselves - so the
	   clusters can sit in their corners without a box between them that swallows drags. */
	.controls {
		position: absolute;
		inset: 0;
		pointer-events: none;

		> * {
			pointer-events: auto;
		}
	}

	/* The surface every control here shares: one border and one shadow per cluster, not per button. */
	.strip,
	.cluster {
		background: var(--float-bg);
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		box-shadow: var(--shadow);
	}

	.strip {
		position: absolute;
		top: var(--space-4);
		left: var(--space-4);
		display: flex;
		align-items: center;
		height: 2rem;

		.lead {
			display: flex;
			padding: 0 var(--space-1) 0 var(--space-3);
			color: var(--ink-2);
		}

		/* Square in the column, full height in the strip, with a rule against the field. */
		.map-button {
			height: 100%;
			border-left: 1px solid var(--rule);
		}

		/* A rule between the field and the buttons set into its end. */
		> :global(.dropdown) {
			border-left: 1px solid var(--rule);
			height: 100%;
		}

		> :global(.dropdown .toggle) {
			height: 100%;
		}
	}

	.column {
		position: absolute;
		top: var(--space-4);
		right: var(--space-4);
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: var(--space-2);
	}

	/* Square buttons stacked into one control, a rule between each. */
	.cluster {
		display: flex;
		flex-direction: column;

		> :global(*:not(:first-child)) {
			border-top: 1px solid var(--rule);
		}
	}

	/* A square button on the map. Not the kit's `.icon`, which is a glyph in a pane's row at label
	   size: this is a control on a floating surface, full ink, with a face of its own on hover. The two
	   shared a class name for a release, and this one overrode the other property by property. */
	.map-button {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 2rem;
		height: 2rem;
		color: var(--ink);

		&:hover:not(:disabled) {
			background: var(--chrome);
		}

		&:disabled {
			opacity: var(--disabled-opacity);
		}

		&.on {
			background: var(--accent);
			color: var(--accent-ink);

			/* **Hover has to be said again here.** The plain hover above is the more specific rule - a
			   class and two pseudo-classes against two classes - so on its own it replaced the accent
			   with `--chrome` and kept the accent's ink: a black square in the dark theme, a white icon
			   on near-white in the light one. Pressed stays pressed under the pointer, a shade deeper. */
			&:hover:not(:disabled) {
				background: color-mix(in srgb, var(--accent) 85%, var(--ink));
			}
		}
	}

	.compass {
		color: var(--ink-2);

		span {
			display: flex;
			transition: transform 0.15s;
		}

		&.turned {
			color: var(--accent);
		}
	}

	/* The grid button keeps its place in the column; the stepper hangs off its left into the map. */
	.grid-row {
		position: relative;

		.stepper {
			position: absolute;
			top: 0;
			right: calc(100% + var(--space-2));
		}

		/* Under the heat map's stepper, out into the map like it. */
		.legend {
			position: absolute;
			top: calc(2rem + var(--space-2));
			right: calc(100% + var(--space-2));
		}
	}

	/* The grid's colour, as the colour: a square of the lines' tone edged in its halo's. */
	.tone-swatch {
		display: block;
		width: 0.8rem;
		height: 0.8rem;
		border: 2px solid;
		border-radius: var(--radius);
	}

	/* One control, not three: the buttons share one border and shadow, so the group reads as a single
	   thing to set one number with. */
	.stepper {
		display: flex;
		align-items: stretch;
		height: 2rem;
		background: var(--float-bg);
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		box-shadow: var(--shadow);
		overflow: hidden;

		button {
			font-size: var(--text-sm);
			padding: 0 var(--space-3);
			border: 0;
			border-radius: 0;
			background: transparent;
			box-shadow: none;
			line-height: 1;

			&:hover:not(:disabled) {
				background: var(--chrome);
			}

			&:disabled {
				opacity: var(--disabled-opacity);
			}
		}

		.tag {
			display: flex;
			align-items: center;
			padding: 0 var(--space-1) 0 var(--space-3);
			color: var(--ink-2);
			font-size: var(--text-xs);
			text-transform: uppercase;
			letter-spacing: 0.06em;
		}

		.level {
			display: flex;
			align-items: center;
			justify-content: center;
			font-family: var(--font-mono);
			/* Wide enough for two digits, so walking from z9 to z10 does not move the buttons. */
			min-width: 3.4em;
			text-align: center;
			border-left: 1px solid var(--rule);
			border-right: 1px solid var(--rule);

			/* Off the source's own level. Marked rather than merely different: a grid one level out is
			   the bug this control exists for, so it must never be the quiet state. */
			&.nudged {
				color: var(--accent);
				font-weight: 600;
				box-shadow: inset 0 -2px 0 var(--accent);
			}
		}
	}

	.location {
		position: absolute;
		left: var(--space-4);
		bottom: var(--space-4);
		display: flex;
		border-radius: var(--radius);
		background: color-mix(in srgb, var(--float-bg) 85%, transparent);
		font-size: var(--text-xs);
		color: var(--ink-2);
		pointer-events: none;

		.readout {
			display: flex;
			padding: var(--space-1) var(--space-2);
			font-family: var(--font-mono);
			/* The focus ring stands outside its field. */
			overflow: visible;
			pointer-events: auto;
		}

		.copy {
			display: flex;
			align-items: center;
			padding: 0 var(--space-3);
			border-left: 1px solid var(--rule);
			border-radius: 0 var(--radius) var(--radius) 0;
			color: var(--ink);
			pointer-events: auto;

			&:hover {
				background: var(--chrome);
			}

			&.done {
				color: var(--accent);
			}
		}

		.above {
			position: absolute;
			bottom: calc(100% + var(--space-2));
			left: 0;
			width: max-content;
		}

		.here {
			font-family: var(--font-mono);
			color: var(--ink);
		}
	}

	/* The groups of the kit, one per kind of background, stacked at the kit's rhythm. */
	.backgrounds {
		display: flex;
		flex-direction: column;
		gap: var(--gap-group);
	}

	.option {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		width: 100%;
		text-align: left;
		font-size: var(--text-sm);
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius);

		&:hover {
			background: var(--chrome);
		}

		/* The one in use, marked the way the views list marks the view you are on. */
		&.chosen {
			background: color-mix(in srgb, var(--accent) 12%, transparent);
			box-shadow: inset 2px 0 0 var(--accent);
		}
	}

	/* Pinned to the foot of the panel, which scrolls in a short window: a setting that applies to
	   every choice above it must not be the thing that scrolls out of sight. */
	.labels {
		position: sticky;
		bottom: calc(-1 * var(--space-3));
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: var(--space-2) calc(-1 * var(--space-3)) calc(-1 * var(--space-3));
		padding: var(--space-2) var(--space-5) var(--space-3);
		border-top: 1px solid var(--rule);
		/* Opaque: `--float-bg` is this at 94%, which let the options scrolling under it show through. */
		background: var(--surface);
		font-size: var(--text-sm);

		&.off {
			color: var(--ink-2);
		}
	}

	/* Land, with a band of water across the bottom and a road across the land. */
	.swatch {
		flex: none;
		width: 1.6rem;
		height: 1.1rem;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background:
			linear-gradient(to bottom, transparent 62%, var(--water) 62%),
			linear-gradient(160deg, transparent 38%, var(--road) 38%, var(--road) 52%, transparent 52%), var(--land);

		/* Nothing drawn under the data: the empty square, struck through. */
		&.none {
			background: linear-gradient(to top right, transparent 47%, var(--rule) 47%, var(--rule) 53%, transparent 53%);
		}
	}
</style>
