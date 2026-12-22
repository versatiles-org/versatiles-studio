/**
 * The workbench, with a project of one source: OpenStreetMap from download.versatiles.org, drawn
 * through the suite's own `versatiles serve` (see `playwright.config.ts`).
 */

import { expect, test, type Page } from '@playwright/test';
import { FakeCore, OSM_PROJECT, refuse, type Answers } from './core';
import { SHOTS, emit, expectAllAnswered, open, openWorkbench } from './harness';
import type { Problem } from '../src/lib/ipc/commands';

test.skip(!!process.env.OFFLINE, 'draws tiles from download.versatiles.org');

/** A computed style of the first element a locator finds. */
const styleOf = (page: Page, selector: string, property: string) =>
	page
		.locator(selector)
		.first()
		.evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property);

/** A design token, as the browser resolves it. */
const token = (page: Page, name: string) =>
	page.evaluate((variable) => {
		const probe = document.body.appendChild(document.createElement('i'));
		probe.style.color = `var(${variable})`;
		const colour = getComputedStyle(probe).color;
		probe.remove();
		return colour;
	}, name);

test('opens a project and draws its tiles, asking nothing the core could not answer', async ({ page }) => {
	const core = await openWorkbench(page);
	await expect(page.locator('.maplibregl-canvas')).toBeVisible();
	await page.waitForTimeout(1000); // the rest of the first tiles
	await page.screenshot({ path: `${SHOTS}/workbench.png` });
	expectAllAnswered(core);
});

// Q70: the pane title is the strongest text in a pane, a group heading next, an item the regular
// weight - by size, weight, case and band, and never by grey.
test('reads top down: a pane title over a group heading over an item', async ({ page }) => {
	await openWorkbench(page);
	const title = 'section h2 .section-label';
	expect(await styleOf(page, title, 'font-weight')).toBe('700');
	expect(await styleOf(page, title, 'text-transform')).toBe('uppercase');
	expect(await styleOf(page, title, 'color')).toBe(await token(page, '--ink'));
	expect(await styleOf(page, 'section h2 button', 'background-color')).toBe(await token(page, '--pane-band'));

	const group = page.getByRole('heading', { name: 'Result', level: 3 });
	await expect(group).toHaveCSS('font-weight', '600');
	await expect(group).toHaveCSS('color', await token(page, '--ink'));

	const item = page.getByRole('heading', { name: 'osm', level: 4, exact: true });
	await expect(item).toHaveCSS('font-weight', '400');
});

for (const scheme of ['light', 'dark'] as const) {
	test(`photographs every side pane open, ${scheme}`, async ({ page }) => {
		await page.emulateMedia({ colorScheme: scheme });
		const core = await openWorkbench(page);
		// By name, case aside: the capitals are the stylesheet's, and the accessible name is the text's.
		for (const pane of ['Style', 'Layers', 'Analysis']) {
			const header = page.getByRole('button', { name: new RegExp(`^${pane}\\b`, 'i') });
			if ((await header.getAttribute('aria-expanded')) === 'false') await header.click();
		}
		await page.waitForTimeout(1000);
		await page.screenshot({ path: `${SHOTS}/workbench-panes-${scheme}.png` });
		expectAllAnswered(core);
	});
}

// #49: a layer opened shows its filter and its paint, every property with a value, the theme's quieter.
for (const scheme of ['light', 'dark'] as const) {
	test(`photographs a layer's paint table, ${scheme}`, async ({ page }) => {
		await page.emulateMedia({ colorScheme: scheme });
		const core = await openWorkbench(page);
		const header = page.getByRole('button', { name: /^Layers\b/i });
		if ((await header.getAttribute('aria-expanded')) === 'false') await header.click();
		// Searching opens every group that holds a match, which is the way to one layer in 253.
		await page.getByRole('textbox', { name: 'Filter layers' }).fill('water-river');
		const opener = page.getByRole('button', { name: /^Filter for water-river/ }).first();
		await opener.click();
		const table = page.getByRole('group', { name: /^Paint properties of / });
		await expect(table).toBeVisible();
		await expect(table.getByRole('textbox').first()).toHaveClass(/theme/);
		await table.scrollIntoViewIfNeeded();
		await page
			.locator('.sidebar')
			.first()
			.screenshot({ path: `${SHOTS}/layer-properties-${scheme}.png` });
		expectAllAnswered(core);
	});
}

