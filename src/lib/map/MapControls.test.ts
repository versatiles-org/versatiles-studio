// @vitest-environment jsdom

/**
 * The grid's level stepper (A5).
 *
 * **The number must never be the quiet part.** The grid was one level out for three of the four
 * source combinations and said nothing about it, which is the whole reason this control exists - so
 * what it draws is on screen, and being off the source's own level is marked rather than merely
 * different. See `requestedZoom` for where the default comes from.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import MapControls from './MapControls.svelte';

afterEach(cleanup);

function open(over: Record<string, unknown> = {}) {
	const onGridLevel = vi.fn();
	render(MapControls, {
		background: 'none',
		showGrid: true,
		gridLevel: 14,
		canReset: false,
		onBackground: () => {},
		onToggleGrid: () => {},
		onGridLevel,
		onReset: () => {},
		...over
	} as never);
	return { onGridLevel };
}

const level = () => screen.getByRole('button', { name: /^z\d+$/ });

const field = (name: string) => screen.getByRole('textbox', { name }) as HTMLInputElement;

/** The readout's three numbers. */
const numbers = () => ['Zoom', 'Longitude', 'Latitude'].map((name) => field(name).value);

/** Just enough of a MapLibre map for the zoom, the compass and the readout. */
function fakeMap(camera = { zoom: 12.34, bearing: 0, pitch: 0 }) {
	const handlers: Record<string, ((event?: unknown) => void)[]> = {};
	let centre = { lng: 13.400001234, lat: 52.520001234 };
	const map = {
		getZoom: () => camera.zoom,
		getMinZoom: () => -2,
		getMaxZoom: () => 22,
		jumpTo: vi.fn((to: { zoom?: number; center?: [number, number] }) => {
			camera.zoom = to.zoom ?? camera.zoom;
			if (to.center) centre = { lng: to.center[0], lat: to.center[1] };
			map.fire('move');
		}),
		getBearing: () => camera.bearing,
		getPitch: () => camera.pitch,
		getCenter: () => centre,
		zoomIn: vi.fn(),
		zoomOut: vi.fn(),
		resetNorthPitch: vi.fn(),
		on: (name: string, handler: (event?: unknown) => void) => (handlers[name] ??= []).push(handler),
		off: vi.fn(),
		fire: (name: string, event?: unknown) => handlers[name]?.forEach((handler) => handler(event))
	};
	return map;
}

describe('where am I looking', () => {
	// Set into the search strip beside the views: the other half of "where am I looking", and only
	// something to press when there is an extent to fit to.
	it('fits to the data, and only with something to fit', () => {
		open({ canReset: true });
		expect((screen.getByRole('button', { name: 'Fit to the data' }) as HTMLButtonElement).disabled).toBe(false);
		cleanup();
		open();
		expect((screen.getByRole('button', { name: 'Fit to the data' }) as HTMLButtonElement).disabled).toBe(true);
	});

	// The number a tile tool is asked most - which nothing on screen used to show.
	it('reads out the zoom and where the pointer is', () => {
		const map = fakeMap();
		open({ map });
		expect(numbers()).toEqual(['12.3', '13.40000', '52.52000']);

		map.fire('mousemove', { lngLat: { lng: -1, lat: 2 } });
		flushSync();
		expect(numbers()).toEqual(['12.3', '-1.00000', '2.00000']);
	});
});

