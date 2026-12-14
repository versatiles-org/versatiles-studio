// @vitest-environment jsdom

/**
 * The colour panel: what it opens on, and what each control puts on the map.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import ColourPanel from './ColourPanel.svelte';
import { tally, toExpression, valuesOf, type ByValue } from './by-value';

afterEach(cleanup);

/** Ten cells, most of them small and one large. */
const CELLS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 1000].map((population) => ({ population, area: 1 }));

function open(over: Record<string, unknown> = {}) {
	const on = { onChoose: vi.fn(), onRead: vi.fn(), onDone: vi.fn(), onCancel: vi.fn() };
	const { rerender } = render(ColourPanel, {
		layer: 'derived:grid',
		colour: 'hsl(120, 70%, 45%)',
		byValue: true,
		features: CELLS,
		...on,
		...over
	});
	return { ...on, rerender, last: () => on.onChoose.mock.lastCall?.[0] as ByValue };
}

const tab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const lit = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed') === 'true';

describe('one colour', () => {
	// The derived style writes `hsl(…)`, which a colour well shows as black.
	it('opens on the colour the layer has, and changes nothing by opening', () => {
		const { onChoose } = open();
		expect(screen.getByLabelText<HTMLInputElement>('Colour').value).toBe('#22c322');
		expect(onChoose).not.toHaveBeenCalled();
	});

	it('puts a colour on the map as it is picked', async () => {
		const { last } = open();
		await fireEvent.input(screen.getByLabelText('Colour'), { target: { value: '#ff0000' } });
		expect(last()).toBe('#ff0000');
	});

	it('is all there is for a layer that cannot be coloured by a value', () => {
		open({ byValue: false });
		expect(screen.queryByRole('tab')).toBeNull();
		expect(screen.getByLabelText('Colour')).toBeTruthy();
	});
});

describe('by a value', () => {
	it('starts with five classes of as many features each', async () => {
		const { last } = open();
		await tab('By a value');
		expect(last()).toMatchObject({ field: 'population', smooth: false, missing: 'transparent' });
		expect(tally(valuesOf(CELLS, 'population'), last().stops)).toEqual([2, 2, 2, 2, 2]);
		expect([lit('Classes'), lit('Equal counts')]).toEqual([true, true]);
	});

	// The four combinations, the point of there being two controls: a gradient over skewed data is only
	// readable when its colours are spaced by counts.
	it('takes smooth or classes, each with either spacing', async () => {
		const { last } = open();
		await tab('By a value');
		await press('Smooth');
		expect(last().smooth).toBe(true);
		expect(last().stops).toEqual([1, 3, 6, 8, 1000]);
		await press('Equal steps');
		expect(last().stops).toEqual([1, 250, 500, 750, 1000]);
		expect(last().smooth).toBe(true);
		await press('Classes');
		expect(last().smooth).toBe(false);
		expect(lit('Equal steps')).toBe(true);
	});

	it('takes another gradient, the other way round, and another number of classes', async () => {
		const { last } = open();
		await tab('By a value');
		const first = last().colours;
		await fireEvent.click(screen.getByLabelText('Reverse'));
		expect(last().colours).toEqual([...first].reverse());
		await fireEvent.change(screen.getByRole('combobox', { name: 'Colours' }), { target: { value: 'greys' } });
		expect(last().colours[0]).toBe('#ffffff');
		await fireEvent.change(screen.getByLabelText('Number of colours'), { target: { value: '3' } });
		expect(last().colours).toEqual(['#ffffff', '#808080', '#000000']);
		expect(last().stops).toHaveLength(3);
	});

	it('gives features without the value a colour when asked to', async () => {
		const { last } = open();
		await tab('By a value');
		await fireEvent.change(screen.getByLabelText('Features without a value'), { target: { value: 'drawn' } });
		expect(last().missing).toBe('#808080');
	});

	it('moves a boundary, and says that the spacing is neither of the two now', async () => {
		const { last } = open();
		await tab('By a value');
		await fireEvent.change(screen.getByLabelText('Start of class 2'), { target: { value: '100' } });
		// Sorted, so it is the start of whichever class it now begins.
		expect(last().stops).toEqual([1, 5, 7, 9, 100]);
		expect([lit('Equal counts'), lit('Equal steps'), lit('By hand')]).toEqual([false, false, true]);
	});

	// MapLibre refuses two stops at one value, and with them the whole style.
	it('does not take a boundary that is there already, or none', async () => {
		const { onChoose } = open();
		await tab('By a value');
		const before = onChoose.mock.calls.length;
		const second = screen.getByLabelText<HTMLInputElement>('Start of class 2');
		for (const value of ['5', '']) {
			await fireEvent.change(second, { target: { value } });
			expect(second.value).toBe('3');
		}
		expect(onChoose.mock.calls).toHaveLength(before);
	});

	it('says why there is nothing to choose', async () => {
		for (const [features, says] of [
			[[], /Nothing of this layer is in view/],
			[[{ name: 'a' }], /no property that is a number/],
			[[{ n: 4 }, { n: 4 }], /Every value in view is the same/]
		] as const) {
			const { onChoose } = open({ features, nothing: 'Nothing of this layer is in view. Move the map.' });
			await tab('By a value');
			expect(screen.getByRole('alert').textContent).toMatch(says);
			expect(onChoose).not.toHaveBeenCalled();
			expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Done' }).disabled).toBe(true);
			cleanup();
		}
	});
});

