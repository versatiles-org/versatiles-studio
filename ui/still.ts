/**
 * The invariant "nothing moves" (`docs/ui.md`), as something a test can ask.
 *
 * Remembers where every visible control and text of the page is, does something, and says which of
 * those still there are somewhere else. **On every frame while it happens**, not only at the end: a
 * line that appears for the length of a request and goes again moves the page twice, and a picture
 * before and after would show neither.
 */

import { expect, type Locator, type Page } from '@playwright/test';

declare global {
	interface Window {
		__still?: { running: boolean; moved: Map<Element, string> };
	}
}

/** How long to keep watching once the action is over, for what it set off. */
const SETTLE = 250;
/** The same for one of many, where a sweep would otherwise take minutes: a few frames. */
const BRIEF = 80;

/** How many of the things that moved a failure names. */
const SHOWN = 12;

function watch(except?: string): void {
	const name = (element: Element) =>
		(element.getAttribute('aria-label') ?? element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
	const visible = (element: Element) =>
		element.isConnected && element.checkVisibility({ visibilityProperty: true, opacityProperty: true });

	const before = new Map<Element, DOMRect>();
	for (const element of document.querySelectorAll('body *')) {
		// The map's own content moves with the map, and the inside of a glyph with the glyph.
		if (element.closest('.maplibregl-map, svg, option') || (except && element.closest(except))) continue;
		const text = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
		if (!text && !element.matches('button, input, select, textarea, dialog')) continue;
		if (!visible(element)) continue;
		const box = element.getBoundingClientRect();
		if (box.width > 0 && box.height > 0) before.set(element, box);
	}

	/**
	 * How far something went along one axis: the least of its two edges and its middle, so a text that
	 * changed its words is still where it was if it hangs on its left, its right or its centre.
	 */
	const along = (from: number, to: number, size: number, sizeNow: number) =>
		[to - from, to + sizeNow - from - size, to + sizeNow / 2 - from - size / 2].reduce((least, next) =>
			Math.abs(next) < Math.abs(least) ? next : least
		);

	const state = (window.__still = { running: true, moved: new Map<Element, string>() });
	const look = () => {
		for (const [element, from] of before) {
			if (state.moved.has(element) || !visible(element)) continue;
			const to = element.getBoundingClientRect();
			const dx = along(from.x, to.x, from.width, to.width);
			const dy = along(from.y, to.y, from.height, to.height);
			// A dialog is centred, so one that grows keeps its middle: its size is what must hold.
			const [wider, taller] = element.matches('dialog') ? [to.width - from.width, to.height - from.height] : [0, 0];
			if ([dx, dy, wider, taller].every((distance) => Math.abs(distance) < 1)) continue;
			const how = `by ${Math.round(dx)}, ${Math.round(dy)}${wider || taller ? `, resized by ${Math.round(wider)}, ${Math.round(taller)}` : ''}`;
			state.moved.set(element, `${element.tagName.toLowerCase()} “${name(element)}” ${how}`);
		}
		if (state.running) requestAnimationFrame(look);
	};
	requestAnimationFrame(look);
}

export interface Watching {
	/** How long to keep looking once the action is over. */
	settle?: number;
	/**
	 * What may move, as a selector: the rows of a list that now holds something else. Say why beside
	 * it - the list itself, and everything round it, still may not.
	 */
	except?: string;
}

/** What `action` moves, one line for each control or text. Empty when everything stayed put. */
export async function moves(
	page: Page,
	action: () => Promise<unknown>,
	{ settle = SETTLE, except }: Watching = {}
): Promise<string[]> {
	await page.evaluate(watch, except);
	await action();
	await page.waitForTimeout(settle);
	return page.evaluate(() => {
		const state = window.__still!;
		state.running = false;
		return [...state.moved.values()];
	});
}

/** Fails, naming what moved, unless `action` leaves everything on the page where it was. */
export async function still(
	page: Page,
	what: string,
	action: () => Promise<unknown>,
	watching?: Watching
): Promise<void> {
	const moved = await moves(page, action, watching);
	// The first few name the cause; a long list under them is the same push, once per row.
	const named = [...moved.slice(0, SHOWN), ...(moved.length > SHOWN ? [`and ${moved.length - SHOWN} more`] : [])];
	expect(named, `${what} moved something - see “Nothing moves” in docs/ui.md`).toEqual([]);
}

/** What a control is called, for saying which one moved something. */
const called = (control: Locator) =>
	control.evaluate((element) => {
		const labelled = (element as HTMLInputElement).labels?.[0]?.textContent;
		const words = element.getAttribute('aria-label') ?? (labelled || element.textContent) ?? '';
		return `${element.tagName.toLowerCase()} “${words.replace(/\s+/g, ' ').trim().slice(0, 40)}”`;
	});

/**
 * Does to everything in `root` what may not move anything: points at every control, chooses every
 * option of every select, and flips every switch there and back.
 *
 * Buttons are pointed at and not pressed: what a press does is for the test that knows the button. With
 * `operate` off, everything is only pointed at.
 */
export async function stillThroughout(
	page: Page,
	root: Locator,
	except?: string,
	{ operate = true }: { operate?: boolean } = {}
): Promise<void> {
	const each = async (selector: string, use: (control: Locator) => Promise<void>) => {
		const controls = root.locator(selector);
		for (let index = 0; index < (await controls.count()); index++) {
			const control = controls.nth(index);
			if (!(await control.isVisible()) || !(await control.isEnabled())) continue;
			// First, so a list that scrolls to bring it into view is not the thing that moved - and from the
			// top, or one scrolled to its end would be pulled back when it got shorter.
			await root.evaluate((element) => {
				for (const scroller of element.querySelectorAll('*')) if (scroller.scrollTop > 0) scroller.scrollTop = 0;
			});
			await control.scrollIntoViewIfNeeded();
			await use(control);
		}
	};

	await each('button, input, select, textarea', async (control) => {
		await still(page, `pointing at ${await called(control)}`, () => control.hover({ force: true }), {
			settle: BRIEF,
			except
		});
	});
	if (!operate) return;
	await each('select', async (select) => {
		const name = await called(select);
		const now = await select.inputValue();
		const values = await select
			.locator('option:not([disabled])')
			.evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
		for (const value of [...values.filter((other) => other !== now), now]) {
			await still(page, `choosing “${value}” in ${name}`, () => select.selectOption(value), { settle: BRIEF, except });
		}
	});
	await each('input[type=checkbox], input[type=radio]:not(:checked)', async (box) => {
		await still(page, `switching ${await called(box)}`, () => box.click(), { settle: BRIEF, except });
	});
}