// #57
describe('changing the location in the readout', () => {
	async function type(name: string, text: string, key?: string) {
		await fireEvent.focus(field(name));
		await fireEvent.input(field(name), { target: { value: text } });
		if (key) await fireEvent.keyDown(field(name), { key });
		await fireEvent.blur(field(name));
	}

	it('changes one number and leaves the others exactly as the map has them', async () => {
		const map = fakeMap();
		open({ map });
		await type('Zoom', '9,5');
		expect(map.jumpTo).toHaveBeenLastCalledWith({ zoom: 9.5 });
		await type('Longitude', '-70');
		expect(map.jumpTo).toHaveBeenLastCalledWith({ center: [-70, 52.520001234] });
		await type('Latitude', '10');
		expect(map.jumpTo).toHaveBeenLastCalledWith({ center: [-70, 10] });
		expect(numbers()).toEqual(['9.5', '-70.00000', '10.00000']);
	});

	it('limits a number to what the map allows', async () => {
		const map = fakeMap();
		open({ map });
		await type('Zoom', '99');
		await type('Longitude', '-500');
		await type('Latitude', '90');
		expect(numbers()).toEqual(['22.0', '-180.00000', '85.05113']);
	});

	it('moves nothing for a field only looked at, for Escape, or for what is no number', async () => {
		const map = fakeMap();
		open({ map });
		await fireEvent.focus(field('Latitude'));
		await fireEvent.blur(field('Latitude'));
		await type('Zoom', '3', 'Escape');
		await type('Longitude', 'Berlin');
		expect(map.jumpTo).not.toHaveBeenCalled();
		expect(numbers()).toEqual(['12.3', '13.40000', '52.52000']);
	});

	it('steps with the arrow keys, from the exact number, and Escape goes back to it', async () => {
		const map = fakeMap();
		open({ map });
		const latitude = field('Latitude');
		latitude.focus();
		await fireEvent.keyDown(latitude, { key: 'ArrowUp' });
		expect(map.getCenter().lat).toBeCloseTo(52.521001234, 9);
		await fireEvent.keyDown(latitude, { key: 'ArrowDown', shiftKey: true });
		expect(map.getCenter().lat).toBeCloseTo(52.511001234, 9);
		await fireEvent.keyDown(latitude, { key: 'Escape' });
		expect(map.getCenter()).toEqual({ lng: 13.400001234, lat: 52.520001234 });
		expect(document.activeElement).not.toBe(latitude);
	});

	it('stays on the centre while a field is open, and keeps its keys to itself', async () => {
		const map = fakeMap();
		open({ map });
		map.fire('mousemove', { lngLat: { lng: 1, lat: 2 } });
		await fireEvent.focus(field('Zoom'));
		expect(numbers()).toEqual(['12.3', '13.40000', '52.52000']);

		const outside = vi.fn();
		window.addEventListener('keydown', outside);
		await fireEvent.keyDown(field('Zoom'), { key: '-' });
		window.removeEventListener('keydown', outside);
		expect(outside).not.toHaveBeenCalled();

		await fireEvent.blur(field('Zoom'));
		expect(numbers()).toEqual(['12.3', '1.00000', '2.00000']);
	});
});

describe('copying the location', () => {
	const button = () => screen.getByRole('button', { name: 'Copy the map location' });
	const note = () => {
		const tooltip = document.getElementById('copy-location-note')!;
		return tooltip.hidden ? null : tooltip.textContent?.replace(/\s+/g, ' ').trim();
	};

	function clipboard(writeText: () => Promise<void>) {
		const spy = vi.fn(writeText);
		vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: spy } });
		return spy;
	}
	afterEach(() => vi.unstubAllGlobals());

	// The pointer's coordinate does not belong to the zoom, and is not where the map is.
	it('copies the centre rather than the pointer, and says what before it does', async () => {
		const writeText = clipboard(() => Promise.resolve());
		const map = fakeMap();
		open({ map });
		map.fire('mousemove', { lngLat: { lng: 1, lat: 2 } });
		expect(note()).toBeNull();

		await fireEvent.pointerEnter(button());
		expect(note()).toBe('Copy the map centre and zoom 12.3/13.40000/52.52000');

		await fireEvent.click(button());
		expect(writeText).toHaveBeenCalledWith('12.3/13.40000/52.52000');
		await waitFor(() => expect(note()).toContain('Copied'));

		await fireEvent.pointerLeave(button());
		expect(note()).toBeNull();
	});

	it('selects the text when the clipboard is refused, until the map moves', async () => {
		clipboard(() => Promise.reject(new Error('refused')));
		const map = fakeMap();
		open({ map });
		await fireEvent.pointerEnter(button());
		await fireEvent.click(button());
		await waitFor(() => expect(window.getSelection()?.toString()).toBe('12.3/13.40000/52.52000'));

		await fireEvent.pointerLeave(button());
		expect(note()).toContain('Selected');
		map.fire('move');
		flushSync();
		expect(note()).toBeNull();
	});
});

