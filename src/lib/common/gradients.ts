/**
 * The gradients Studio offers for colouring by a number: elevation and slope in a node's `ramp`, and a
 * layer by one of its values.
 */

/**
 * A gradient the generator offers, as the colours it passes through, evenly spaced (#17).
 *
 * **Anchors, not a formula.** Upstream blends linearly in RGB between stops, and so does the CSS
 * preview, so a gradient written as enough well-chosen anchors is exactly what both draw, with the
 * fewest stops in the VPL. A rainbow from its six hues alone would blend through mud; these are
 * sampled from palettes made for the purpose, at as few points as still look clean.
 */
export interface Gradient {
	id: string;
	label: string;
	colors: readonly string[];
}

export const GRADIENTS: readonly Gradient[] = [
	// Turbo, which keeps the rainbow's range of hues without its dark bands and its sudden cyan.
	{ id: 'rainbow', label: 'Rainbow', colors: ['30123b', '4686fb', '1be5b5', 'a4fc3c', 'fbb938', 'e4460a', '7a0403'] },
	{ id: 'heat', label: 'Heat', colors: ['3c0000', '9a0000', 'e83a00', 'ff9a00', 'ffe14a', 'ffffff'] },
	// Viridis: even in lightness, and readable with every common colour-vision deficiency.
	{ id: 'viridis', label: 'Viridis', colors: ['440154', '3b528b', '21918c', '5ec962', 'fde725'] },
	{ id: 'cool-warm', label: 'Cool to warm', colors: ['3b4cc0', '8db0fe', 'dddddd', 'f49a7b', 'b40426'] },
	{ id: 'blues', label: 'Light to dark blue', colors: ['f7fbff', 'c6dbef', '6baed6', '2171b5', '08306b'] },
	{ id: 'greys', label: 'Grayscale', colors: ['000000', 'ffffff'] }
];

/**
 * `count` colours along a gradient, evenly spaced from its first to its last, as digits without a `#`.
 * Blended linearly in RGB, as MapLibre, CSS and upstream all do.
 */
export function sample(colors: readonly string[], count: number): string[] {
	const channels = (color: string) => [0, 2, 4].map((at) => parseInt(color.slice(at, at + 2), 16));
	return Array.from({ length: count }, (_, index) => {
		const at = count === 1 ? 0 : (index / (count - 1)) * (colors.length - 1);
		const below = Math.min(Math.floor(at), colors.length - 1);
		const above = Math.min(below + 1, colors.length - 1);
		const to = channels(colors[above]);
		return channels(colors[below])
			.map((from, channel) => Math.round(from + (to[channel] - from) * (at - below)))
			.map((part) => part.toString(16).padStart(2, '0'))
			.join('');
	});
}
