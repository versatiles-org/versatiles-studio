// @vitest-environment jsdom

/**
 * Typing a crop, which is typing six numbers one after another.
 *
 * On the way to every one of them there is another number, and the core refuses a box whose edges are
 * the wrong way round - so what matters is when the form sends one, and what it keeps when it is refused.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { fireEvent } from '@testing-library/dom';
import CropSection from './CropSection.svelte';
import type { Bounds } from '../../ipc/commands';

afterEach(cleanup);

const NONE: Bounds = { bbox: null, minZoom: null, maxZoom: null };

async function open(crop: Bounds = NONE) {
	const onChange = vi.fn();
	const props = { graph: 1, crop, drawing: false, onChange, onDraw: () => {}, onUseView: () => {} };
	const { rerender } = render(CropSection, props);
	await fireEvent.click(screen.getByRole('button', { name: /Crop/ }));
	return { onChange, rerender };
}

const box = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

/** Every key of a value, and then on to the next field. */
async function type(label: string, value: string) {
	for (let end = 1; end <= value.length; end++)
		await fireEvent.input(box(label), { target: { value: value.slice(0, end) } });
	await fireEvent.change(box(label));
}

describe('typing a crop', () => {
	it('sends the box once its last edge is typed, and not on the way there', async () => {
		const { onChange } = await open();
		await type('W', '13');
		await type('S', '52');
		await type('E', '14');
		expect(onChange).not.toHaveBeenCalled();
		await type('N', '53');
		expect(onChange.mock.calls).toEqual([[{ bbox: [13, 52, 14, 53], minZoom: null, maxZoom: null }]]);
	});

	it('keeps what was typed when the core refuses it, for correcting', async () => {
		await open();
		for (const [label, value] of Object.entries({ W: '13', S: '52', E: '14', N: '5' })) await type(label, value);
		// Refused: the crop stays what it was, and no new one arrives.
		expect(['W', 'S', 'E', 'N'].map((label) => box(label).value)).toEqual(['13', '52', '14', '5']);
	});

	it('shows a crop that arrives from the map over what was half typed', async () => {
		const { rerender } = await open();
		await type('W', '13');
		await rerender({ crop: { bbox: [1, 2, 3, 4], minZoom: null, maxZoom: null } });
		expect(box('W').value).toBe('1');
		expect(box('N').value).toBe('4');
	});

	it('does not carry what was half typed over to another source', async () => {
		const { rerender } = await open();
		await type('W', '13');
		await rerender({ graph: 2 });
		expect(box('W').value).toBe('');
	});
});
