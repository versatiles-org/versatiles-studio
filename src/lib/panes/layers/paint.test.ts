import { describe, expect, it } from 'vitest';
import { toExpression } from './by-value';
import { colourKey, colourOf, isExpression, repaint, toHex } from './paint';
import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';

const STYLE = {
	version: 8,
	sources: {},
	layers: [
		{ id: 'bg', type: 'background', paint: { 'background-color': '#fff' } },
		{ id: 'water', type: 'fill', source: 's', 'source-layer': 'water', paint: { 'fill-color': '#00f' } },
		{ id: 'water-edge', type: 'line', source: 's', 'source-layer': 'water' },
		{ id: 'roads', type: 'line', source: 's', 'source-layer': 'roads' },
		{ id: 'water-label', type: 'symbol', source: 's', 'source-layer': 'water' }
	]
} as unknown as StyleSpecification;

describe('colours', () => {
	const layer = (id: string) => STYLE.layers.find((l) => l.id === id) as LayerSpecification;

	it('knows which property carries the colour for each kind of layer', () => {
		expect(colourKey('fill')).toBe('fill-color');
		expect(colourKey('symbol')).toBe('text-color');
		// A raster has no colour of its own, so the tree offers no swatch rather than a dead one.
		expect(colourKey('raster')).toBeNull();
	});

	it('reads the painted colour, and prefers an override', () => {
		expect(colourOf(layer('water'), undefined)).toBe('#00f');
		expect(colourOf(layer('water'), { 'fill-color': '#0a0' })).toBe('#0a0');
	});

	it('has no colour for a layer that was never given one', () => {
		expect(colourOf(layer('water-edge'), undefined)).toBeNull();
	});

	// A swatch showing the first branch of an interpolation would be a lie, and setting it would
	// silently delete the rest.
	it('refuses an expression rather than showing a branch of it', () => {
		const expression = { 'fill-color': ['interpolate', ['linear'], ['zoom'], 0, '#fff', 10, '#000'] };
		expect(colourOf(layer('water'), expression)).toBeNull();
		expect(isExpression(layer('water'), expression)).toBe(true);
		expect(isExpression(layer('water'), undefined)).toBe(false);
	});
});

describe('painting a layer by a value', () => {
	const grid = {
		id: 'derived:grid',
		type: 'fill',
		source: 's',
		'source-layer': 'grid',
		paint: { 'fill-color': 'hsl(10, 70%, 45%)', 'fill-opacity': 0.35 }
	} as LayerSpecification;
	const classes = {
		field: 'n',
		smooth: false,
		stops: [0, 5],
		colours: ['#000000', '#ffffff'],
		missing: 'transparent'
	};

	// At 35% five classes are five shades of nearly nothing.
	it('makes a faint layer opaque enough to tell the colours apart, and takes that back', () => {
		const painted = repaint(grid, undefined, classes);
		expect(painted).toEqual({ 'fill-color': toExpression(classes), 'fill-opacity': 0.8 });
		expect(repaint(grid, painted, '#ff0000')).toEqual({ 'fill-color': '#ff0000' });
	});

	it('leaves an opacity alone that is enough, or that somebody chose for one colour', () => {
		expect(repaint(grid, { 'fill-opacity': 0.9 }, classes)['fill-opacity']).toBe(0.9);
		expect(repaint(grid, { 'fill-opacity': 0.8 }, '#ff0000')['fill-opacity']).toBe(0.8);
	});

	it('keeps what else the layer was given', () => {
		expect(repaint(grid, { 'fill-antialias': false }, '#ff0000')).toEqual({
			'fill-antialias': false,
			'fill-color': '#ff0000'
		});
	});
});

it('reads every way a style writes a colour, for a colour well', () => {
	expect(toHex('hsl(120, 100%, 50%)')).toBe('#00ff00');
	expect(toHex('rgb(255, 0, 0)')).toBe('#ff0000');
	expect(toHex('#ABCDEF')).toBe('#abcdef');
	expect(toHex('no colour')).toBeNull();
});
