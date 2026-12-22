<script lang="ts">
	import { theme } from '../styles/theme.svelte';
	import { paint, type Placed } from './glyph-files';

	// Glyphs, drawn from the file a map draws them from (#62) - in the colour of the text around them.
	let {
		placed,
		width,
		height,
		size
	}: {
		placed: Placed[];
		/** In CSS pixels, like `size`, the font's. */
		width: number;
		height: number;
		size: number;
	} = $props();

	let canvas = $state<HTMLCanvasElement>();

	$effect(() => {
		const context = canvas?.getContext('2d');
		if (!canvas || !context || width <= 0) return;
		// Read so that switching the appearance draws them anew.
		void theme.dark;
		const ratio = window.devicePixelRatio;
		canvas.width = Math.round(width * ratio);
		canvas.height = Math.round(height * ratio);
		const style = getComputedStyle(canvas);
		paint(context, placed, { size, ratio, color: style.color, lack: style.getPropertyValue('--error') });
	});
</script>

<canvas bind:this={canvas} style:width="{width}px" style:height="{height}px" aria-hidden="true"></canvas>

<style>
	canvas {
		display: block;
	}
</style>
