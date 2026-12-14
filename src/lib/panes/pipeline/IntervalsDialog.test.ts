// @vitest-environment jsdom

/** The contour lines' helper. As with `StepsDialog`, what matters is the text that goes in and comes out. */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { fireEvent } from '@testing-library/dom';
import IntervalsDialog from './IntervalsDialog.svelte';

afterEach(cleanup);

// jsdom has no `showModal`, and the dialog's own effect calls it.
HTMLDialogElement.prototype.showModal = vi.fn();
HTMLDialogElement.prototype.close = vi.fn();

const DEFAULT = '9:500/1000,12:100/500';
const open = (value: string, unit = 'meters') => {
	const onUse = vi.fn();
	render(IntervalsDialog, { value, fallback: DEFAULT, maxZoom: 30, unit, name: 'intervals', onUse, onClose: vi.fn() });
	return onUse;
};
const type = (label: string, value: string) => fireEvent.blur(screen.getByLabelText(label), { target: { value } });
const use = () => fireEvent.click(screen.getByText('Use'));
const zooms = () => screen.queryAllByLabelText(/^First zoom/).map((input) => (input as HTMLInputElement).value);

describe('the rows', () => {
	it('change the distance, the major lines and the zoom level', async () => {
		const onUse = open('12:100/500');
		await type('Distance between lines from zoom 12, in metres', '50');
		await type('Distance between major lines from zoom 12, in metres', '250/500');
		await type('First zoom of row 1', '11');
		await use();
		expect(onUse).toHaveBeenCalledWith('11:50/250/500');
	});

	it('can do without major lines', async () => {
		const onUse = open('12:100/500');
		await type('Distance between major lines from zoom 12, in metres', '');
		await use();
		expect(onUse).toHaveBeenCalledWith('12:100');
	});

	it('take nothing that is not a height, and put back what was there', async () => {
		const onUse = open('12:100/500');
		await type('Distance between lines from zoom 12, in metres', '0');
		await type('Distance between major lines from zoom 12, in metres', 'few');
		const major = screen.getByLabelText('Distance between major lines from zoom 12, in metres') as HTMLInputElement;
		expect(major.value).toBe('500');
		await use();
		expect(onUse).toHaveBeenCalledWith('12:100/500');
	});

	it('do not write what the operation refuses, and say why', async () => {
		open('12:100/500');
		await type('Distance between major lines from zoom 12, in metres', '250');
		expect(screen.getByRole('alert', { hidden: true }).textContent).toMatch('250 is not a multiple of 100');
		expect((screen.getByText('Use') as HTMLButtonElement).disabled).toBe(true);
	});
});

describe('an unset parameter', () => {
	// What it draws is the default, and writing that down would freeze today's.
	it('opens on the default, and stays unset when that is left alone', async () => {
		const onUse = open('');
		expect(zooms()).toEqual(['9', '12']);
		await use();
		expect(onUse).toHaveBeenCalledWith('');
	});

	it('is written once something is changed', async () => {
		const onUse = open('');
		await type('Distance between lines from zoom 12, in metres', '50');
		await use();
		expect(onUse).toHaveBeenCalledWith('9:500/1000,12:50/500');
	});

	// Upstream has no default in feet: it asks for the intervals.
	it('has no lines to open on in feet', async () => {
		const onUse = open('', 'feet');
		expect(zooms()).toEqual([]);
		await fireEvent.click(screen.getByText('+ zoom level'));
		expect(screen.getByLabelText('Distance between lines from zoom 10, in feet')).toBeTruthy();
		await use();
		expect(onUse).toHaveBeenCalledWith('10:100/500');
	});
});

it('keeps a default that was written down', async () => {
	const onUse = open(DEFAULT);
	await use();
	expect(onUse).toHaveBeenCalledWith(DEFAULT);
});

it('says so when the text is not intervals at all', () => {
	open('12:100,9:500');
	expect(screen.getByRole('alert', { hidden: true }).textContent).toMatch('cannot be read');
	expect(zooms()).toEqual([]);
});
