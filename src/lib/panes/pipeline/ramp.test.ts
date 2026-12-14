import { describe, expect, it } from 'vitest';
import { GRADIENTS } from '../../common/gradients';
import {
	DEGREES,
	METRES,
	PERCENT,
	addStop,
	fromRamp,
	generateRamp,
	hasDuplicates,
	isTranslucent,
	parseRamp,
	presetUnit,
	rampGradient,
	rampName,
	rampUnit,
	rangeProblem,
	toPercent,
	withUnit
} from './ramp';

/** The field's presets, as `Control::Ramp` carries them from upstream. */
const DEFAULT_RAMP = '-11000:24507e,-200:8cb4d8,0:bcd8ec,0.01:a8c896,300:cad6a2';
const PRESETS = [
	{ name: 'default', stops: DEFAULT_RAMP },
	{ name: 'bathymetry', stops: '-11000:0b2545,0:cfe3f3,0.01:cfe3f300' }
];

describe('parseRamp', () => {
	it('reads stops, whatever their spelling', () => {
		expect(parseRamp('-10.5:#F00, 20:00FF00,')).toEqual([
			{ value: -10.5, color: 'ff0000' },
			{ value: 20, color: '00ff00' }
		]);
		expect(parseRamp(' 0 : 0000FF80 ')).toEqual([{ value: 0, color: '0000ff80' }]);
	});

	it('refuses what upstream refuses', () => {
		for (const text of ['', ',', '0', ':ff0000', 'x:ff0000', '0:nope', '0:ff0000,0:00ff00', '5:ff0000,1:00ff00']) {
			expect(parseRamp(text), text).toBeNull();
		}
	});

	it('reads a named ramp as the stops it stands for', () => {
		expect(parseRamp(' default ', PRESETS)).toEqual(parseRamp(DEFAULT_RAMP));
		expect(parseRamp('bathymetry', PRESETS)).toEqual(parseRamp(PRESETS[1].stops));
		expect(parseRamp('Default', PRESETS)).toBeNull();
		// A name is only a name among the presets it is read with.
		expect(parseRamp('default')).toBeNull();
	});
});

describe('the unit (#36)', () => {
	it('is metres for elevations, whatever else the node says', () => {
		expect(rampUnit('elevation', '')).toBe(METRES);
		expect(rampUnit('elevation', 'percent')).toBe(METRES);
	});

	it('is what the node says for slopes, and degrees unless that is percent', () => {
		expect(rampUnit('slope', 'percent')).toBe(PERCENT);
		for (const setting of ['degree', '', 'degrees']) expect(rampUnit('slope', setting), setting).toBe(DEGREES);
	});

	it('is degrees for a named slope ramp either way', () => {
		expect(presetUnit(PERCENT)).toBe(DEGREES);
		expect(presetUnit(DEGREES)).toBe(DEGREES);
		expect(presetUnit(METRES)).toBe(METRES);
	});

	it('is written after its number', () => {
		expect([withUnit(-5, METRES), withUnit(30, DEGREES), withUnit(100, PERCENT)]).toEqual(['-5 m', '30°', '100 %']);
	});
});

describe('toPercent', () => {
	/** Upstream's `DEFAULT_SLOPE_RAMP`, which ends at 90° - a slope percent has no number for. */
	const MAGMA = '0:000004,1.4:1c1044,5.6:4f127b,12.7:812581,22.5:b5367a,35.2:e55064,50.6:fb8761,68.9:fec287,90:fcfdbf';

	it('keeps every slope and colour, and puts the cliff at a finite number', () => {
		expect(fromRamp(toPercent(parseRamp(MAGMA)!))).toBe(
			'0:000004,2.4:1c1044,9.8:4f127b,22.5:812581,41.4:b5367a,70.5:e55064,121.7:fb8761,259.2:fec287,1143:fcfdbf'
		);
		expect(fromRamp(toPercent(parseRamp('45:ffffff')!))).toBe('100:ffffff');
	});

	it('still ascends when a stop comes close to the cliff', () => {
		const stops = toPercent(parseRamp('0:000000,89:ff0000,90:ffffff')!);
		expect(parseRamp(fromRamp(stops))).toEqual(stops);
	});
});

