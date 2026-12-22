/**
 * Setting a layer's paint in the property table, and finding it again in a reopened project (#49).
 *
 * **What the unit tests could not see.** In the application the preview comes back as the layer's
 * own paint while it is typed, and the first version measured a commit against that - so Enter
 * recorded nothing, in every test passing. Only the real store, the real core and a real window put
 * the pieces in that order.
 */

import { browser, expect, $ } from '@wdio/globals';
import type { ChainablePromiseElement } from 'webdriverio';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LAUNCHER, choose, fire, invoke, openPane, openProject, switchTo, waitForGone } from '../support';

const DIR = mkdtempSync(join(tmpdir(), 'studio-e2e-painting-'));
const RED = '#ff0000';

type Recipe = {
	sources: Record<string, { appearance?: { overrides?: Record<string, { paint?: Record<string, unknown> }> } }>;
};

/** The paint the recipe records for the first layer whose id ends in `debug_x`. */
async function recordedPaint(): Promise<Record<string, unknown> | undefined> {
	const overrides = (await invoke<Recipe>('style')).sources.debug?.appearance?.overrides ?? {};
	const id = Object.keys(overrides).find((key) => key.endsWith('debug_x'));
	return id ? overrides[id]?.paint : undefined;
}

/** The layout the recipe records for the edge of `debug_x`, the line drawn round its polygons. */
async function recordedLayout(): Promise<Record<string, unknown> | undefined> {
	const overrides = ((await invoke<Recipe>('style')).sources.debug?.appearance?.overrides ?? {}) as Record<
		string,
		{ layout?: Record<string, unknown> }
	>;
	const id = Object.keys(overrides).find((key) => key.endsWith('debug_x:edge'));
	return id ? overrides[id]?.layout : undefined;
}

/** Opens or closes the editor of the edge of `debug_x`, and returns its opener. */
async function edge() {
	await openPane('Layers');
	await $('input[placeholder="Filter layers…"]').setValue('debug_x');
	const opener = $('button[aria-label^="Filter for"][aria-label$="debug_x:edge"]');
	await opener.waitForDisplayed({ timeout: 20_000, timeoutMsg: 'no edge of debug_x in the Layers pane' });
	await opener.click();
	return opener;
}

/** Opens the `debug_x` layer's editor, finding it through the pane's search, and returns its colour cell. */
async function colourCell() {
	await openPane('Layers');
	await $('input[placeholder="Filter layers…"]').setValue('debug_x');
	const opener = $('button[aria-label^="Filter for"][aria-label$="debug_x"]');
	await opener.waitForDisplayed({ timeout: 20_000, timeoutMsg: 'no debug_x layer in the Layers pane' });
	if ((await opener.getAttribute('aria-expanded')) !== 'true') await opener.click();
	const table = $('[aria-label^="Paint properties of"]');
	await table.waitForDisplayed({ timeout: 10_000, timeoutMsg: 'the property table never opened' });
	return table.$('input[data-key$="-color"]');
}

/** Presses a key as the browser would deliver it to the window, where a helper's panel listens. */
async function press(key: 'Enter' | 'Escape'): Promise<void> {
	await browser.execute(
		(name: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })),
		key
	);
}

/** Sets a number field in a helper's panel, as typing would: `input` only, which is what it listens to. */
async function type(field: ChainablePromiseElement, value: string): Promise<void> {
	await browser.execute(
		(element: HTMLElement, text: string) => {
			(element as HTMLInputElement).value = text;
			element.dispatchEvent(new Event('input', { bubbles: true }));
		},
		await field,
		value
	);
}

/** Opens the number helper beside the layer's opacity, on the curve. */
async function opacityCurve(): Promise<void> {
	await colourCell();
	await $('button.icon[aria-label*="-opacity of"]:not([aria-label^="Reset"])').click();
	await $('[role="tab"]=Per zoom').click();
}

/**
 * Types a value into a cell, then presses Return or Escape - as the events the browser would send.
 *
 * **Because the driver cannot**, as with `choose` in `support.ts`: its keys reach the field as text
 * but without the browser's own default actions, so Return never becomes the `change` a person's
 * Return fires, and `setValue` fires a `change` of its own when it clears - which the table rightly
 * reads as the field emptied and left. What is dispatched here is what typing sends: `input` for the
 * text, then `change` for Return or a `keydown` for Escape. Everything above the DOM is real.
 */
async function enter(
	cell: ChainablePromiseElement | WebdriverIO.Element,
	text: string,
	then: 'Enter' | 'Escape'
): Promise<void> {
	await browser.execute(
		(element: HTMLElement, value: string, key: string) => {
			element.focus();
			(element as HTMLInputElement).value = value;
			element.dispatchEvent(new Event('input', { bubbles: true }));
			if (key === 'Enter') element.dispatchEvent(new Event('change', { bubbles: true }));
			else element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
		},
		await cell,
		text,
		then
	);
}

