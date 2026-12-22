<script lang="ts">
	import Icon from '../common/Icon.svelte';
	import type { Map as MaplibreMap, MapGeoJSONFeature, LngLat, MapMouseEvent } from 'maplibre-gl';
	import JsonTree from '../common/JsonTree.svelte';
	import Note from '../common/Note.svelte';
	import { summariseTile, type TileSummary } from '../ipc/commands';
	import { bytes, kilobytes } from '../common/format';
	import { sourceLayers } from './source-layers';
	import { requestedZoom, tileForLngLat } from './tile-grid';

	// A8 - every attribute of the feature under the cursor. Deliberately shows all of them: the point
	// is answering "what is actually in this tile", which a curated subset would defeat.
	//
	// **And the tile under it** (S14.6): which one, what it weighs and its heaviest layers - read
	// from the tiles the map draws, at the level the map asked for, so an overzoomed map names the
	// deepest tile it is stretching rather than one that does not exist. A click on nothing still
	// answers that, since an empty-looking tile is a question too; a second click on nothing closes
	// it. The dialog is one click further.
	let {
		map,
		graph,
		mount,
		drawing,
		onInspect
	}: {
		map: MaplibreMap | undefined;
		/** The source the map draws, whose tile a click asks about; `null` for none. */
		graph: number | null;
		/** The MapLibre source Studio's own tiles are on - the graph's mount ([Q32]), or null. */
		mount: string | null;
		/** Whether something else owns clicks on the map - a crop, the heat map - and this stays out of the way. */
		drawing: boolean;
		/** Opens the tile dialog on the tile clicked. */
		onInspect: (z: number, x: number, y: number) => void;
	} = $props();

	let anchor = $state<LngLat | null>(null);
	let features = $state<MapGeoJSONFeature[]>([]);
	let screen = $state<{ x: number; y: number } | null>(null);
	// A4 - what tile did that click land in, and what is inside it?
	let tile = $state<TileSummary | null>(null);
	/** The tile clicked, before its summary lands - and when there is none. */
	let address = $state<{ z: number; x: number; y: number } | null>(null);
	/** The newest click; a summary for any other is dropped. */
	let asked = 0;

	/// Measured, so the popup can flip below the point when there is no room above it.
	let height = $state(0);
	const below = $derived(screen !== null && screen.y - height - 10 < 0);

	$effect(() => {
		// **Nothing at all while a crop is being drawn.** That gesture owns the map: it wants the
		// crosshair this would overwrite on every move, and it wants its own `mousemove` to run. This
		// component is mounted first, so a slow or throwing listener here is one the rectangle never
		// recovers from - MapLibre fires listeners in order, in one loop.
		if (!map || drawing) return;
		const m = map;

		// Which layers a click may hit, and how often that is worked out, are `sourceLayers`'s
		// ([Q46]) - including why it is matched by source and why it is cached.
		const only = sourceLayers(m, mount);

		/// Never lets a query take the event loop down with it: a layer can leave the style between
		/// the list being cached and the query running, and this handler runs ahead of others.
		const hitsAt = (point: MapMouseEvent['point']): MapGeoJSONFeature[] => {
			const layers = only.ids();
			// An empty list is not "no filter": `queryRenderedFeatures` would answer it by querying
			// every layer, which is the bug the filter exists to fix.
			if (layers.length === 0) return [];
			try {
				return m.queryRenderedFeatures(point, { layers });
			} catch {
				only.invalidate();
				return [];
			}
		};

		const reposition = () => {
			screen = anchor ? m.project(anchor) : null;
		};

		/// The level the map asked our source for here - MapLibre's own rule, then no deeper than the
		/// source goes, because past that the map stretches the deepest tile it has.
		const levelAt = (): number => {
			const spec = (mount ? m.getSource(mount) : undefined) as
				{ type: string; tileSize?: number; maxzoom?: number } | undefined;
			return Math.min(requestedZoom(m.getZoom(), spec), spec?.maxzoom ?? Infinity);
		};

		const onClick = (event: MapMouseEvent) => {
			const hits = hitsAt(event.point);
			if (hits.length === 0 && (anchor !== null || graph === null)) {
				close();
				return;
			}
			// Cap it: a dense tile can return dozens under one pixel, and a popup listing all of them
			// is not a popup.
			features = hits.slice(0, 8);
			anchor = event.lngLat;
			reposition();

			const ticket = ++asked;
			tile = null;
			address = null;
			if (graph === null) return;
			const z = levelAt();
			const { x, y } = tileForLngLat(event.lngLat.lng, event.lngLat.lat, z);
			address = { z, x, y };
			void summariseTile(graph, z, x, y)
				.then((result) => {
					if (ticket === asked) tile = result;
				})
				.catch(() => {
					if (ticket === asked) tile = null;
				});
		};

		// Hover feedback costs one query per move, which MapLibre already does for its own hit-testing.
		// The same filter, or the cursor would promise a popup over every road in the background.
		const onMove = (event: MapMouseEvent) => {
			m.getCanvas().style.cursor = hitsAt(event.point).length > 0 ? 'pointer' : '';
		};

		m.on('click', onClick);
		m.on('mousemove', onMove);
		m.on('move', reposition);
		// Adding or removing a layer fires this, so the cached list cannot outlive the style it came
		// from.
		m.on('styledata', only.invalidate);

		return () => {
			m.off('click', onClick);
			m.off('mousemove', onMove);
			m.off('move', reposition);
			m.off('styledata', only.invalidate);
			// Left as it was found: the crosshair belongs to whoever set it.
			m.getCanvas().style.cursor = '';
		};
	});

	function close() {
		asked++;
		anchor = null;
		screen = null;
		tile = null;
		address = null;
		features = [];
	}
