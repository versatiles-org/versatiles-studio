/**
 * The colours behind [`Control::Ramp`] - `dem_colorize`'s `ramp`, and `dem_slope`'s.
 *
 * `0:00a000,1000:c8b464` is a list of stops, each a value and a colour. The rules are upstream's, and
 * the same for both of its ramp types: a colour is `RRGGBB` or `RRGGBBAA` with an optional `#`, or
 * the short forms of those, and the values ascend. What a value measures is the [`RampUnit`]'s to say.
 */

import type { NamedRamp, RampQuantity } from '../../ipc/commands';

/** One stop. `color` is hex digits with no `#`, six or eight of them, the way this writes them. */
export interface RampStop {
	/** In the ramp's unit: metres, degrees or percent. */
	value: number;
	color: string;
}

/** What a ramp's values are in: how the dialog names and writes them, and what it offers by default. */
export interface RampUnit {
	quantity: RampQuantity;
	/** What one value is, and several, for a sentence. */
	one: string;
	many: string;
	/** Read out after a value's label, as in "in metres". */
	name: string;
	symbol: string;
	/** Between a number and the symbol: `30°`, but `100 %`. */
	space: string;
	/** The lowest and highest value there can be, or `null` where nothing sets one. */
	min: number | null;
	max: number | null;
	/** Decimals a computed value is rounded to, which keeps it short and never in exponent notation. */
	decimals: number;
	/** How far above the last stop a new one goes. */
	step: number;
	/** The range the generator starts on. */
	range: { low: number; high: number };
}

/**
 * The range is one a DEM is likely to span when nothing better is known: sea level to the higher
 * mountains of most countries. Sampling tiles for the real one could miss the extremes, and a person
 * picking a range to highlight knows it better than a sample would.
 */
export const METRES: RampUnit = {
	quantity: 'elevation',
	one: 'an elevation',
	many: 'elevations',
	name: 'metres',
	symbol: 'm',
	space: ' ',
	min: null,
	max: null,
	decimals: 2,
	step: 1000,
	range: { low: 0, high: 3000 }
};

/** Tenths, as upstream writes its own slope ramp. The range is flat ground to 45°. */
export const DEGREES: RampUnit = {
	quantity: 'slope',
	one: 'a slope',
	many: 'slopes',
	name: 'degrees',
	symbol: '°',
	space: '',
	min: 0,
	max: 90,
	decimals: 1,
	step: 10,
	range: { low: 0, high: 45 }
};

/** The rise per run, where 100 % is 45° and a cliff has no upper limit - so the range is that of degrees. */
export const PERCENT: RampUnit = {
	...DEGREES,
	name: 'percent',
	symbol: '%',
	space: ' ',
	max: null,
	range: { low: 0, high: 100 }
};

/**
 * What a field's written-out stops are in. `setting` is the node's `unit`, which only a slope has:
 * anything but `percent` reads as degrees, the operation's default. A spelling it refuses is `check`'s
 * to report, on that parameter.
 */
export function rampUnit(quantity: RampQuantity, setting: string): RampUnit {
	if (quantity === 'elevation') return METRES;
	return setting.trim() === 'percent' ? PERCENT : DEGREES;
}

/** What a *named* ramp's stops are in: a slope's are in degrees whatever the node's `unit` says. */
export const presetUnit = (unit: RampUnit): RampUnit => (unit.quantity === 'slope' ? DEGREES : unit);

/** A value with its unit, as a label says it. */
export const withUnit = (value: number, unit: RampUnit): string => `${value}${unit.space}${unit.symbol}`;

/** Rounded to the unit's decimals. `|| 0` turns a negative zero into a plain one. */
function round(value: number, { decimals }: RampUnit): number {
	const scale = 10 ** decimals;
	return Math.round(value * scale) / scale || 0;
}

/**
 * 85° in percent, which is where a stop at 90° goes: that one is infinite, and upstream wants a finite
 * number. Little real terrain is steeper, and a larger number would spread the last colour blend so
 * thin that cliffs lost the colours they had.
 */
const CLIFF = 1143;