describe('setting paint in the property table', () => {
	before(openProject);

	it('records a typed colour as the layer’s own when Enter is pressed', async () => {
		expect(await recordedPaint()).toBe(undefined);
		const cell = await colourCell();
		await enter(cell, RED, 'Enter');

		await browser.waitUntil(async () => Object.values((await recordedPaint()) ?? {}).includes(RED), {
			timeout: 10_000,
			timeoutMsg: 'the recipe never recorded the colour'
		});
		await expect(cell).toHaveValue(RED);
	});

	it('refuses what MapLibre would refuse, and records nothing', async () => {
		const cell = await colourCell();
		await enter(cell, '12', 'Enter');
		await expect($('[role="alert"]*=color expected')).toBeDisplayed();
		await enter(cell, '12', 'Escape');
		await expect(cell).toHaveValue(RED);
		expect(Object.values((await recordedPaint()) ?? {})).toEqual([RED]);
	});

	// #54, Q76: a layout property, added from the layout table and set with its enum's helper.
	it('records a line cap from the layout table', async () => {
		const opener = await edge();
		const table = $('[aria-label^="Layout properties of"][aria-label$="debug_x:edge"]');
		await table.waitForDisplayed({ timeout: 10_000, timeoutMsg: 'the layout table never opened' });
		await choose(
			$('//label[.//span[starts-with(., "Add a layout property to") and contains(., "debug_x:edge")]]//select'),
			'line-cap'
		);
		const cap = $('select[aria-label^="line-cap of"][aria-label$="debug_x:edge, from its values"]');
		await cap.waitForExist({ timeout: 5_000, timeoutMsg: 'line-cap was not added to the table' });
		await choose(cap, 'round');

		await browser.waitUntil(async () => (await recordedLayout())?.['line-cap'] === 'round', {
			timeout: 10_000,
			timeoutMsg: 'the recipe never recorded the line cap'
		});
		await opener.click();
	});

	it('keeps the colour through a save and a reopen', async () => {
		await invoke('save_project', { dir: DIR, style: null });

		await fire('open_launcher');
		await switchTo(LAUNCHER);
		await $('h1').waitForExist({ timeout: 20_000, timeoutMsg: 'the launcher never finished loading' });
		const before = await browser.getWindowHandles();
		await fire('open_in_new_window', { source: DIR });
		await waitForGone(LAUNCHER);
		const isNew = (handle: string) => !before.includes(handle);
		await browser.waitUntil(async () => (await browser.getWindowHandles()).some(isNew), {
			timeout: 20_000,
			timeoutMsg: 'no second window opened for the project'
		});
		await switchTo((await browser.getWindowHandles()).find(isNew)!);
		await $('.chain').waitForExist({ timeout: 30_000, timeoutMsg: 'the reopened project never read' });

		expect(Object.values((await recordedPaint()) ?? {})).toEqual([RED]);
		expect(await recordedLayout()).toEqual({ 'line-cap': 'round' });
		await expect(await colourCell()).toHaveValue(RED);
	});

	// #51, through the real store: what the panel tries is not recorded until Return, and Escape
	// takes the map back to what is.
	it('records an opacity per zoom from the number helper', async () => {
		await opacityCurve();
		await type($('[aria-label="Value at stop 2"]'), '0.9');
		await press('Enter');
		const curve = (paint: Record<string, unknown> | undefined) =>
			Object.values(paint ?? {}).find((value) => Array.isArray(value) && value[0] === 'interpolate');
		await browser.waitUntil(async () => curve(await recordedPaint()) !== undefined, {
			timeout: 10_000,
			timeoutMsg: 'the recipe never recorded the curve'
		});
		expect(curve(await recordedPaint())).toEqual(['interpolate', ['linear'], ['zoom'], 8, 0.35, 14, 0.9]);
	});

	it('records nothing when the number helper is left with Escape', async () => {
		const before = await recordedPaint();
		await opacityCurve();
		await type($('[aria-label="Value at stop 1"]'), '0.1');
		await press('Escape');
		await $('[role="dialog"]').waitForExist({ reverse: true, timeout: 5_000, timeoutMsg: 'the helper never closed' });
		expect(await recordedPaint()).toEqual(before);
		await expect($('input[data-key$="-opacity"]')).toHaveValue('["interpolate",["linear"],["zoom"],8,0.35,14,0.9]');
	});

	// #55: the filter is edited in the expression editor, which offers what the source's tiles hold -
	// the real vocabulary, read from the real build, for this layer's own source layer.
	it('offers the layer’s properties and the operators in the filter editor', async () => {
		await colourCell();
		const properties = $('select[aria-label^="Insert a property into Filter expression for"]');
		await properties.waitForExist({ timeout: 10_000, timeoutMsg: 'the filter editor has no property list' });
		const offered = await browser.execute(
			(element: HTMLElement) =>
				[...(element as HTMLSelectElement).options].map((option) => option.value).filter(Boolean),
			await properties
		);
		expect(offered.length).toBeGreaterThan(0);
		const operators = await browser.execute(
			(element: HTMLElement) => [...(element as HTMLSelectElement).options].map((option) => option.value),
			await $('select[aria-label^="Insert an operator into Filter expression for"]')
		);
		expect(operators).toEqual(expect.arrayContaining(['==', 'all', 'has', 'match']));
	});

	it('did all of it without recording a problem', async () => {
		const problems = await invoke<{ message: string }[]>('diagnostics');
		expect(problems.map((problem) => problem.message)).toEqual([]);
	});
});