describe('boundaries set by hand', () => {
	const type = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });

	async function byHand(over: Record<string, unknown> = {}) {
		const opened = open(over);
		await tab('By a value');
		await type('Start of class 5', '500');
		expect(opened.last().stops).toEqual([1, 3, 5, 7, 500]);
		return opened;
	}

	// What somebody typed was worked out anew, and gone, as soon as they looked at it as a gradient.
	it('stay the same in classes and smooth', async () => {
		const { last } = await byHand();
		await press('Smooth');
		expect(last()).toMatchObject({ smooth: true, stops: [1, 3, 5, 7, 500] });
		await press('Classes');
		expect(last()).toMatchObject({ smooth: false, stops: [1, 3, 5, 7, 500] });
		expect(lit('By hand')).toBe(true);
	});

	it('can be the ones Studio found, kept', async () => {
		const { onChoose, last } = open();
		await tab('By a value');
		const before = onChoose.mock.calls.length;
		await press('By hand');
		expect(onChoose.mock.calls).toHaveLength(before);
		await press('Smooth');
		expect(last().stops).toEqual([1, 3, 5, 7, 9]);
		await press('Equal counts');
		expect(last().stops).toEqual([1, 3, 6, 8, 1000]);
	});

	it('are split and merged one at a time', async () => {
		const { last } = await byHand();
		await type('Number of colours', '6');
		expect(last().stops).toEqual([1, 3, 5, 7, 8, 500]);
		expect(last().colours).toHaveLength(6);
		await type('Number of colours', '4');
		expect(last().stops).toHaveLength(4);
		expect(last().stops).toEqual([...last().stops].sort((a, b) => a - b));
		expect(screen.getByLabelText<HTMLInputElement>('Number of colours').value).toBe('4');
	});

	// Past the number that was meant by one press, and back: nothing that was typed may be gone.
	it('are the same after one more and one less, or one less and one more', async () => {
		const { last } = await byHand();
		for (const there of ['6', '4', '9']) {
			await type('Number of colours', there);
			expect(last().stops).toHaveLength(Number(there));
			await type('Number of colours', '5');
			expect(last().stops).toEqual([1, 3, 5, 7, 500]);
		}
	});

	it('are put aside for another property, and there again on the way back', async () => {
		const features = CELLS.map((cell, index) => ({ ...cell, area: index * 10 }));
		const { last } = await byHand({ features });
		const value = screen.getByRole('combobox', { name: 'Value' });
		await fireEvent.change(value, { target: { value: 'area' } });
		expect(last()).toMatchObject({ field: 'area', stops: [0, 20, 40, 60, 80] });
		expect(lit('Equal counts')).toBe(true);
		await fireEvent.change(value, { target: { value: 'population' } });
		expect(last()).toMatchObject({ field: 'population', stops: [1, 3, 5, 7, 500] });
		expect(lit('By hand')).toBe(true);
	});
});