</script>

{#if screen && (features.length || address)}
	<!-- `clamp` keeps it inside the map horizontally: half its own maximum width from either edge, so
	     a feature clicked at the left rail does not push the popup under the pane. The map region
	     clips as a backstop, and `below` flips it under the point when there is no room above. -->
	<div
		class={['popup popover', { below }]}
		bind:clientHeight={height}
		style="left: clamp(10rem, {screen.x}px, calc(100% - 10rem)); top: {screen.y}px"
	>
		<button type="button" class="icon close" onclick={close} aria-label="Close">
			<Icon name="remove" size="1em" />
		</button>
		<div class="content">
			{#if address}
				{const at = $derived(address)}
				<article class="tile">
					<h3>
						tile {at.z}/{at.x}/{at.y}
						{#if tile}<span class="id" title="{kilobytes(tile.rawBytes)} decompressed">
								{kilobytes(tile.storedBytes)} stored
							</span>{/if}
					</h3>
					{#if tile}
						<ul class="layers">
							{#each tile.layers as layer (layer.name)}
								<li>
									<span class="lname truncate">{layer.name}</span>
									<span class="bytes">{bytes(layer.bytes)}</span>
									<span class="feats">{layer.features}&thinsp;f</span>
								</li>
							{/each}
						</ul>
					{/if}
					<button
						type="button"
						class="link"
						onclick={() => {
							// Read before closing: `at` follows the address, which closing clears.
							const { z, x, y } = at;
							close();
							onInspect(z, x, y);
						}}
					>
						Inspect tile…
					</button>
				</article>
			{/if}

			{#each features as feature, i (i)}
				<article>
					<h3>
						{feature.sourceLayer ?? feature.source}
						{#if feature.id !== undefined}<span class="id">#{feature.id}</span>{/if}
					</h3>
					{#if Object.keys(feature.properties ?? {}).length}
						<JsonTree value={feature.properties} />
					{:else}
						<Note>no properties</Note>
					{/if}
				</article>
			{/each}
		</div>
	</div>
{/if}

<style>
	.lname {
		font-family: var(--font-mono);
	}

	/* The face is the kit's `.popover`; this is where it sits, and its tail. */
	.popup {
		position: absolute;
		/* The × is first for the keyboard, and at the right for the eye. */
		display: flex;
		flex-direction: row-reverse;
		transform: translate(-50%, calc(-100% - 10px));
		max-width: 20rem;
		font-size: var(--text-sm);
		pointer-events: auto;
		z-index: 5;

		/* The tail, so it reads as attached to the point rather than floating near it. */
		&::after {
			content: '';
			position: absolute;
			left: 50%;
			bottom: -6px;
			margin-left: -6px;
			border: 6px solid transparent;
			border-top-color: var(--rule);
			border-bottom: 0;
		}

		/* Under the point instead of over it, tail turned to match. */
		&.below {
			transform: translate(-50%, 10px);

			&::after {
				bottom: auto;
				top: -6px;
				border-top: 0;
				border-bottom: 6px solid var(--rule);
				border-top-color: transparent;
			}
		}
	}

	/* What scrolls, inside the popup rather than the popup itself: the tail hangs over the edge, so in
	   here it would be something to scroll to - a scrollbar on every popup - and cut off besides. */
	.content {
		flex: 1;
		min-width: 0;
		max-height: 18rem;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: var(--space-4) var(--space-2) var(--space-4) var(--space-4);
		border-radius: inherit;
	}

	/* In the corner, where a popup's × is, and beside what scrolls: over it, rows slid under the × and
	   the heading ran into it. The glyph itself is the kit's. */
	.close {
		flex: none;
		align-self: flex-start;
		margin: var(--space-2) var(--space-2) 0 0;
	}

	article + article {
		border-top: 1px solid var(--rule);
		margin-top: var(--space-3);
		padding-top: var(--space-3);
	}

	h3 {
		margin: 0 0 var(--space-2);
		font-weight: 600;
	}

	.id {
		color: var(--ink-2);
		font-weight: 400;
		font-family: var(--font-mono);
	}

	.tile li {
		display: grid;
		grid-template-columns: 1fr auto auto;
		gap: var(--space-4);
		font-family: var(--font-mono);
		line-height: 1.5;
	}

	.bytes {
		color: var(--accent);
	}

	.feats {
		color: var(--ink-2);
	}
</style>
