<script lang="ts">
	import { Marker, type Map as MaplibreMap } from 'maplibre-gl';
	import { dataExtents, geocode, MIN_PLACE_QUERY, parseQuery, rank, type Candidate, type View } from './search';
	import Tooltip from './Tooltip.svelte';

	// The map's search field: a place, a coordinate, a tile or a bounding box, in one box.
	//
	// **It says what it understood before it goes anywhere.** The old field jumped on Enter or turned
	// red, and `13.40, 52.52` went wherever its one reading of the order said - which for half the
	// coordinates anyone pastes was the wrong half of the world. Now every reading is a line in a list,
	// labelled with how it was read, and Enter takes the first. See `search.ts` for the readings.
	//
	// **Places come from the network**, from geocode.versatiles.org, and only for text that is not a
	// coordinate, a tile or a box - so the offline cases never leave the machine, and a query that
	// could not be sent says so rather than claiming there was nothing to find.

	let {
		map,
		/** For tests: the geocoder call. */
		search = geocode
	}: {
		map: MaplibreMap | undefined;
		search?: typeof geocode;
	} = $props();

	const PAUSE_MS = 250;

	let text = $state('');
	let field = $state<HTMLInputElement>();
	let open = $state(false);
	let highlighted = $state(0);

	/// What the text can be read as here, without asking anyone - each coordinate labelled with where
	/// it lands, the likelier first. The map is read when the text changes, not as it moves: the list
	/// describes what was on screen when it was typed.
	const local = $derived(rank(parseQuery(text), viewOf(map)));

	function viewOf(map: MaplibreMap | undefined): View | null {
		if (!map) return null;
		const bounds = map.getBounds();
		return {
			center: map.getCenter(),
			bounds: [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()],
			data: dataExtents(map.getStyle()?.sources)
		};
	}
	/// What the geocoder found for it - only ever asked when `local` is empty.
	let places = $state<Candidate[]>([]);
	let status = $state<'idle' | 'searching' | 'failed'>('idle');

	const results = $derived(local.length > 0 ? local : places);

	/// **Asked after a pause, and only the latest answer kept**: a request per keystroke would be a
	/// request per character, and a slow answer to an earlier query must not replace a newer list.
	$effect(() => {
		const query = text.trim();
		places = [];
		highlighted = 0;
		// The title of what was just chosen is in the field to say where you are, not to be searched for.
		if (local.length > 0 || query.length < MIN_PLACE_QUERY || text === chosen) {
			status = 'idle';
			return;
		}
		status = 'searching';
		const controller = new AbortController();
		const near = map ? map.getCenter() : null;
		const timer = setTimeout(async () => {
			try {
				places = await search(query, near && { lng: near.lng, lat: near.lat }, { signal: controller.signal });
				status = 'idle';
			} catch (error) {
				if ((error as Error).name !== 'AbortError') status = 'failed';
			}
		}, PAUSE_MS);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	});

	/// Where the last result was, until the next search or a clear: a place you jumped to is easy to
	/// lose once the map moves on.
	let marker: Marker | null = null;
	/// The text a choice left in the field.
	let chosen = $state<string | null>(null);

	function clearMarker() {
		marker?.remove();
		marker = null;
	}

	function choose(candidate: Candidate | undefined) {
		if (!candidate || !map) return;
		const { target } = candidate;
		if (target.kind === 'bounds') {
			const [west, south, east, north] = target.bounds;
			map.fitBounds(
				[
					[west, south],
					[east, north]
				],
				{ padding: 40, maxZoom: target.maxZoom, duration: 600 }
			);
		} else {
			map.flyTo({ center: target.center, zoom: target.zoom ?? Math.max(map.getZoom(), 12), duration: 600 });
		}

		clearMarker();
		if (candidate.marker) {
			const element = document.createElement('div');
			element.className = 'search-marker';
			const center = target.kind === 'point' ? target.center : centreOf(target.bounds);
			marker = new Marker({ element }).setLngLat(center).addTo(map);
		}

		// The field keeps what was found, so it reads as where you are; selecting it all means the next
		// thing typed replaces it.
		text = candidate.title;
		chosen = candidate.title;
		open = false;
		field?.select();
	}

	const centreOf = ([west, south, east, north]: [number, number, number, number]): [number, number] => [
		(west + east) / 2,
		(south + north) / 2
	];

	function onKeyDown(event: KeyboardEvent) {
		// The map listens for the same keys - arrows pan, +/- zoom - and must not while typing.
		event.stopPropagation();
		switch (event.key) {
			case 'ArrowDown':
			case 'ArrowUp':
				event.preventDefault();
				open = true;
				if (results.length > 0) {
					const by = event.key === 'ArrowDown' ? 1 : -1;
					highlighted = (highlighted + by + results.length) % results.length;
				}
				break;
			case 'Enter':
				event.preventDefault();
				// Nothing highlighted means the first, so Enter always does something when there is one.
				choose(results[highlighted] ?? results[0]);
				break;
			case 'Escape':
				event.preventDefault();
				dismissed = true;
				// Twice: first the list, then the text and the marker.
				if (open && text) open = false;
				else {
					text = '';
					clearMarker();
				}
				break;
		}
	}

	$effect(() => () => clearMarker());

	const ICONS: Record<Candidate['type'], string> = { tile: '▦', coordinate: '⌖', bbox: '⬚', place: '⌂' };

	/// What to say when there is nothing to list - and nothing, while there is nothing to say.
	const message = $derived.by(() => {
		if (results.length > 0 || !text.trim() || text === chosen) return null;
		if (status === 'searching') return 'Searching…';
		if (status === 'failed') return 'Place search is unavailable - Studio may be offline.';
		// Too short to search: the hint is still up and says what to type.
		if (text.trim().length < MIN_PLACE_QUERY) return null;
		return 'Nothing found';
	});

	const listId = 'map-search-results';
	const hintId = 'map-search-hint';

	const listShown = $derived(open && (results.length > 0 || message !== null));

	/// **The hint is for the moment someone wonders what to type**: hovering over the field, or in it
	/// with too little typed to show anything. A list takes its place - it sits in the same spot, and
	/// says more. Escape puts it away until the next keystroke or focus.
	const HOVER_MS = 400;
	let hovering = $state(false);
	let focused = $state(false);
	let dismissed = $state(false);
	let hoverTimer: ReturnType<typeof setTimeout> | undefined;

	const hintShown = $derived(
		!dismissed && !listShown && (hovering || (focused && text.trim().length < MIN_PLACE_QUERY))
	);

	function onPointerEnter() {
		clearTimeout(hoverTimer);
		hoverTimer = setTimeout(() => (hovering = true), HOVER_MS);
	}

	function onPointerLeave() {
		clearTimeout(hoverTimer);
		hovering = false;
	}

	$effect(() => () => clearTimeout(hoverTimer));