describe('colours of one’s own', () => {
	const VIRIDIS = ['#440154', '#3b528b', '#21918c', '#5ec962', '#fde725'];
	const colour = (index: number, value: string) =>
		fireEvent.input(screen.getByLabelText(`Colour of class ${index}`), { target: { value } });
	const gradient = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Colours' });

	it('change one and keep the others', async () => {
		const { last } = open();
		await tab('By a value');
		await colour(3, '#ff0000');
		expect(last().colours).toEqual(['#440154', '#3b528b', '#ff0000', '#5ec962', '#fde725']);
		expect(gradient().selectedOptions[0].textContent).toBe('Own colours');
	});

	it('stay through every other control', async () => {
		const { last } = open();
		await tab('By a value');
		await colour(3, '#ff0000');
		const mine = last().colours;
		await press('Smooth');
		await press('Equal steps');
		await fireEvent.change(screen.getByLabelText('Value of colour 2'), { target: { value: '20' } });
		expect(last().colours).toEqual(mine);
	});

	it('are turned round, and changed where they are then', async () => {
		const { last } = open();
		await tab('By a value');
		await fireEvent.click(screen.getByLabelText('Reverse'));
		await colour(1, '#ff0000');
		expect(last().colours).toEqual(['#ff0000', ...[...VIRIDIS].reverse().slice(1)]);
		await fireEvent.click(screen.getByLabelText('Reverse'));
		expect(last().colours).toEqual([...VIRIDIS.slice(0, 4), '#ff0000']);
	});

	it('keep the ones there are when there is one more', async () => {
		const { last } = open();
		await tab('By a value');
		await colour(3, '#ff0000');
		const mine = last().colours;
		for (const first of ['Equal counts', 'By hand']) {
			await press(first);
			await fireEvent.change(screen.getByLabelText('Number of colours'), { target: { value: '6' } });
			expect(last().colours).toHaveLength(6);
			expect(last().colours).toEqual(expect.arrayContaining(mine));
			await fireEvent.change(screen.getByLabelText('Number of colours'), { target: { value: '5' } });
			expect(last().colours).toEqual(mine);
		}
	});

	it('are there to go back to after a gradient was tried', async () => {
		const { last } = open();
		await tab('By a value');
		await colour(3, '#ff0000');
		const mine = last().colours;
		await fireEvent.change(gradient(), { target: { value: 'blues' } });
		expect(last().colours).not.toContain('#ff0000');
		await fireEvent.change(gradient(), { target: { value: '' } });
		expect(last().colours).toEqual(mine);
	});

	// Values that make two classes of five have no use for the other three - until others are read.
	it('are not lost to values that make fewer classes', async () => {
		const features = CELLS.map((cell, index) => ({ ...cell, area: index < 9 ? 0 : 1 }));
		const { last } = open({ features });
		await tab('By a value');
		await colour(3, '#ff0000');
		const mine = last().colours;
		const value = screen.getByRole('combobox', { name: 'Value' });
		await fireEvent.change(value, { target: { value: 'area' } });
		await fireEvent.change(value, { target: { value: 'population' } });
		expect(last().colours).toEqual(mine);
	});
});

describe('what the numbers are and where they come from', () => {
	it('heads them for each type', async () => {
		open();
		await tab('By a value');
		expect(screen.getByText('from')).toBeTruthy();
		await press('Smooth');
		expect(screen.getByText('exactly at')).toBeTruthy();
	});

	it('lists the properties that are no number, not to be chosen', async () => {
		open({ features: CELLS.map((cell) => ({ ...cell, name: 'a' })) });
		await tab('By a value');
		expect(screen.getByRole<HTMLOptionElement>('option', { name: 'name (text)' }).disabled).toBe(true);
	});

	// How a table looks that was joined on the wrong column.
	it('says so when most features have no value', async () => {
		open({ features: [...CELLS, ...Array.from({ length: 20 }, () => ({ area: 1 }))] });
		await tab('By a value');
		expect(screen.getByText(/Of the 30 features in view, 20 have no value/)).toBeTruthy();
	});

	it('takes numbers that say there is no value, and nothing else', async () => {
		const { last } = open({ features: [{ population: -999 }, ...CELLS] });
		await tab('By a value');
		expect(last().stops[0]).toBe(-999);
		const field = screen.getByLabelText<HTMLInputElement>('Also no value');
		await fireEvent.change(field, { target: { value: '-999; 1000' } });
		expect(last()).toMatchObject({ except: [-999, 1000] });
		expect(last().stops[0]).toBe(1);
		expect(field.value).toBe('-999, 1000');
		await fireEvent.change(field, { target: { value: 'none' } });
		expect(field.value).toBe('-999, 1000');
		await fireEvent.change(field, { target: { value: '' } });
		expect(last()).not.toHaveProperty('except');
	});
});