describe('addStop', () => {
	const added = (text: string, unit = METRES) => fromRamp(addStop(parseRamp(text) ?? [], unit));

	it('goes above the last in its colour, by a step that suits the unit', () => {
		expect(added('0:000000,500:ffffff')).toBe('0:000000,500:ffffff,1500:ffffff');
		expect(added('0:000000,30:ffffff', DEGREES)).toBe('0:000000,30:ffffff,40:ffffff');
		expect(added('0:000000,100:ffffff', PERCENT)).toBe('0:000000,100:ffffff,110:ffffff');
		expect(added('')).toBe('0:808080');
	});

	// Nothing is steeper than 90°, so a stop above it would be a row that does nothing.
	it('goes between the last two when there is no room above, in the colour already there', () => {
		expect(added('0:000000,60:000000,90:ffffff', DEGREES)).toBe('0:000000,60:000000,75:808080,90:ffffff');
		expect(added('90:ffffff', DEGREES)).toBe('80:ffffff,90:ffffff');
	});

	it('blends with a transparent stop the way upstream does, without its hidden colour', () => {
		expect(added('60:00ff0000,90:ff0000', DEGREES)).toBe('60:00ff0000,75:ff000080,90:ff0000');
		expect(added('60:00ff0000,90:ff000000', DEGREES)).toBe('60:00ff0000,75:00000000,90:ff000000');
	});
});

describe('rampName', () => {
	it('knows the names upstream knows, and nothing else', () => {
		expect(rampName('default', PRESETS)).toBe('default');
		expect(rampName(' bathymetry ', PRESETS)).toBe('bathymetry');
		expect(rampName(DEFAULT_RAMP, PRESETS)).toBeNull();
		expect(rampName('toString', PRESETS)).toBeNull();
		expect(rampName('', PRESETS)).toBeNull();
		expect(rampName('default', [])).toBeNull();
	});
});

describe('fromRamp', () => {
	it('writes back what it read', () => {
		expect(fromRamp(parseRamp(DEFAULT_RAMP)!)).toBe(DEFAULT_RAMP);
	});
});

describe('hasDuplicates', () => {
	it('notices two stops at one elevation', () => {
		const stop = { value: 1, color: '000000' };
		expect(hasDuplicates([stop, stop])).toBe(true);
		expect(hasDuplicates([stop, { ...stop, value: 2 }])).toBe(false);
	});
});

describe('rampGradient', () => {
	it('spaces the colours by elevation', () => {
		const stops = parseRamp('0:000000,100:ffffff,400:ff0000')!;
		expect(rampGradient(stops)).toBe('linear-gradient(to right, #000000 0%, #ffffff 25%, #ff0000 100%)');
	});

	it('draws a single stop and none at all', () => {
		expect(rampGradient(parseRamp('5:ffffff')!)).toBe('linear-gradient(to right, #ffffff 0%, #ffffff 0%)');
		expect(rampGradient([])).toBe('none');
	});
});