/**
 * Stops in degrees as stops in percent, for a named slope ramp that is being edited on a node whose
 * `unit` is percent (#36). Its name meant degrees there; its stops, once written out, do not.
 *
 * **The stops keep their colours, and between them the picture is close rather than the same.**
 * Upstream blends evenly in the unit, and an even step in degrees is not one in percent.
 */
export function toPercent(stops: RampStop[]): RampStop[] {
	const result: RampStop[] = [];
	for (const { value, color } of stops) {
		const percent = round(Math.tan((value * Math.PI) / 180) * 100, PERCENT);
		const below = result.at(-1)?.value ?? 0;
		// Past the one below it too, so that a ramp with a stop between 85° and 90° still ascends.
		result.push({ value: value < 90 ? percent : Math.max(CLIFF, below * 2), color });
	}
	return result;
}

/**
 * The ramps upstream knows by name, as the field's control carries them - `Control::Ramp`'s
 * `presets`, from `named_ramps()` in versatiles-rs 5.10, `default` first.
 *
 * **Passed in rather than copied here.** This file used to hold the one name 5.6 had and its stops,
 * so a name added upstream was one the dialog could not offer. The stops are only ever used to draw
 * the preview and to start a custom ramp from: writing `default` still means whatever upstream's
 * default has become.
 *
 * A slope's presets are `named_slope_ramps()`, and their stops are in [`presetUnit`].
 */
export type Presets = readonly NamedRamp[];

/** The name a written ramp is, or `null` when it is a list of stops or nothing upstream knows. */
export function rampName(text: string, presets: Presets): string | null {
	const name = text.trim();
	return presets.some((preset) => preset.name === name) ? name : null;
}

