import { describe, expect, it } from 'vitest';
import type { LayerSpecification } from 'maplibre-gl';
import { addable, check, colourOf, colourText, definitions, helperOf, read, rowsOf, write } from './properties';

const contours = {
	id: 'contours',
	type: 'line',
	source: 's',
	'source-layer': 'contour',
	paint: { 'line-color': '#8a6a4a', 'line-width': ['case', ['get', 'major'], 1.3, 0.6] }
} as unknown as LayerSpecification;

describe('the properties of a layer type', () => {
	// The point of building on the spec: every property is there without a list of ours.
	it('come from the style spec', () => {
		const line = definitions('line');
		expect(Object.keys(line)).toEqual(expect.arrayContaining(['line-color', 'line-width', 'line-opacity']));
		expect(line['line-width']).toMatchObject({ type: 'number', minimum: 0 });
		expect(Object.keys(definitions('symbol'))).toContain('text-halo-color');
	});

	it('are none for a type the spec does not know', () => {
		expect(definitions('nonsense')).toEqual({});
	});
});

describe('the rows of the table', () => {
	it('shows what the theme says, in the spec’s order', () => {
		expect(rowsOf('line', contours, undefined)).toEqual([
			{ key: 'line-color', value: '#8a6a4a', from: 'theme' },
			{ key: 'line-width', value: ['case', ['get', 'major'], 1.3, 0.6], from: 'theme' }
		]);
	});

	it('puts a value someone set in place of the theme’s', () => {
		const rows = rowsOf('line', contours, { 'line-width': 0.5, 'line-opacity': 0.5 });
		expect(rows).toContainEqual({ key: 'line-width', value: 0.5, from: 'own' });
		expect(rows).toContainEqual({ key: 'line-opacity', value: 0.5, from: 'own' });
		expect(rows.filter((row) => row.key === 'line-width')).toHaveLength(1);
	});

	// A typo carried in an old project: shown, so it can be reset, rather than dropped unseen.
	it('keeps a key the spec does not know, at the end', () => {
		const rows = rowsOf('line', contours, { 'line-colour': 'red' });
		expect(rows.at(-1)).toEqual({ key: 'line-colour', value: 'red', from: 'own' });
	});

	// Q78: a value Studio fills in is shown as one, and gives way to a value someone sets.
	it('marks a value a rule filled in, and lets one someone set win', () => {
		const filled = { key: 'line-color', value: ['match', ['get', 'kind'], 'a', 'red', 'blue'], follows: 'its area' };
		expect(rowsOf('line', contours, undefined, [filled])[0]).toEqual({ ...filled, from: 'rule' });
		expect(rowsOf('line', contours, { 'line-color': 'red' }, [filled])[0]).toEqual({
			key: 'line-color',
			value: 'red',
			from: 'own'
		});
	});

	it('offers to add only what has no value yet', () => {
		const left = addable('line', contours, { 'line-opacity': 0.5 });
		expect(left).toContain('line-dasharray');
		expect(left).not.toContain('line-color');
		expect(left).not.toContain('line-opacity');
	});
});

describe('the text of a cell', () => {
	it('reads a colour or a word without quotes', () => {
		expect(read('#336699')).toEqual({ ok: true, value: '#336699' });
		expect(read(' round ')).toEqual({ ok: true, value: 'round' });
		expect(read('rgba(0, 0, 0, 0.5)')).toEqual({ ok: true, value: 'rgba(0, 0, 0, 0.5)' });
	});

	it('reads numbers, JSON words and expressions as JSON', () => {
		expect(read('0.5')).toEqual({ ok: true, value: 0.5 });
		expect(read('-1')).toEqual({ ok: true, value: -1 });
		expect(read('true')).toEqual({ ok: true, value: true });
		expect(read('["get", "name"]')).toEqual({ ok: true, value: ['get', 'name'] });
	});

	it('reads nothing as no value of the layer’s own', () => {
		expect(read('  ')).toEqual({ ok: true, value: undefined });
	});

	it('says when JSON is broken', () => {
		expect(read('["get", "name"')).toEqual({ ok: false, problem: 'This is not valid JSON.' });
	});

	// `write` is `read`'s inverse, so a value shown and committed unchanged is the same value.
	it('writes a value so that reading it gives it back', () => {
		for (const value of ['#336699', 'round', 0.5, true, ['get', 'name'], '2', 'true', ' padded']) {
			expect(read(write(value))).toEqual({ ok: true, value });
		}
		expect(write('#336699')).toBe('#336699');
		expect(write('2')).toBe('"2"');
	});
});