describe('reading again', () => {
	// The boundaries went with the features, and Done could not be pressed.
	it('keeps the classes when the map has moved away from the layer', async () => {
		const { rerender, last } = open();
		await tab('By a value');
		const before = last().stops;
		await press('read again');
		await rerender({ features: [] });
		expect(last().stops).toEqual(before);
		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Done' }).disabled).toBe(false);
	});

	const OTHERS = CELLS.map(({ population }) => ({ population: population * 10 }));

	it('works the boundaries out anew', async () => {
		const { onRead, rerender, last } = open();
		await tab('By a value');
		await press('read again');
		expect(onRead).toHaveBeenCalledOnce();
		await rerender({ features: OTHERS });
		expect(last().stops).toEqual([10, 30, 50, 70, 90]);
	});

	it('leaves boundaries set by hand, and counts by them', async () => {
		const { rerender, onChoose } = open();
		await tab('By a value');
		await fireEvent.change(screen.getByLabelText('Start of class 5'), { target: { value: '500' } });
		const before = onChoose.mock.calls.length;
		await press('read again');
		await rerender({ features: OTHERS });
		expect(onChoose.mock.calls).toHaveLength(before);
		expect(screen.getAllByTitle('Features in view').map((each) => each.textContent)).toEqual(['0', '0', '0', '9', '1']);
	});
});

describe('opening a choropleth again', () => {
	const written = (over: Partial<ByValue> = {}) =>
		toExpression({
			field: 'population',
			smooth: false,
			stops: [1, 3, 5, 7, 9],
			colours: ['#440154', '#3b528b', '#21918c', '#5ec962', '#fde725'],
			missing: 'transparent',
			...over
		});

	it('shows what it is, without touching it', () => {
		const { onChoose } = open({ colour: written({ missing: '#123456' }) });
		expect(screen.getByRole('tab', { name: 'By a value' }).getAttribute('aria-selected')).toBe('true');
		expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Colours' }).value).toBe('viridis');
		expect(screen.getByLabelText<HTMLInputElement>('Colour of features without a value').value).toBe('#123456');
		expect(lit('Equal counts')).toBe(true);
		expect(onChoose).not.toHaveBeenCalled();
	});

	it('keeps boundaries and colours that are nobody’s default', async () => {
		const { last } = open({ colour: written({ stops: [1, 4, 50], colours: ['#111111', '#222222', '#333333'] }) });
		expect([lit('Equal counts'), lit('Equal steps'), lit('By hand')]).toEqual([false, false, true]);
		await fireEvent.click(screen.getByLabelText('Reverse'));
		expect(last().stops).toEqual([1, 4, 50]);
		expect(last().colours).toEqual(['#333333', '#222222', '#111111']);
	});

	// The map may look at another part of the world by then.
	it('opens with none of its features in view', () => {
		open({ colour: written(), features: [] });
		expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Value' }).value).toBe('population');
		expect(screen.getByLabelText<HTMLInputElement>('Start of class 2').value).toBe('3');
		// They would be worked out from nothing, and the ones it has would be gone.
		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Equal steps' }).disabled).toBe(true);
		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Smooth' }).disabled).toBe(false);
		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Done' }).disabled).toBe(false);
	});
});

it('ends with Done, or with Cancel and Escape', async () => {
	const { onDone, onCancel } = open();
	await press('Done');
	expect(onDone).toHaveBeenCalledOnce();
	await press('Cancel');
	await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
	expect(onCancel).toHaveBeenCalledTimes(2);
});