/** A colour as this writes it, or `null` when it is not one. */
function normalise(color: string): string | null {
	const digits = color.trim().replace(/^#/, '').toLowerCase();
	if (/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(digits)) return digits;
	if (/^[0-9a-f]{3,4}$/.test(digits)) return [...digits].map((digit) => digit + digit).join('');
	return null;
}

/**
 * The stops a written ramp holds, or `null` when upstream would refuse it. A name among `presets`
 * reads as the stops it stands for; without them, only a list of stops reads.
 */
export function parseRamp(text: string, presets: Presets = []): RampStop[] | null {
	const named = presets.find((preset) => preset.name === text.trim());
	if (named) return parseRamp(named.stops);
	const stops: RampStop[] = [];
	for (const part of text.split(',').map((piece) => piece.trim())) {
		if (part === '') continue;
		const colon = part.indexOf(':');
		if (colon < 0) return null;
		const written = part.slice(0, colon).trim();
		const value = Number(written);
		const color = normalise(part.slice(colon + 1));
		if (written === '' || !Number.isFinite(value) || color === null) return null;
		const previous = stops.at(-1);
		if (previous && value <= previous.value) return null;
		stops.push({ value, color });
	}
	return stops.length > 0 ? stops : null;
}

/** The written form. Stops are written in the order given, so the caller keeps them sorted. */
export function fromRamp(stops: RampStop[]): string {
	return stops.map(({ value, color }) => `${value}:${color}`).join(',');
}

/** Whether two stops share a value, which is the one thing sorting cannot settle. */
export function hasDuplicates(stops: RampStop[]): boolean {
	return new Set(stops.map((stop) => stop.value)).size < stops.length;
}

/** A colour's channels, `0..=255` with alpha last. `color` is one this wrote, so it has six or eight digits. */
const channels = (color: string): number[] =>
	[0, 2, 4, 6].map((at) => parseInt(color.slice(at, at + 2).padEnd(2, 'f'), 16));

/** The colour halfway between two, blended as upstream does: premultiplied, so a transparent one adds no tint. */
function halfway(a: string, b: string): string {
	const [from, to] = [channels(a), channels(b)];
	const alpha = (from[3] + to[3]) / 2;
	const mixed = [0, 1, 2].map((k) => (alpha > 0 ? (from[k] * from[3] + to[k] * to[3]) / 2 / alpha : 0));
	const digits = (channel: number): string => Math.round(channel).toString(16).padStart(2, '0');
	return mixed.map(digits).join('') + (alpha < 255 ? digits(alpha) : '');
}

/**
 * The stops with one more, placed so that adding it alone does not change the picture: above the last,
 * in its colour. Where there is no room above - a slope ramp usually ends at 90° already - it goes
 * between the last two, in the colour the ramp has there.
 */
export function addStop(stops: RampStop[], unit: RampUnit): RampStop[] {
	const last = stops.at(-1);
	if (!last) return [{ value: 0, color: '808080' }];
	const value = round(last.value + unit.step, unit);
	if (unit.max === null || value <= unit.max) return [...stops, { value, color: last.color }];
	const below = stops.at(-2);
	if (!below) return [{ value: round(last.value - unit.step, unit), color: last.color }, last];
	const between = { value: round((below.value + last.value) / 2, unit), color: halfway(below.color, last.color) };
	return [...stops.slice(0, -1), between, last];
}

/** Whether any stop is see-through, which makes the tiles RGBA and a JPEG source's tiles PNG. */
export function isTranslucent(stops: RampStop[]): boolean {
	return stops.some(({ color }) => color.length === 8 && !color.endsWith('ff'));
}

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

/** What the generator is asked for. */
export interface Generation {
	gradient: Gradient;
	/** The lowest and highest value, in `unit`. `low` must be below `high`. */
	low: number;
	high: number;
	unit: RampUnit;
	/** Runs the gradient from its last colour to its first. */
	reverse: boolean;
	/**
	 * What lies outside the range. `hold` keeps the end colours there, as upstream does past the last
	 * stop; `transparent` leaves it empty, which is what highlighting a range means.
	 */
	outside: 'hold' | 'transparent';
}

/**
 * The stops for a gradient over a range: one per anchor, evenly spaced, plus a transparent stop
 * just outside each end when the outside is to be left empty.
 *
 * Values must strictly ascend, so a hard edge is two stops as close together as the unit's rounding
 * allows, as `0` and `0.01` are in upstream's default. An end at the unit's own limit gets none:
 * nothing is flatter than 0°, and a stop there would only make the tiles RGBA.
 */
export function generateRamp({ gradient, low, high, unit, reverse, outside }: Generation): RampStop[] {
	const colors = reverse ? [...gradient.colors].reverse() : [...gradient.colors];
	const last = colors.length - 1;
	const stops = colors.map((color, index) => ({
		value: round(last === 0 ? low : low + ((high - low) * index) / last, unit),
		color
	}));
	if (outside === 'hold') return stops;
	const edge = 10 ** -unit.decimals;
	if (unit.min === null || low > unit.min) stops.unshift({ value: round(low - edge, unit), color: `${colors[0]}00` });
	if (unit.max === null || high < unit.max) stops.push({ value: round(high + edge, unit), color: `${colors[last]}00` });
	return stops;
}

/**
 * Why a range cannot be generated, or `null` when it can. Checked before generating, so the button
 * says so rather than producing stops upstream would refuse.
 */
export function rangeProblem(low: number, high: number, unit: RampUnit): string | null {
	const { min, max, quantity } = unit;
	if (!Number.isFinite(low) || !Number.isFinite(high)) return `Give both ${unit.many}.`;
	if (high <= low) return `The highest ${quantity} has to be above the lowest.`;
	if (min !== null && low < min) return `No ${quantity} is below ${withUnit(min, unit)}.`;
	if (max !== null && high > max) return `No ${quantity} is above ${withUnit(max, unit)}.`;
	// Ten roundings apart at least, or the stops in between would round onto one another. Compared as
	// whole numbers of them, since 30.3 - 29.3 is not quite 1.
	const scale = 10 ** unit.decimals;
	if (Math.round(high * scale) - Math.round(low * scale) < 10) {
		return `The range has to span at least ${withUnit(10 / scale, unit)}.`;
	}
	return null;
}

/** The stops as a CSS gradient, spaced by value. Outside the ramp the ends hold, as upstream's do. */
export function rampGradient(stops: RampStop[]): string {
	if (stops.length === 0) return 'none';
	const lowest = stops[0].value;
	const span = stops[stops.length - 1].value - lowest;
	const colours = stops.map(({ value, color }) => `#${color} ${span > 0 ? ((value - lowest) / span) * 100 : 0}%`);
	return `linear-gradient(to right, ${stops.length > 1 ? colours.join(', ') : `${colours[0]}, ${colours[0]}`})`;
}
