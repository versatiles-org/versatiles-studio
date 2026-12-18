// @vitest-environment jsdom

/**
 * The property table: what it shows, and when it previews and when it records (#49, Q77).
 *
 * Prop-driven, like the pane: the table is handed the layer and its own paint, and hands back a preview
 * or a commit. Which of the two, and when, is the whole of Q77 - live while typed, one step when
 * committed - so that is what these pin.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import type { LayerSpecification } from 'maplibre-gl';
import LayerProperties from './LayerProperties.svelte';

const contours = {
	id: 'contours',
	type: 'line',
	source: 's',
	'source-layer': 'contour',
	paint: { 'line-color': '#8a6a4a', 'line-width': ['case', ['get', 'major'], 1.3, 0.6] }
} as unknown as LayerSpecification;

function draw(own?: Record<string, unknown>) {
	const onPreview = vi.fn();
	const onCommit = vi.fn();
	render(LayerProperties, { id: 'contours', type: 'line', spec: contours, own, onPreview, onCommit });
	return { onPreview, onCommit };
}

const field = (key: string) => screen.getByLabelText(`${key} of contours`) as HTMLInputElement;

afterEach(cleanup);

describe('what the table shows', () => {
	it('lists the theme’s values, quieter than a value someone set', () => {
		draw({ 'line-opacity': 0.5 });
		expect(field('line-color').value).toBe('#8a6a4a');
		expect(field('line-width').value).toBe('["case",["get","major"],1.3,0.6]');
		expect(field('line-color').classList.contains('theme')).toBe(true);
		expect(field('line-opacity').value).toBe('0.5');
		expect(field('line-opacity').classList.contains('theme')).toBe(false);
	});

	it('offers every other paint property of the type', () => {
		draw();
		const options = [...screen.getByLabelText('Add a paint property to contours').querySelectorAll('option')];
		const offered = options.map((option) => option.value);
		expect(offered).toContain('line-opacity');
		expect(offered).toContain('line-dasharray');
		expect(offered).not.toContain('line-color');
	});

	it('resets only what someone set', () => {
		draw({ 'line-opacity': 0.5 });
		expect(screen.getByLabelText('Reset line-opacity of contours').getAttribute('aria-hidden')).toBe('false');
		expect(
			screen.getByLabelText('Reset line-color of contours', { selector: 'button' }).getAttribute('aria-hidden')
		).toBe('true');
	});
});

// Q78: a value a rule filled in says what it follows, and is shown as nobody's choice.
it('marks a value Studio filled in, and what it follows', () => {
	const onPreview = vi.fn();
	const onCommit = vi.fn();
	const filled = { key: 'line-color', value: '#ff0000', follows: 'the colours of its area' };
	render(LayerProperties, { id: 'contours', type: 'line', spec: contours, filled, onPreview, onCommit });
	expect(field('line-color').value).toBe('#ff0000');
	expect(field('line-color').classList.contains('theme')).toBe(true);
	expect(screen.getByText(/follows the colours of its area/)).toBeTruthy();
	expect(screen.getByLabelText('Reset line-color of contours').getAttribute('aria-hidden')).toBe('true');
});

describe('typing and committing (Q77)', () => {
	it('previews a value while it is typed, and records nothing', async () => {
		const { onPreview, onCommit } = draw();
		await fireEvent.input(field('line-color'), { target: { value: '#ff0000' } });
		expect(onPreview).toHaveBeenLastCalledWith({ 'line-color': '#ff0000' });
		expect(onCommit).not.toHaveBeenCalled();
	});

	it('records the value once, when the field is committed', async () => {
		const { onCommit } = draw({ 'line-opacity': 0.5 });
		await fireEvent.input(field('line-color'), { target: { value: '#ff0000' } });
		await fireEvent.change(field('line-color'));
		expect(onCommit).toHaveBeenCalledTimes(1);
		expect(onCommit).toHaveBeenCalledWith({ 'line-opacity': 0.5, 'line-color': '#ff0000' });
	});

	it('refuses what MapLibre would refuse, says why, and shows what is recorded', async () => {
		const { onPreview, onCommit } = draw();
		await fireEvent.input(field('line-color'), { target: { value: '12' } });
		expect(onPreview).toHaveBeenLastCalledWith(null);
		expect(screen.getByRole('alert').textContent).toContain('line-color: color expected, number found');
		await fireEvent.change(field('line-color'));
		expect(onCommit).not.toHaveBeenCalled();
	});

	it('takes the map back on Escape', async () => {
		const { onPreview, onCommit } = draw();
		await fireEvent.input(field('line-color'), { target: { value: '#ff0000' } });
		await fireEvent.keyDown(field('line-color'), { key: 'Escape' });
		expect(onPreview).toHaveBeenLastCalledWith(null);
		expect(field('line-color').value).toBe('#8a6a4a');
		expect(onCommit).not.toHaveBeenCalled();
	});

	// An empty field is no value of the layer's own, which leaves the property to the theme.
	it('gives a property back to the theme when it is emptied, or reset', async () => {
		const first = draw({ 'line-color': '#ff0000', 'line-opacity': 0.5 });
		await fireEvent.input(field('line-color'), { target: { value: '' } });
		await fireEvent.change(field('line-color'));
		expect(first.onCommit).toHaveBeenLastCalledWith({ 'line-opacity': 0.5 });

		cleanup();
		const second = draw({ 'line-opacity': 0.5 });
		await fireEvent.click(screen.getByLabelText('Reset line-opacity of contours'));
		expect(second.onCommit).toHaveBeenLastCalledWith({});
	});

	it('adds a property from the list, as an empty row to fill in', async () => {
		const { onCommit } = draw();
		await fireEvent.change(screen.getByLabelText('Add a paint property to contours'), {
			target: { value: 'line-opacity' }
		});
		expect(field('line-opacity').value).toBe('');
		expect(field('line-opacity').placeholder).toBe('1');
		await fireEvent.input(field('line-opacity'), { target: { value: '0.4' } });
		await fireEvent.change(field('line-opacity'));
		expect(onCommit).toHaveBeenCalledWith({ 'line-opacity': 0.4 });
	});

	// What the app does: the preview comes back as the layer's own paint while it is typed. Measured
	// against that, every commit looked unchanged and Enter recorded nothing.
	it('records a value though the preview has come back as the layer’s paint', async () => {
		const onCommit = vi.fn();
		const props = { id: 'contours', type: 'line', spec: contours, own: { 'line-opacity': 0.5 }, onCommit };
		const view = render(LayerProperties, {
			...props,
			onPreview: (paint: Record<string, unknown> | null) => void view.rerender({ own: paint ?? props.own })
		});
		await fireEvent.input(field('line-color'), { target: { value: '#ff0000' } });
		expect(field('line-color').value).toBe('#ff0000');
		await fireEvent.change(field('line-color'));
		expect(onCommit).toHaveBeenCalledWith({ 'line-opacity': 0.5, 'line-color': '#ff0000' });
	});

	// A field left without a change is not an undo step.
	it('records nothing when a committed value is what was there', async () => {
		const { onCommit } = draw({ 'line-opacity': 0.5 });
		await fireEvent.input(field('line-opacity'), { target: { value: '0.5' } });
		await fireEvent.change(field('line-opacity'));
		expect(onCommit).not.toHaveBeenCalled();
	});
});

describe('the helpers beside a field (#52)', () => {
	const helper = (key: string) => screen.getByLabelText(`${key} of contours, from its values`);

	it('sets an enum from the spec’s values, as one step', async () => {
		const { onCommit } = draw({ 'line-translate-anchor': 'viewport' });
		const select = helper('line-translate-anchor') as HTMLSelectElement;
		expect(select.value).toBe('viewport');
		expect([...select.options].map((option) => option.text)).toContain('map (default)');
		await fireEvent.change(select, { target: { value: 'map' } });
		expect(onCommit).toHaveBeenCalledWith({ 'line-translate-anchor': 'map' });
	});

	it('says an enum holds an expression rather than pretending it is an option', () => {
		draw({ 'line-translate-anchor': ['get', 'anchor'] });
		const select = helper('line-translate-anchor') as HTMLSelectElement;
		expect(select.value).toBe('');
		expect(select.selectedOptions[0]?.text).toBe('ƒ expression');
	});

	it('sets a boolean with a checkbox, starting from the default', async () => {
		const onCommit = vi.fn();
		const area = {
			id: 'area',
			type: 'fill',
			source: 's',
			'source-layer': 'l',
			paint: {}
		} as unknown as LayerSpecification;
		render(LayerProperties, {
			id: 'area',
			type: 'fill',
			spec: area,
			own: { 'fill-antialias': true },
			onPreview: vi.fn(),
			onCommit
		});
		const box = screen.getByLabelText('fill-antialias of area, from its values') as HTMLInputElement;
		expect(box.checked).toBe(true);
		await fireEvent.click(box);
		expect(onCommit).toHaveBeenCalledWith({ 'fill-antialias': false });
	});

	it('offers none where the written value is all there is', () => {
		draw({ 'line-dasharray': [2, 1] });
		expect(field('line-dasharray').value).toBe('[2,1]');
		expect(screen.queryByLabelText('line-dasharray of contours, from its values')).toBeNull();
	});
});

describe('the colour helper (#50)', () => {
	const swatch = () => screen.getByRole('button', { name: 'line-color of contours, from its values' });
	const opacity = () => screen.getByLabelText('Opacity') as HTMLInputElement;

	it('opens on the colour the layer has, and changes nothing by opening', async () => {
		const { onPreview, onCommit } = draw();
		await fireEvent.click(swatch());
		expect((screen.getByLabelText('Colour') as HTMLInputElement).value).toBe('#8a6a4a');
		expect(opacity().value).toBe('100');
		await fireEvent.pointerDown(document.body);
		expect(onPreview).not.toHaveBeenCalled();
		expect(onCommit).not.toHaveBeenCalled();
	});

	// Q77: fifty values while dragging, one step when it closes.
	it('shows each opacity on the map, and records the last one when it closes', async () => {
		const { onPreview, onCommit } = draw();
		await fireEvent.click(swatch());
		await fireEvent.input(opacity(), { target: { value: '60' } });
		await fireEvent.input(opacity(), { target: { value: '50' } });
		expect(onPreview).toHaveBeenLastCalledWith({ 'line-color': 'rgba(138, 106, 74, 0.5)' });
		expect(onCommit).not.toHaveBeenCalled();
		await fireEvent.pointerDown(document.body);
		expect(onCommit).toHaveBeenCalledTimes(1);
		expect(onCommit).toHaveBeenCalledWith({ 'line-color': 'rgba(138, 106, 74, 0.5)' });
	});

	it('takes the map back on Escape', async () => {
		const { onPreview, onCommit } = draw();
		await fireEvent.click(swatch());
		await fireEvent.input(opacity(), { target: { value: '50' } });
		await fireEvent.keyDown(window, { key: 'Escape' });
		expect(onPreview).toHaveBeenLastCalledWith(null);
		expect(onCommit).not.toHaveBeenCalled();
		expect(screen.queryByLabelText('Opacity')).toBeNull();
	});

	it('round-trips a colour with alpha through the field', async () => {
		const { onCommit } = draw({ 'line-color': 'rgba(0, 128, 255, 0.25)' });
		await fireEvent.click(swatch());
		expect(opacity().value).toBe('25');
		await fireEvent.input(screen.getByLabelText('Colour'), { target: { value: '#ff0000' } });
		await fireEvent.keyDown(window, { key: 'Enter' });
		expect(onCommit).toHaveBeenCalledWith({ 'line-color': 'rgba(255, 0, 0, 0.25)' });
	});
});

describe('the number helper (#51)', () => {
	const open = () => fireEvent.click(screen.getByRole('button', { name: 'line-width of contours, from its values' }));

	it('sets one number with the slider, recorded when it closes', async () => {
		const { onPreview, onCommit } = draw({ 'line-width': 2 });
		await open();
		const slider = screen.getByLabelText('Value') as HTMLInputElement;
		expect(slider.value).toBe('2');
		await fireEvent.input(slider, { target: { value: '3.5' } });
		expect(onPreview).toHaveBeenLastCalledWith({ 'line-width': 3.5 });
		expect(onCommit).not.toHaveBeenCalled();
		await fireEvent.pointerDown(document.body);
		expect(onCommit).toHaveBeenCalledTimes(1);
		expect(onCommit).toHaveBeenCalledWith({ 'line-width': 3.5 });
	});

	it('sets a curve over the zoom as an interpolate expression', async () => {
		const { onCommit } = draw({ 'line-width': 2 });
		await open();
		await fireEvent.click(screen.getByRole('tab', { name: 'Per zoom' }));
		await fireEvent.input(screen.getByLabelText('Value at stop 2'), { target: { value: '6' } });
		await fireEvent.keyDown(window, { key: 'Enter' });
		expect(onCommit).toHaveBeenCalledWith({ 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2, 14, 6] });
	});

	it('opens a curve it wrote on its stops', async () => {
		draw({ 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 5, 0.5, 12, 3] });
		await open();
		expect(screen.getByRole('tab', { name: 'Per zoom' }).getAttribute('aria-selected')).toBe('true');
		expect((screen.getByLabelText('Zoom of stop 2') as HTMLInputElement).value).toBe('12');
		expect((screen.getByLabelText('Base of the curve') as HTMLInputElement).value).toBe('1.5');
	});

	// The theme's width is a `case` by contour class: not a curve, and opening must not touch it.
	it('leaves an expression it did not write as it is', async () => {
		const { onPreview, onCommit } = draw();
		await open();
		expect(screen.getByText(/an expression this cannot show/)).toBeTruthy();
		await fireEvent.pointerDown(document.body);
		expect(onPreview).not.toHaveBeenCalled();
		expect(onCommit).not.toHaveBeenCalled();
		expect(field('line-width').value).toBe('["case",["get","major"],1.3,0.6]');
	});

	it('takes the map back on Escape', async () => {
		const { onPreview, onCommit } = draw({ 'line-width': 2 });
		await open();
		await fireEvent.input(screen.getByLabelText('Value'), { target: { value: '5' } });
		await fireEvent.keyDown(window, { key: 'Escape' });
		expect(onPreview).toHaveBeenLastCalledWith(null);
		expect(onCommit).not.toHaveBeenCalled();
	});
});
