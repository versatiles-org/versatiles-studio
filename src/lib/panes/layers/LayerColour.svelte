<script lang="ts">
	import { untrack } from 'svelte';
	import type { Map as MaplibreMap } from 'maplibre-gl';
	import { composition } from '../../map/composition.svelte';
	import { featuresInView, whyNothing, type Properties } from '../../map/features-in-view';
	import { colouring, type Colouring } from '../../state/colouring.svelte';
	import { preview } from '../../state/preview.svelte';
	import { style } from '../../state/style.svelte';
	import ColourPanel from './ColourPanel.svelte';
	import { valueKey } from './by-value';
	import { paintedColour, repaint } from './paint';

	// The colour panel, connected, and where it sits (#44).
	//
	// **Outside the shell, like the dialogs**: it belongs to a row of the Layers pane, which scrolls and
	// clips, and it lies over the map. It stays where it opened while either of them moves - the map has
	// to be moved to see what a colour does.
	let { target, map }: { target: Colouring; map: MaplibreMap | undefined } = $props();

	const source = $derived(composition.sources[target.source]);
	const row = $derived(composition.rows.find((each) => each.source === target.source && each.ownId === target.layer));

	/// **What the layer was when the panel opened.** The style here follows the preview, so read later it
	/// would say what was just chosen - and "its own opacity" would be the one this gave it.
	const opened = untrack(() => ({
		spec: source?.style?.layers.find((layer) => layer.id === target.layer),
		paint: source?.overrides[target.layer]?.paint as Record<string, unknown> | undefined
	}));

	let features = $state.raw<Properties[]>(untrack(read));
	let nothing = $state(untrack(why));
	function read(): Properties[] {
		return map && row ? featuresInView(map, row.id) : [];
	}
	function why(): string | undefined {
		return map && row ? whyNothing(map, row.id, preview.built[target.source]?.info.minZoom) : undefined;
	}

	/// The layer can go while its colour is being chosen: another theme, a source removed, a crop that
	/// changes what the probe finds. There is nothing left to colour then.
	$effect(() => {
		if (!row || !opened.spec) untrack(() => colouring.cancel());
	});

	/// **From anywhere, since the map is moved while this is open** and takes the focus with it. Not from a
	/// field, a menu or a dialog, where Escape is about that.
	function escape(event: KeyboardEvent): void {
		if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
		if (event.target instanceof Element && event.target.closest('input, select, textarea')) return;
		colouring.cancel();
	}

	/// Beside the sidebar the swatch is in, on whichever side of it there is room, level with the swatch.
	const place = untrack(() => {
		const swatch = target.trigger.getBoundingClientRect();
		const pane = target.trigger.closest('.sidebar')?.getBoundingClientRect() ?? swatch;
		const onRight = pane.left + pane.width / 2 > window.innerWidth / 2;
		return {
			top: swatch.top,
			left: onRight ? null : pane.right,
			right: onRight ? window.innerWidth - pane.left : null
		};
	});
</script>

<svelte:window onkeydown={escape} />

{#if opened.spec}
	{const spec = $derived(opened.spec)}
	<div
		class="place"
		style:--at="{place.top}px"
		style:left={place.left === null ? undefined : `calc(${place.left}px + var(--space-4))`}
		style:right={place.right === null ? undefined : `calc(${place.right}px + var(--space-4))`}
	>
		<ColourPanel
			layer={target.layer}
			colour={paintedColour(spec, opened.paint)}
			byValue={valueKey(spec.type) !== null}
			{features}
			{nothing}
			onChoose={(next) =>
				style.previewPaint({
					graph: target.graph,
					name: target.source,
					layer: target.layer,
					paint: repaint(spec, opened.paint, next)
				})}
			onRead={() => {
				nothing = why();
				features = read();
			}}
			onDone={() => void colouring.done()}
			onCancel={() => colouring.cancel()}
		/>
	</div>
{/if}

<style>
	/* As far down as the swatch, but never past the window's end: the last line is Done, and the status
	   bar is under it. Above the map's own controls and under that bar. */
	.place {
		--panel-height: min(37rem, 100vh - 4rem);
		position: fixed;
		z-index: 40;
		top: clamp(var(--space-4), var(--at) - 2rem, 100vh - var(--panel-height) - 3rem);
		width: 25rem;
		height: var(--panel-height);
	}
</style>