describe('the camera', () => {
	it('zooms and points north through the map', () => {
		const map = fakeMap();
		open({ map });
		screen.getByRole('button', { name: 'Zoom in' }).click();
		screen.getByRole('button', { name: 'Zoom out' }).click();
		screen.getByRole('button', { name: 'Reset bearing and pitch' }).click();
		expect([
			map.zoomIn.mock.calls.length,
			map.zoomOut.mock.calls.length,
			map.resetNorthPitch.mock.calls.length
		]).toEqual([1, 1, 1]);
	});

	it('has nothing to press before the map exists', () => {
		open();
		expect((screen.getByRole('button', { name: 'Zoom in' }) as HTMLButtonElement).disabled).toBe(true);
	});

	// A reading as well as a button: marked while the map is turned or tilted, quiet when it is not.
	it('marks the compass while the map is turned', () => {
		open({ map: fakeMap({ zoom: 3, bearing: 30, pitch: 0 }) });
		expect(screen.getByRole('button', { name: 'Reset bearing and pitch' }).classList.contains('turned')).toBe(true);
		cleanup();
		open({ map: fakeMap() });
		expect(screen.getByRole('button', { name: 'Reset bearing and pitch' }).classList.contains('turned')).toBe(false);
	});
});

describe('the grid button', () => {
	it('says whether the grid is on, and switches it', () => {
		const onToggleGrid = vi.fn();
		open({ showGrid: false, onToggleGrid });
		const grid = screen.getByRole('button', { name: 'Tile grid' });
		expect(grid.getAttribute('aria-pressed')).toBe('false');
		grid.click();
		expect(onToggleGrid).toHaveBeenCalledTimes(1);
	});
});

/**
 * The background picker was a native `<select>`, which on macOS opens a popup obeying none of the
 * map's chrome. It is the saved views' own `Dropdown` now, so what is asserted here is that it
 * behaves like one: closed until asked, reports the current choice, and shuts on choosing.
 */
describe('the background picker', () => {
	const toggle = () => screen.getByRole('button', { name: 'Background map' });

	// An icon in the column now, so the choice is reported where a pointer looks for it.
	it('says which background is on rather than only what it opens', () => {
		open({ background: 'colorful' });
		expect(toggle().title).toContain('Colorful');
	});

	it('opens a panel of the choices, each with a swatch of its colours', () => {
		open();
		expect(screen.queryByRole('group', { name: 'Background map' })).toBeNull();
		toggle().click();
		flushSync();
		const panel = screen.getByRole('group', { name: 'Background map' });
		expect(panel.querySelectorAll('.swatch').length).toBe(11);
		expect(panel.querySelectorAll('.swatch.none').length).toBe(1);
	});

	it('chooses one and closes', () => {
		const onBackground = vi.fn();
		open({ showGrid: false, onBackground });
		toggle().click();
		flushSync();

		screen.getByRole('button', { name: /Colorful dark/ }).click();
		flushSync();

		expect(onBackground).toHaveBeenCalledWith('colorful-dark');
		expect(screen.queryByRole('group', { name: 'Background map' })).toBeNull();
	});
	// Left open on change: flipping it is how you compare.
	it('switches the background’s labels, and stays open', () => {
		const onBackgroundLabels = vi.fn();
		open({ background: 'positrino', onBackgroundLabels });
		toggle().click();
		flushSync();

		const labels = screen.getByRole('checkbox', { name: 'Labels' }) as HTMLInputElement;
		expect(labels.checked).toBe(true);
		labels.click();
		flushSync();

		expect(onBackgroundLabels).toHaveBeenCalledWith(false);
		expect(screen.getByRole('group', { name: 'Background map' })).toBeTruthy();
	});

	it('has no labels to switch on imagery only, or with no background', () => {
		open({ background: 'satellite-plain' });
		toggle().click();
		flushSync();
		expect((screen.getByRole('checkbox', { name: 'Labels' }) as HTMLInputElement).disabled).toBe(true);
	});
});

