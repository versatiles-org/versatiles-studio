/**
 * The heights `dem_contour` draws lines at, by zoom level - [`Control::Intervals`].
 *
 * `9:500/1000,12:100/500` is a line every 500 m from zoom 9, of which every 1000 m is a major one, and
 * every 100 m from zoom 12. The rules are upstream's, and the cases its own test refuses are the cases
 * in `intervals.test.ts`.
 */

/** What is drawn from `zoom` down, until the next entry. */
export interface Interval {
	zoom: number;
	/** The smallest is how far apart the lines are, and each of the others picks out some of them. */
	every: number[];
}

const WHOLE = /^\+?\d+$/;

/** `100/500`, or `null` when it is not whole numbers above 0. */
export function parseEvery(text: string): number[] | null {
	const parts = text.split('/').map((part) => part.trim());
	return parts.every((part) => WHOLE.test(part) && Number(part) > 0) ? parts.map(Number) : null;
}

/** What is wrong with an entry's intervals, or `null`. */
export function problemOf({ every }: Interval): string | null {
	const odd = every.find((interval) => interval % every[0] !== 0);
	if (odd !== undefined) return `${odd} is not a multiple of ${every[0]}, so some of its lines would be missing.`;
	if (every.some((interval, index) => index > 0 && interval < every[index - 1]))
		return 'The smallest has to come first.';
	return null;
}

/** The entries `text` holds, or `null` when upstream would refuse it. Nothing written is no entries. */
export function parseIntervals(text: string, maxZoom: number): Interval[] | null {
	const found: Interval[] = [];
	for (const part of text.split(',').map((each) => each.trim())) {
		if (part === '') continue;
		const colon = part.indexOf(':');
		// Only the first may leave out its zoom level, which then is 0.
		if (colon < 0 && found.length > 0) return null;
		const written = colon < 0 ? '0' : part.slice(0, colon).trim();
		const every = parseEvery(part.slice(colon + 1));
		if (!WHOLE.test(written) || Number(written) > maxZoom || every === null) return null;
		const entry = { zoom: Number(written), every };
		const last = found.at(-1);
		if (problemOf(entry) !== null || (last && last.zoom >= entry.zoom)) return null;
		found.push(entry);
	}
	return found;
}

/** In the order of their zoom levels, with one each: the later of two at the same one. */
export const inOrder = (entries: Interval[]): Interval[] =>
	[...new Map(entries.map((entry) => [entry.zoom, entry])).values()].sort((a, b) => a.zoom - b.zoom);

export const formatIntervals = (entries: Interval[]): string =>
	inOrder(entries)
		.map(({ zoom, every }) => `${zoom}:${every.join('/')}`)
		.join(',');

/** Which zoom levels get which lines: `z9-11: 500 m, major 1000 m · z12+: …`. */
export function describeIntervals(entries: Interval[], symbol: string): string {
	const ordered = inOrder(entries);
	return ordered
		.map(({ zoom, every: [minor, ...majors] }, index) => {
			const next = ordered[index + 1];
			const levels = !next ? `z${zoom}+` : next.zoom === zoom + 1 ? `z${zoom}` : `z${zoom}-${next.zoom - 1}`;
			const major = majors.length > 0 ? `, major ${majors.join(' and ')} ${symbol}` : '';
			return `${levels}: ${minor} ${symbol}${major}`;
		})
		.join(' · ');
}