// #58: a label's font is picked from the faces the core lists, and a font it does not have is marked.
test('picks a label’s font from the faces there are', async ({ page }) => {
	const regular = {
		id: 'noto_sans_regular',
		family: 'Noto Sans',
		weight: 400,
		width: 'normal',
		italic: false,
		own: false
	};
	const core = await openWorkbench(page, {
		fontFaces: () => [
			{ ...regular, id: 'lato_bold', family: 'Lato', weight: 700 },
			{ ...regular, id: 'lato_regular_italic', family: 'Lato', italic: true }
		],
		setLayerOverride: () => refuse('not recorded in this test')
	});
	const header = page.getByRole('button', { name: /^Layers\b/i });
	if ((await header.getAttribute('aria-expanded')) === 'false') await header.click();
	await page.getByRole('textbox', { name: 'Filter layers' }).fill('place-city');
	await page
		.getByRole('button', { name: /^Filter for .*place-city/ })
		.first()
		.click();

	const table = page.getByRole('group', { name: /^Layout properties of / });
	await expect(table.getByText(/not installed: noto_sans/)).toBeVisible();
	await table.getByRole('button', { name: /^text-font of / }).click();
	const list = page.locator('.popup').getByRole('option');
	await expect(list).toHaveText(['Bold', 'Regular Italic']);
	await page.screenshot({ path: `${SHOTS}/font-picker.png` });

	await list.first().click();
	await expect.poll(() => JSON.stringify(core.argsOf('setLayerOverride'))).toContain('"text-font":["lato_bold"]');
});

// The button is at the end of the numbers, so it may only stay put if they never change width - and
// its note has to be seen, which a readout that clips its overflow would prevent.
test('copies the map location from a button that does not move', async ({ page }) => {
	await openWorkbench(page);
	const copy = page.getByRole('button', { name: 'Copy the map location' });
	const inputs = page.getByRole('group', { name: 'Map location' }).getByRole('textbox');
	const readout = async () =>
		(await inputs.evaluateAll((all) => all.map((one) => (one as HTMLInputElement).value))).join('/');
	const map = (await page.locator('.maplibregl-canvas').boundingBox())!;
	const before = await copy.boundingBox();

	const seen = new Set<string>();
	for (const [x, y] of [
		[0.2, 0.3],
		[0.5, 0.5],
		[0.8, 0.8]
	]) {
		await page.mouse.move(map.x + map.width * x, map.y + map.height * y);
		seen.add(await readout());
		expect(await copy.boundingBox()).toEqual(before);
	}
	expect(seen.size, 'the readout follows the pointer').toBe(3);

	await copy.hover();
	const note = page.locator('#copy-location-note');
	await expect(note).toContainText('Copy the map centre and zoom');
	const text = (await note.locator('.here').textContent())!;
	expect(text).toMatch(/^-?\d+\.\d\/-?\d+\.\d{5}\/-?\d+\.\d{5}$/);
	// Off the map, the readout is the centre again: what is on screen is what is copied.
	expect(await readout()).toBe(text);
	await page.screenshot({ path: `${SHOTS}/copy-location.png` });

	await copy.click();
	await expect(note).toContainText(/Copied|Selected/);
	await page.screenshot({ path: `${SHOTS}/copy-location-done.png` });

	await page.getByRole('combobox', { name: /Search for a place/ }).fill(text);
	await expect(page.getByRole('option')).toHaveCount(1);
	await expect(page.getByRole('option')).toContainText('z/lng/lat');
});

