// @vitest-environment jsdom

/**
 * What a node's rows know about each other (#36).
 *
 * A row is drawn from its own field and value. `dem_slope`'s `ramp` is the one whose meaning is in
 * the parameter beside it, and only the card has both.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { fireEvent } from '@testing-library/dom';
import NodeCard from './NodeCard.svelte';
import type { FieldInfo, OperationInfo, VplNode, VplProperty } from '../../ipc/commands';

afterEach(cleanup);

// jsdom has no `showModal`, and the dialog's own effect calls it.
HTMLDialogElement.prototype.showModal = vi.fn();
HTMLDialogElement.prototype.close = vi.fn();

const field = (name: string, control: FieldInfo['control']): FieldInfo => ({
	name,
	doc: '',
	required: false,
	sources: false,
	branches: false,
	maxSources: null,
	accepts: [],
	control,
	default: name === 'unit' ? 'degree' : 'default'
});

const DEM_SLOPE: OperationInfo = {
	name: 'dem_slope',
	kind: 'transform',
	summary: '',
	details: '',
	tiles: null,
	fields: [
		field('unit', { kind: 'choice', options: ['degree', 'percent'] }),
		field('ramp', { kind: 'ramp', presets: [{ name: 'default', stops: '0:000004,90:fcfdbf' }], quantity: 'slope' })
	]
};

/** `dem_slope key=value …`, with a span per property so the rows can be told apart. */
function slope(settings: Record<string, string>): VplNode {
	const properties = Object.entries(settings).map(([key, value], index) => {
		const span = { start: index * 10, end: index * 10 + 5 };
		return { key, keySpan: span, value: { kind: 'single', value, span }, span };
	}) as unknown as VplProperty[];
	const span = { start: 0, end: 9 };
	return { name: 'dem_slope', nameSpan: span, properties, sources: [], sourcesSpan: null, span };
}

async function openRamp(settings: Record<string, string>) {
	render(NodeCard, {
		node: slope(settings),
		path: [1],
		on: true,
		isHead: false,
		operations: [DEM_SLOPE],
		onToggle: vi.fn(),
		onCommit: vi.fn(),
		onRemove: vi.fn(),
		onSet: vi.fn(),
		onRemoveNode: vi.fn()
	});
	await fireEvent.click(screen.getByLabelText('Set ramp by slope'));
}

describe('the unit of a slope ramp', () => {
	it('is the one the node sets', async () => {
		await openRamp({ unit: 'percent', ramp: '0:000000,100:ffffff' });
		expect(screen.getByLabelText('Slope of stop 2, in percent')).toBeTruthy();
	});

	it('is the operation’s default when the node sets none', async () => {
		await openRamp({ ramp: '0:000000,30:ffffff' });
		expect(screen.getByLabelText('Slope of stop 2, in degrees')).toBeTruthy();
	});
});