describe('checking a value', () => {
	it('accepts what MapLibre would draw, expressions included', () => {
		expect(check('line', 'line-width', 2)).toBeNull();
		expect(check('line', 'line-color', '#f008')).toBeNull();
		expect(check('line', 'line-width', ['case', ['get', 'major'], 1.3, 0.6])).toBeNull();
		expect(check('line', 'line-opacity', ['interpolate', ['linear'], ['zoom'], 5, 0.2, 12, 1])).toBeNull();
	});

	it('says why it refuses one, without the path into the style', () => {
		expect(check('line', 'line-width', 'x')).toBe('number expected, string found');
		expect(check('line', 'line-width', -1)).toBe('-1 is less than the minimum value 0');
	});

	// Each type needs a source of its own kind, or the check would refuse the layer rather than the value.
	it('checks every layer type against a source it can use', () => {
		expect(check('background', 'background-color', 'red')).toBeNull();
		expect(check('raster', 'raster-opacity', 0.5)).toBeNull();
		expect(check('hillshade', 'hillshade-exaggeration', 0.5)).toBeNull();
		expect(check('symbol', 'text-color', 'red')).toBeNull();
	});
});

describe('the helper beside a field (Q75)', () => {
	it('offers an enum its values from the spec, with the default', () => {
		expect(helperOf(definitions('line')['line-translate-anchor'])).toEqual({
			kind: 'enum',
			options: ['map', 'viewport'],
			fallback: 'map'
		});
	});

	it('offers a boolean a checkbox, with the default', () => {
		expect(helperOf(definitions('fill')['fill-antialias'])).toEqual({ kind: 'boolean', fallback: true });
	});

	// By type, so every enum and boolean of every layer type has one - none of them listed here.
	it('has one for every enum and boolean the spec has', () => {
		for (const type of [
			'background',
			'fill',
			'line',
			'symbol',
			'raster',
			'circle',
			'fill-extrusion',
			'heatmap',
			'hillshade'
		]) {
			for (const [key, def] of Object.entries(definitions(type))) {
				if (def.type === 'enum' || def.type === 'boolean') expect(helperOf(def), key).not.toBeNull();
			}
		}
	});

	it('has none for a key the spec does not know', () => {
		expect(helperOf(undefined)).toBeNull();
	});
});

describe('a colour in the helper (#50)', () => {
	it('reads every spelling MapLibre does, alpha apart', () => {
		expect(colourOf('red')).toEqual({ hex: '#ff0000', alpha: 1 });
		expect(colourOf('#ff000080')).toEqual({ hex: '#ff0000', alpha: 0.5019607843137255 });
		expect(colourOf('rgba(0, 128, 255, 0.25)')).toEqual({ hex: '#0080ff', alpha: 0.25 });
		expect(colourOf('hsl(120, 50%, 50%)')).toEqual({ hex: '#40bf40', alpha: 1 });
	});

	it('reads nothing from an expression or a word that is not a colour', () => {
		expect(colourOf(['get', 'colour'])).toBeNull();
		expect(colourOf('nonsense')).toBeNull();
	});

	it('writes hex when opaque and rgba when not, and reads back what it wrote', () => {
		expect(colourText('#FF0000', 1)).toBe('#ff0000');
		expect(colourText('#0080ff', 0.25)).toBe('rgba(0, 128, 255, 0.25)');
		for (const [hex, alpha] of [
			['#123456', 1],
			['#abcdef', 0.4]
		] as const) {
			expect(colourOf(colourText(hex, alpha))).toEqual({ hex, alpha });
		}
	});

	it('is the helper of every colour property', () => {
		expect(helperOf(definitions('line')['line-color'])).toEqual({ kind: 'color', fallback: '#000000' });
		expect(helperOf(definitions('symbol')['text-halo-color'])).toMatchObject({ kind: 'color' });
	});
});