describe('the grid colour', () => {
	// The window's theme says nothing about the tiles: white lines vanished over a white map.
	it('switches between a dark and a light grid', () => {
		const onGridTone = vi.fn();
		open({ gridTone: 'dark', onGridTone });
		const tone = screen.getByRole('button', { name: 'Light grid' });
		expect(tone.getAttribute('aria-pressed')).toBe('false');
		tone.click();
		expect(onGridTone).toHaveBeenCalledWith('light');
		cleanup();
		open({ gridTone: 'light', onGridTone });
		expect(screen.getByRole('button', { name: 'Light grid' }).getAttribute('aria-pressed')).toBe('true');
		screen.getByRole('button', { name: 'Light grid' }).click();
		expect(onGridTone).toHaveBeenLastCalledWith('dark');
	});
});

describe('the grid level stepper', () => {
	// Off, the cluster is one button doing one thing - which is what it was before this existed.
	it('is not there while the grid is off', () => {
		open({ showGrid: false });
		expect(screen.queryByRole('group', { name: 'Grid level and colour' })).toBeNull();
	});

	it('shows the level the grid is drawing', () => {
		open({ gridLevel: 15 });
		expect(level().textContent?.trim()).toBe('z15');
	});

	it('walks a level in and out', () => {
		const { onGridLevel } = open();
		screen.getByTitle('One level in').click();
		screen.getByTitle('One level out').click();
		expect(onGridLevel.mock.calls).toEqual([[1], [-1]]);
	});

	// The number is the readout and the way back, rather than a fourth button in the corner.
	it('puts the level back when the number is pressed', () => {
		const { onGridLevel } = open({ gridNudged: true });
		level().click();
		expect(onGridLevel).toHaveBeenCalledWith(0);
	});

	it('marks a level that is off the one being requested', () => {
		open({ gridNudged: true });
		expect(level().classList.contains('nudged')).toBe(true);
		expect(level().title).toMatch(/back/i);
	});

	it('leaves the source’s own level unmarked', () => {
		open();
		expect(level().classList.contains('nudged')).toBe(false);
	});

	// There is nothing above z0, and a control that offers it would draw a grid of one tile that is
	// not the one being asked for.
	it('cannot walk out past the top of the pyramid', () => {
		open({ gridLevel: 0 });
		expect((screen.getByTitle('One level out') as HTMLButtonElement).disabled).toBe(true);
	});
});

describe('the heat map button', () => {
	it('is not there without a source that could have one', () => {
		open({ heat: null });
		expect(screen.queryByRole('button', { name: 'Heat map' })).toBeNull();
	});

	it('switches the heat map, and while it is on walks its detail level within the source', () => {
		const onToggleHeat = vi.fn();
		const onHeatLevel = vi.fn();
		open({ heat: { on: true, level: 14, min: 0, max: 14 }, onToggleHeat, onHeatLevel });
		const button = screen.getByRole('button', { name: 'Heat map' });
		expect(button.getAttribute('aria-pressed')).toBe('true');
		const stepper = screen.getByRole('group', { name: 'Heat map detail level' });
		expect(stepper.textContent).toContain('z14');
		const [out, into] = stepper.querySelectorAll('button');
		expect(into.disabled).toBe(true);
		out.click();
		expect(onHeatLevel).toHaveBeenCalledWith(-1);
		button.click();
		expect(onToggleHeat).toHaveBeenCalledOnce();
	});

	// Zoomed out, the squares cannot go as deep as the source: the step in is off, and says why.
	it('says to zoom in when the zoom is what stops it going deeper', () => {
		open({ heat: { on: true, level: 15, min: 0, max: 15, deepest: 18 } });
		const stepper = screen.getByRole('group', { name: 'Heat map detail level' });
		expect(stepper.textContent).toContain('z15');
		const into = stepper.querySelectorAll('button')[1];
		expect(into.disabled).toBe(true);
		expect(into.title).toBe('Zoom in for squares of a deeper level');
	});

	it('hides its stepper while it is off', () => {
		open({ heat: { on: false, level: 14, min: 0, max: 14 } });
		expect(screen.queryByRole('group', { name: 'Heat map detail level' })).toBeNull();
	});
});
