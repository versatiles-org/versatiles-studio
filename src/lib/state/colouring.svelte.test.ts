import { beforeEach, expect, it, vi } from 'vitest';

const paint = vi.hoisted(() => ({ commitPaint: vi.fn(async () => {}), cancelPaint: vi.fn() }));
vi.mock('./style.svelte', () => ({ style: paint }));

const { colouring } = await import('./colouring.svelte');

const swatch = () => ({ focus: vi.fn() }) as unknown as HTMLElement & { focus: ReturnType<typeof vi.fn> };
const layer = (name: string, trigger = swatch()) => ({ graph: 1, source: 'cells', layer: name, trigger });

beforeEach(() => {
	colouring.cancel();
	vi.clearAllMocks();
});

it('opens on a layer, and closes when its swatch is pressed again', async () => {
	await colouring.toggle(layer('grid'));
	expect(colouring.holds('cells', 'grid')).toBe(true);
	await colouring.toggle(layer('grid'));
	expect(colouring.target).toBeNull();
});

// It is what the map shows, and undo takes it back.
it('keeps what was chosen for one layer when another is opened', async () => {
	await colouring.toggle(layer('grid'));
	paint.commitPaint.mockClear();
	await colouring.toggle(layer('roads'));
	expect(paint.commitPaint).toHaveBeenCalledOnce();
	expect(paint.cancelPaint).not.toHaveBeenCalled();
	expect(colouring.holds('cells', 'roads')).toBe(true);
});

it('gives the focus back to the swatch, kept or cancelled', async () => {
	for (const end of [() => colouring.done(), () => colouring.cancel()]) {
		const trigger = swatch();
		await colouring.toggle(layer('grid', trigger));
		await end();
		expect(colouring.target).toBeNull();
		expect(trigger.focus).toHaveBeenCalledOnce();
	}
	expect(paint.cancelPaint).toHaveBeenCalledOnce();
});

// Saving ends the choosing whether or not there is any.
it('has nothing to keep while it is closed', async () => {
	await colouring.done();
	expect(paint.commitPaint).not.toHaveBeenCalled();
});