</script>

<div class="search">
	<input
		bind:this={field}
		bind:value={text}
		type="text"
		placeholder="Search a place, coordinate or tile"
		spellcheck="false"
		autocomplete="off"
		role="combobox"
		aria-label="Search for a place, coordinate or tile"
		aria-autocomplete="list"
		aria-expanded={listShown}
		aria-controls={listId}
		aria-activedescendant={open && results.length > 0 ? `${listId}-${highlighted}` : undefined}
		aria-describedby={hintId}
		oninput={() => {
			open = true;
			dismissed = false;
			// Typed now, so it is searched for, even if it says what was chosen before.
			chosen = null;
		}}
		onfocus={() => {
			open = text.trim().length > 0;
			focused = true;
			dismissed = false;
		}}
		onblur={() => {
			open = false;
			focused = false;
		}}
		onpointerenter={onPointerEnter}
		onpointerleave={onPointerLeave}
		onkeydown={onKeyDown}
	/>

	<!-- Generic on purpose: an example is there to show the shape, and one taken from the view would
	     read as a result. -->
	<div class="below caption">
		<Tooltip id={hintId} shown={hintShown}>
			<dl>
				<dt>Berlin</dt>
				<dd>a place or address</dd>
				<dt>52.52, 13.40</dt>
				<dd>lat, lng · or lng, lat</dd>
				<dt>12/2200/1343</dt>
				<dd>a tile z/x/y</dd>
				<dt>12.4/13.40/52.52</dt>
				<dd>a location z/lng/lat</dd>
			</dl>
		</Tooltip>
	</div>

	{#if listShown}
		<!-- `mousedown` is stopped so the field keeps focus: a blur would close the list before the
		     click on a result landed. -->
		<ul
			id={listId}
			class="below popover"
			role="listbox"
			aria-label="Search results"
			onmousedown={(event) => event.preventDefault()}
		>
			{#each results as candidate, index (index)}
				<li
					id="{listId}-{index}"
					role="option"
					aria-selected={index === highlighted}
					class={{ highlighted: index === highlighted }}
					onclick={() => choose(candidate)}
					onkeydown={() => {}}
					onmouseenter={() => (highlighted = index)}
				>
					<span class="glyph" aria-hidden="true">{ICONS[candidate.type]}</span>
					<span class="text">
						<span class="title truncate">{candidate.title}</span>
						{#if candidate.context}<span class="context truncate">{candidate.context}</span>{/if}
					</span>
				</li>
			{/each}
			{#if message}
				<li class="message" role="presentation">{message}</li>
			{/if}
		</ul>
	{/if}
</div>

<style>
	/* The anchor for the list. Placed by the strip it sits in (`MapControls`), not by itself. */
	.search {
		position: relative;
		height: 100%;
	}

	/* Set into the strip, which carries the surface. Wide enough for a coordinate pair with six places
	   - what the old 9rem cut off - and mono, so the digits of one line up under the next. */
	input {
		width: 16rem;
		height: 100%;
		border: 0;
		background: none;
		box-shadow: none;
		/* `base.css`'s ring, drawn inside the field rather than over the strip's edge it sits against. */
		outline-offset: -2px;
		font-family: var(--font-mono);
		font-size: var(--text-sm);

		/* A sentence, not a coordinate: the mono face is for what is typed. */
		&::placeholder {
			font-family: var(--font-ui);
		}
	}

	/* The list sits under the whole strip, not only the field: the strip's left edge is the search
	   icon, and the list is a menu with a column of icons of its own. */
	.below {
		position: absolute;
		top: calc(100% + var(--space-2) + 1px);
		left: calc(-2rem - 1px);
		width: 24rem;
		z-index: 2;
	}

	/* **The hint is a caption for the field, not a second panel.** Its text starts where typed text
	   starts - the field's padding less the tooltip's own - so `52.52, 13.40` sits where yours will, in
	   the same face; it hangs close under the strip; and it is as wide as its lines, since empty
	   space beside them would read as room for results. It passes the pointer through to the map, so
	   its box must too. Overrides `.below` by coming after it. */
	.caption {
		top: calc(100% + 1px + var(--space-1));
		left: calc(var(--space-3) - var(--space-2));
		width: max-content;
		pointer-events: none;
	}

	dl {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 0 var(--space-3);
		margin: 0;
	}

	/* The shape of the example is the point, so it is set apart by the face, not by a brighter ink. */
	dt {
		font-family: var(--font-mono);
	}

	dd {
		margin: 0;
	}

	/* The face is the kit's `.popover`. */
	ul {
		margin: 0;
		padding: var(--space-1);
		list-style: none;
	}

	li {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius);
		cursor: pointer;

		/* The row under the cursor or the arrows, in the ground every list uses for that. The accent
		   tint is for the item that is *current*, and a result list has none. */
		&.highlighted {
			background: var(--chrome);
		}
	}

	.glyph {
		flex: none;
		width: 1.2em;
		text-align: center;
		color: var(--ink-2);
	}

	.text {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.title {
		font-size: var(--text-sm);
	}

	.context {
		font-size: var(--text-xs);
		color: var(--ink-2);
	}

	.message {
		cursor: default;
		font-size: var(--text-sm);
		color: var(--ink-2);
	}

	/* The marker is made in JavaScript and handed to MapLibre, so it is outside this component's
	   scope - hence `:global`, kept to the one class. */
	:global(.search-marker) {
		width: 14px;
		height: 14px;
		border: 3px solid var(--accent-ink);
		border-radius: 50%;
		background: var(--accent);
		box-shadow: var(--shadow);
	}
</style>