// #57: each number is a field, and one being edited moves nothing around it.
test('changes the zoom and the centre in the readout', async ({ page }) => {
	await openWorkbench(page);
	const location = page.locator('.location');
	const field = (name: string) => page.getByRole('textbox', { name, exact: true });
	const before = await location.boundingBox();
	await expect(field('Zoom'), 'it reads as text until it is clicked').toHaveCSS('border-top-width', '0px');

	await field('Zoom').click();
	await page.keyboard.type('6.5');
	expect(await location.boundingBox()).toEqual(before);
	await page.screenshot({ path: `${SHOTS}/edit-location.png` });
	await page.keyboard.press('Enter');
	await expect(field('Zoom')).toHaveValue('6.5');

	await field('Longitude').click();
	await page.keyboard.type('13.4');
	await page.keyboard.press('Tab');
	await page.keyboard.type('52.52');
	await page.keyboard.press('Enter');
	await expect(field('Longitude')).toHaveValue('13.40000');
	await expect(field('Latitude')).toHaveValue('52.52000');
	await expect(field('Zoom')).toHaveValue('6.5');

	await field('Zoom').click();
	await page.keyboard.press('ArrowUp');
	await expect(field('Zoom')).toHaveValue('6.6');
	await page.keyboard.press('Escape');
	await expect(field('Zoom')).toHaveValue('6.5');
	await expect(field('Longitude')).toHaveValue('13.40000');
	expect(await location.boundingBox()).toEqual(before);
});

// A problem's sign made the title of a long-named node wider than its card: the × left the card, and
// focusing it slid the whole pane to the left, where it stayed.
for (const leftWidth of [264, 180]) {
	test(`keeps a faulty node on its card and the pane in place, ${leftWidth} px wide`, async ({ page }) => {
		const names = ['from_container', 'vector_update_properties', 'vector_filter_properties'];
		const text = names.join(' | ');
		const nodes = names.map((name) => {
			const start = text.indexOf(name);
			const span = { start, end: start + name.length };
			return { name, nameSpan: span, span, properties: [], sources: [], sourcesSpan: null };
		});
		const osm = await OSM_PROJECT.graph!({});
		const layout = await new FakeCore().handle('layout', {});
		await openWorkbench(page, {
			layout: () => ({ ...(layout as Awaited<ReturnType<NonNullable<Answers['layout']>>>), leftWidth }) as never,
			graph: () =>
				({
					...osm,
					text,
					tokens: [],
					pipeline: { nodes, span: { start: 0, end: text.length } },
					diagnostics: nodes.map(({ name, span }) => ({ message: `${name} is missing a parameter`, span }))
				}) as never
		});

		const cards = page.locator('.node');
		await expect(cards).toHaveCount(3);
		await expect(page.locator('.node .problem')).toHaveCount(3);
		for (const card of await cards.all()) {
			const box = (await card.boundingBox())!;
			for (const part of await card.locator('.title > *, .chip').all()) {
				const { x, width } = (await part.boundingBox())!;
				expect(x + width, (await part.textContent())!).toBeLessThanOrEqual(box.x + box.width);
			}
		}

		const before = await cards.first().boundingBox();
		await page.getByRole('button', { name: 'Remove', exact: true }).first().focus();
		expect(await cards.first().boundingBox()).toEqual(before);
		// Not even when asked to: whatever is too wide next must not be able to move it either.
		const scrolled = await page.locator('.pane-body', { has: cards }).evaluate((pane) => {
			const wide = pane.firstElementChild!.appendChild(document.createElement('div'));
			wide.style.width = '2000px';
			pane.scrollLeft = 100;
			const left = pane.scrollLeft;
			wide.remove();
			return left;
		});
		expect(scrolled).toBe(0);
		await page.screenshot({ path: `${SHOTS}/faulty-nodes-${leftWidth}.png` });
	});
}