describe('the number helper (#51)', () => {
	it('knows a number’s range, and whether it may follow the zoom', () => {
		expect(helperOf(definitions('line')['line-width'])).toEqual({
			kind: 'number',
			minimum: 0,
			maximum: undefined,
			byZoom: true,
			byValue: true,
			units: 'pixels',
			fallback: 1
		});
		expect(helperOf(definitions('line')['line-opacity'])).toMatchObject({ minimum: 0, maximum: 1, byZoom: true });
	});

	// Every paint number may follow the zoom today; the rule is the spec's, so it is tested as one.
	it('offers no curve where the spec allows none', () => {
		const fixed = { type: 'number', expression: { interpolated: false, parameters: ['zoom'] } };
		expect(helperOf(fixed)).toMatchObject({ kind: 'number', byZoom: false });
		expect(helperOf({ type: 'number' })).toMatchObject({ kind: 'number', byZoom: false });
	});

	// #53: by value where the spec lets features differ, and not where it does not.
	it('knows whether a number may differ by feature', () => {
		expect(helperOf(definitions('line')['line-width'])).toMatchObject({ byValue: true });
		expect(helperOf(definitions('line')['line-blur'])).toMatchObject({ byValue: true });
		expect(helperOf(definitions('fill')['fill-opacity'])).toMatchObject({ byValue: true });
		expect(helperOf(definitions('raster')['raster-opacity'])).toMatchObject({ byValue: false });
	});
});

describe('the zoom range', () => {
	it('is the two zooms on the layer itself, the layer’s own first', () => {
		expect(Object.keys(definitions('line', 'zoom'))).toEqual(['minzoom', 'maxzoom']);
		const spec = { id: 'l', type: 'line', minzoom: 5, paint: { 'line-width': 1 } } as never;
		expect(rowsOf('line', spec, {}, [], 'zoom')).toEqual([{ key: 'minzoom', value: 5, from: 'theme' }]);
		expect(rowsOf('line', spec, { minzoom: 8 }, [], 'zoom')).toEqual([{ key: 'minzoom', value: 8, from: 'own' }]);
		expect(addable('line', spec, {}, 'zoom')).toEqual(['maxzoom']);
	});

	it('takes the whole levels a project keeps, and says why not for the rest', () => {
		expect(check('line', 'minzoom', 0, 'zoom')).toBeNull();
		expect(check('background', 'maxzoom', 24, 'zoom')).toBeNull();
		expect(check('line', 'minzoom', 8.5, 'zoom')).toBe('a whole number is expected');
		expect(check('line', 'maxzoom', 99, 'zoom')).toMatch(/^99 is greater than/);
		expect(check('line', 'minzoom', ['zoom'], 'zoom')).toMatch(/^number expected/);
	});
});

describe('layout properties (Q76, #54)', () => {
	it('lists a layer’s layout, without the eye’s visibility', () => {
		expect(Object.keys(definitions('line', 'layout'))).toEqual(expect.arrayContaining(['line-cap', 'line-join']));
		expect(Object.keys(definitions('symbol', 'layout'))).toEqual(expect.arrayContaining(['text-size', 'text-field']));
		expect(definitions('line', 'layout')).not.toHaveProperty('visibility');
	});

	it('reads the theme’s layout, and never offers visibility as a row', () => {
		const spec = { id: 'l', type: 'line', layout: { 'line-cap': 'round', visibility: 'visible' } } as never;
		expect(rowsOf('line', spec, { 'line-join': 'bevel' }, [], 'layout')).toEqual([
			{ key: 'line-cap', value: 'round', from: 'theme' },
			{ key: 'line-join', value: 'bevel', from: 'own' }
		]);
		expect(addable('line', spec, {}, 'layout')).not.toContain('visibility');
	});

	it('checks a layout value as MapLibre would, a label included', () => {
		expect(check('symbol', 'text-size', 14, 'layout')).toBeNull();
		expect(check('symbol', 'text-field', ['concat', ['get', 'name'], ' m'], 'layout')).toBeNull();
		expect(check('line', 'line-cap', 'pointy', 'layout')).toMatch(/expected one of/);
	});
});