describe('generateRamp (#17)', () => {
	const rainbow = GRADIENTS.find((gradient) => gradient.id === 'rainbow')!;

	it('spaces one stop per colour evenly over the range', () => {
		const stops = generateRamp({
			gradient: rainbow,
			low: 0,
			high: 3000,
			unit: METRES,
			reverse: false,
			outside: 'hold'
		});
		expect(stops.map((stop) => stop.value)).toEqual([0, 500, 1000, 1500, 2000, 2500, 3000]);
		expect(stops.map((stop) => stop.color)).toEqual(rainbow.colors);
	});

	it('runs backwards when reversed', () => {
		const stops = generateRamp({ gradient: rainbow, low: 0, high: 3000, unit: METRES, reverse: true, outside: 'hold' });
		expect(stops.map((stop) => stop.color)).toEqual([...rainbow.colors].reverse());
		expect(stops[0].value).toBe(0);
	});

	// Upstream holds the end colours outside the stops, so highlighting a range takes stops of its
	// own just outside it, and fully transparent ones.
	it('leaves the outside empty with transparent stops just past each end', () => {
		const stops = generateRamp({
			gradient: rainbow,
			low: 1000,
			high: 1500,
			unit: METRES,
			reverse: false,
			outside: 'transparent'
		});
		expect(stops[0]).toEqual({ value: 999.99, color: '30123b00' });
		expect(stops[1]).toEqual({ value: 1000, color: '30123b' });
		expect(stops.at(-2)).toEqual({ value: 1500, color: '7a0403' });
		expect(stops.at(-1)).toEqual({ value: 1500.01, color: '7a040300' });
		expect(isTranslucent(stops)).toBe(true);
	});

	// The promise in #17: whatever the generator writes, upstream reads back as the same stops.
	it('writes only what upstream accepts, for every gradient and either outside', () => {
		const ranges = [
			[0, 3000, METRES],
			[-11000, 9000, METRES],
			[-0.3, 0.2, METRES],
			[1234.567, 1234.9, METRES],
			[0, 90, DEGREES],
			[29.3, 30.3, DEGREES],
			[0, 100, PERCENT]
		] as const;
		for (const gradient of GRADIENTS) {
			for (const [low, high, unit] of ranges) {
				expect(rangeProblem(low, high, unit)).toBeNull();
				for (const outside of ['hold', 'transparent'] as const) {
					for (const reverse of [false, true]) {
						const stops = generateRamp({ gradient, low, high, unit, reverse, outside });
						const written = fromRamp(stops);
						// Elevations as plain decimals: `1e-7` is a number to JavaScript, not to every parser.
						for (const part of written.split(',')) expect(part, written).toMatch(/^-?\d+(\.\d+)?:[0-9a-f]+$/);
						expect(parseRamp(written), written).toEqual(stops);
					}
				}
			}
		}
	});

	// A see-through stop makes every tile RGBA, so one for slopes that do not exist is not free.
	it('puts no transparent stop past flat ground or a cliff', () => {
		const slopes = (low: number, high: number) =>
			generateRamp({ gradient: rainbow, low, high, unit: DEGREES, reverse: false, outside: 'transparent' });
		expect(isTranslucent(slopes(0, 90))).toBe(false);
		expect(slopes(0, 45).map((stop) => stop.value)).toEqual([0, 7.5, 15, 22.5, 30, 37.5, 45, 45.1]);
		expect(slopes(30, 90)[0]).toEqual({ value: 29.9, color: '30123b00' });
	});

	it('refuses slopes there are none of, and a range too narrow to round', () => {
		expect(rangeProblem(-1, 45, DEGREES)).toBe('No slope is below 0°.');
		expect(rangeProblem(0, 91, DEGREES)).toBe('No slope is above 90°.');
		expect(rangeProblem(0, 300, PERCENT)).toBeNull();
		expect(rangeProblem(30, 30.5, DEGREES)).toBe('The range has to span at least 1°.');
		expect(rangeProblem(45, 30, DEGREES)).toBe('The highest slope has to be above the lowest.');
	});

	it('refuses a range that is not one', () => {
		expect(rangeProblem(0, 3000, METRES)).toBeNull();
		expect(rangeProblem(3000, 0, METRES)).not.toBeNull();
		expect(rangeProblem(5, 5, METRES)).not.toBeNull();
		expect(rangeProblem(5, 5.05, METRES)).not.toBeNull();
		expect(rangeProblem(Number.NaN, 5, METRES)).not.toBeNull();
	});
});

describe('isTranslucent', () => {
	it('counts any stop with less than full alpha', () => {
		expect(isTranslucent(parseRamp('0:ff0000,10:00ff00ff')!)).toBe(false);
		expect(isTranslucent(parseRamp('0:ff0000,10:00ff0080')!)).toBe(true);
	});
});