// A document that arrived after the map was built by `mountAll` alone, which settles nothing: the bar
// said "Opening osm.versatiles…" for as long as the window was open. With a slow open too, which is
// what a remote source is, and with the source built once rather than twice.
for (const delay of [0, 1500]) {
	test(`settles the status bar once the source is open and drawn, opening in ${delay} ms`, async ({ page }) => {
		const core = new FakeCore({
			...OSM_PROJECT,
			openContainer: async (args) => {
				await new Promise((resolve) => setTimeout(resolve, delay));
				return OSM_PROJECT.openContainer!(args);
			}
		});
		await open(page, '/', 'window-1', core);
		await expect(page.locator('.maplibregl-canvas')).toBeVisible();
		// Seen on the way only when the open takes long enough to: an instant one may have settled
		// before the map is up, and the slow one is what proves the bar says it at all.
		if (delay > 0) await expect(page.getByText(/Opening osm\.versatiles/)).toBeVisible();
		await expect(page.getByText(/Opening osm\.versatiles/)).toBeHidden({ timeout: 10_000 });
		expect(core.argsOf('mountGraph')).toHaveLength(1);
		expectAllAnswered(core);
	});
}

// A build that fails while a node is being filled in, and works once it is (#41): the error was right
// when it was said, and beside a map that draws it reads as if something were still broken.
test('takes a build error out of the bar once the same pipeline builds', async ({ page }) => {
	const message = 'Failed to get geo transform from GDAL dataset';
	const osm = await OSM_PROJECT.graph!({});
	let broken = false;
	const core = await openWorkbench(page, {
		vplReview: () => ({ tokens: [], diagnostics: [] }),
		setGraph: ({ text }) => ({ ...osm, text, tokens: [] }) as never,
		mountGraph: (args) => (broken ? refuse(message) : OSM_PROJECT.mountGraph!(args))
	});
	const error = page.locator('.strip').getByText(message);
	await page.getByRole('tab', { name: 'VPL' }).click();
	const editor = page.locator('textarea').first();

	broken = true;
	await editor.press('End');
	await editor.pressSequentially(' ');
	await expect(error).toBeVisible();

	broken = false;
	await editor.pressSequentially(' ');
	await expect(error).toBeHidden();
	// The record of it stays.
	await expect(page.getByRole('button', { name: 'Problems (1)' })).toBeVisible();
	expect(core.unanswered).toEqual([]);
});

// versatiles-rs warns about what it leaves out of a file, and no window has asked: the core says that
// there is something new, and the count and the list follow.
test('lists what the core warned about on its own', async ({ page }) => {
	const path = '/home/anna/Documents/projects/a-map-of-all-the-bus-stops/data/2026/stops-export-final.csv';
	const message = `CSV ${path} had 3 unreadable row(s); first error: row 17: parsing lon value '?': invalid float literal`;
	const warning: Problem = {
		id: 1,
		at: 1_797_000_000,
		level: 'warn',
		origin: 'core',
		message,
		detail: 'versatiles_geometry::feature_source::csv:169',
		count: 2
	};
	let held: Problem[] = [];
	await openWorkbench(page, { diagnostics: () => held });
	await expect(page.getByRole('button', { name: /^Problems/ })).toHaveCount(0);

	held = [warning];
	await emit(page, 'studio://problems', null);
	await page.getByRole('button', { name: 'Problems (1)' }).click();
	await page.getByRole('button', { name: 'Detail' }).click();
	await expect(page.locator('pre.more')).toContainText("row 17: parsing lon value '?'");
	await page.screenshot({ path: `${SHOTS}/problems-warning.png` });
});

// The bar's button is not always there to close a panel with - the problem count's goes once the
// list is cleared - so each carries an × in its top right corner, which stays there however far the
// list under it has scrolled, and hands the keyboard back to the bar.
test('closes a status bar panel with the × in its corner, scrolled or not', async ({ page }) => {
	const done = Array.from({ length: 30 }, (_, index) => ({
		id: index + 1,
		label: `Converting part-${index + 1}.mbtiles`,
		lane: 'queued' as const,
		state: { kind: 'finished' as const },
		fraction: 1,
		done: null,
		total: null,
		rate: null,
		etaSeconds: null,
		message: '',
		logLines: 0
	}));
	const core = await openWorkbench(page, { subscribeJobs: () => done as never });
	const jobs = page.getByRole('button', { name: 'Jobs', exact: true });
	await jobs.click();
	const panel = page.getByRole('region', { name: 'Jobs' });
	const close = panel.getByRole('button', { name: 'Close Jobs' });
	await expect(close).toBeVisible();
	await page.screenshot({ path: `${SHOTS}/status-bar-jobs.png` });

	const corner = async () => {
		const [box, button] = await Promise.all([panel.boundingBox(), close.boundingBox()]);
		return { top: button!.y - box!.y, right: box!.x + box!.width - (button!.x + button!.width) };
	};
	const before = await corner();
	expect(before.top).toBeLessThan(16);
	expect(before.right).toBeLessThan(32);
	await panel.evaluate((element) => element.scrollTo(0, element.scrollHeight));
	expect(await panel.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
	expect(await corner()).toEqual(before);

	await close.click();
	await expect(panel).toBeHidden();
	await expect(jobs).toBeFocused();
	expectAllAnswered(core);
});

// The scrollbar is for a popup with more in it than fits. Its tail once counted as something to scroll
// to, so every popup had one - over the text on macOS, beside it where scrollbars take up room.
test('scrolls the map popup only when there is more than fits, and keeps its × in reach', async ({ page }) => {
	let layers = 1;
	await openWorkbench(page, {
		summariseTile: ({ z, x, y }) => ({
			z: Number(z),
			x: Number(x),
			y: Number(y),
			storedBytes: 7000,
			rawBytes: 9000,
			layers: Array.from({ length: layers }, (_, index) => ({ name: `layer_${index}`, features: 5, bytes: 9000 }))
		})
	});
	// As Windows and Linux have them: always there, and taking up room.
	await page.addStyleTag({ content: '::-webkit-scrollbar { width: 15px; height: 15px; }' });
	const canvas = page.locator('.maplibregl-canvas');
	const popup = page.locator('.popup');
	const close = popup.getByRole('button', { name: 'Close' });
	/** Everything in the popup that can be scrolled, and how far each way. */
	const room = () =>
		popup.evaluate((element) =>
			[element, ...element.querySelectorAll('*')]
				.filter((each) => /auto|scroll/.test(getComputedStyle(each).overflowY))
				.map((each) => [each.scrollWidth - each.clientWidth, each.scrollHeight - each.clientHeight])
		);

	// Low on the map it opens above the point, high up below it.
	for (const y of [600, 100]) {
		await canvas.click({ position: { x: 350, y } });
		await expect(popup.getByText('layer_0')).toBeVisible();
		expect(await room(), `at ${y}`).toEqual([[0, 0]]);
		await page.screenshot({ path: `${SHOTS}/popup-${y}.png` });
		await close.click();
		await expect(popup).toHaveCount(0);
	}

	layers = 30;
	await canvas.click({ position: { x: 350, y: 600 } });
	await expect(popup.getByText('layer_29')).toBeAttached();
	const [[sideways, down]] = await room();
	expect(sideways).toBe(0);
	expect(down).toBeGreaterThan(100);
	const before = await close.boundingBox();
	await popup.getByRole('button', { name: 'Inspect tile…' }).scrollIntoViewIfNeeded();
	expect(await close.boundingBox()).toEqual(before);
	await page.screenshot({ path: `${SHOTS}/popup-long.png` });
	await close.click();
	await expect(popup).toHaveCount(0);
});

// A map that repaints for ever looks the same and empties a battery. MapLibre asks for one animation
// frame per repaint, so a still map asks for none.
test('stops drawing the map when nothing on it changes', async ({ page }) => {
	await page.addInitScript(() => {
		const counted = window as unknown as { frames: number };
		counted.frames = 0;
		const request = window.requestAnimationFrame.bind(window);
		window.requestAnimationFrame = (callback) => {
			counted.frames += 1;
			return request(callback);
		};
	});
	await openWorkbench(page, OSM_PROJECT);
	const during = async (ms: number) => {
		const count = () => page.evaluate(() => (window as unknown as { frames: number }).frames);
		const before = await count();
		await page.waitForTimeout(ms);
		return (await count()) - before;
	};
	await expect.poll(() => during(500), { timeout: 15_000 }).toBeLessThan(3);
});
