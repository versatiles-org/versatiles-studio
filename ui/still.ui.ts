/**
 * Nothing moves unless the user opens, closes, adds, removes, resizes or scrolls something
 * (`docs/ui.md`) - held by doing everything else and looking (see `still.ts`).
 */

import { expect, test, type Page } from '@playwright/test';
import { FakeCore, OSM_PROJECT, refuse, type Answers } from './core';
import { SHOTS, emit, expectAllAnswered, openLauncher, openWorkbench } from './harness';
import { moves, still, stillThroughout } from './still';

const menu = (page: Page, item: string) => emit(page, 'studio://menu', item);

// A sweep points at everything there is, one after the other, and a CI runner is slower at it.
test.describe.configure({ timeout: 120_000 });

test.skip(!!process.env.OFFLINE, 'draws tiles from download.versatiles.org');

/** Something the core answers only once the test says so. */
function gate() {
	let open = () => {};
	const opened = new Promise<void>((resolve) => (open = resolve));
	return { open: () => Promise.resolve(open()), opened };
}

const openExport = async (page: Page) => {
	await page.getByRole('button', { name: 'Export tiles…' }).click();
	await expect(page.getByRole('dialog')).toBeVisible();
};

// The helper has to see a move, or every test below passes for nothing.
test('sees what moves, on the way as well as at the end', async ({ page }) => {
	await openWorkbench(page);
	const push = (height: string) =>
		page.evaluate((value) => {
			const bar = document.querySelector<HTMLElement>('.pane-body')!;
			bar.style.paddingTop = value;
		}, height);
	expect(await moves(page, () => push('40px'))).not.toEqual([]);
	expect(
		await moves(page, async () => {
			await push('80px');
			await page.waitForTimeout(100);
			await push('40px');
		})
	).not.toEqual([]);
	expect(await moves(page, async () => {})).toEqual([]);
});

// An image has a choice where everything else has its layers. The dialog knows which it is before it is
// up, and the choice shows what it does without changing size.
test('keeps the export dialog of an image in place while its zoom levels are chosen', async ({ page }) => {
	const image =
		'from_gdal_raster bounds="391000,5817000,394600,5820600" crs=25833 filename="/Users/anna/maps/plan.jpg"';
	const answer = gate();
	let built: unknown;
	const core = await openWorkbench(page, {
		lowerLevels: async () => {
			await answer.opened;
			return { built: `${image}\n| raster_overview`, read: `${image} level_min=0` };
		},
		exportGraph: ({ buildLevels }) => {
			built = buildLevels;
			return 1;
		}
	});
	core.plugins['plugin:dialog|save'] = () => '/tmp/plan.versatiles';
	await page.getByRole('button', { name: 'Export tiles…' }).click();
	await page.waitForTimeout(200);
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await answer.open();
	const dialog = page.getByRole('dialog');
	await expect(dialog).toBeVisible();

	const build = dialog.getByRole('checkbox', { name: 'Build each level from the one above it' });
	const pipeline = dialog.getByLabel('The pipeline this export runs');
	await expect(build).toBeChecked();
	await expect(pipeline).toContainText('| raster_overview');
	await page.screenshot({ path: `${SHOTS}/export-image.png` });
	// All of it in sight, but for the fraction of a pixel that rounding takes.
	await expect(pipeline).toBeInViewport({ ratio: 0.99 });
	await still(page, 'reading every level', () => build.uncheck());
	await expect(pipeline).toContainText('level_min=0');
	await page.screenshot({ path: `${SHOTS}/export-image-read.png` });
	await stillThroughout(page, dialog);

	await build.setChecked(true);
	await dialog.getByRole('button', { name: 'Choose file…' }).click();
	await expect.poll(() => built).toBe(true);
	expectAllAnswered(core);
});

test('keeps the export dialog in place: the preview, the container, the estimate', async ({ page }) => {
	const preview = gate();
	const measured = gate();
	let mounts = 0;
	const core = await openWorkbench(page, {
		// The first is the map's; the second is the dialog asking what it is about to write.
		mountGraph: async (args) => {
			if (mounts++ > 0) await preview.opened;
			return OSM_PROJECT.mountGraph!(args);
		},
		estimateExport: async () => {
			await measured.opened;
			return { tiles: 357_913_941, bytes: 61_234_567_890, sampled: 64 };
		}
	});
	await openExport(page);
	await expect(page.getByRole('dialog').getByRole('listitem')).toHaveCount(0);
	await still(page, 'the preview arriving', async () => {
		await preview.open();
		await expect(page.getByRole('dialog').getByRole('listitem').first()).toBeVisible();
	});

	const container = page.getByLabel('Container', { exact: true });
	const compression = page.getByLabel('Compression', { exact: true });
	for (const format of ['mbtiles', 'pmtiles', 'mbtiles', 'versatiles']) {
		await still(page, `choosing ${format}`, () => container.selectOption(format));
		// What cannot be chosen says who chose it, in the control rather than on a line of its own.
		const shown = await compression.evaluate((select: HTMLSelectElement) => select.selectedOptions[0].text);
		expect(shown).toBe(format === 'mbtiles' ? 'Set by MBTiles' : 'Keep as produced');
		if (format === 'mbtiles') await page.screenshot({ path: `${SHOTS}/export-mbtiles.png` });
	}

	await still(page, 'estimating', () => page.getByRole('button', { name: 'Estimate size' }).click());
	await still(page, 'the estimate arriving', async () => {
		await measured.open();
		await expect(page.getByText('from 64 sampled')).toBeVisible();
	});
	await page.screenshot({ path: `${SHOTS}/export-estimated.png` });
	expectAllAnswered(core);
});

test('keeps the export dialog in place when the estimate is refused, at length', async ({ page }) => {
	const answers: Answers = {
		estimateExport: () => refuse('could not read the tile index: the server closed the connection. '.repeat(8))
	};
	await openWorkbench(page, answers);
	await openExport(page);
	await expect(page.getByRole('dialog').getByRole('listitem').first()).toBeVisible();
	await still(page, 'a refusal', async () => {
		await page.getByRole('button', { name: 'Estimate size' }).click();
		await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
	});
	await page.screenshot({ path: `${SHOTS}/export-refused.png` });
});

const REFUSAL = 'could not reach download.versatiles.org: the connection was closed before it was answered. '.repeat(4);

test('keeps the fonts dialog in place: the families, an install, a refusal', async ({ page }) => {
	const listed = gate();
	const sizes = [8, 12, 48, 9, 31, 16, 22, 11, 40, 13, 27, 19, 35, 10];
	await openWorkbench(page, {
		fontFamilies: async () => {
			await listed.opened;
			return sizes.map((size, index) => ({
				id: `noto_sans_${index}`,
				name: `noto_sans_${index}`,
				bytes: size * 1e6,
				installed: index % 3 === 0,
				own: false
			}));
		},
		installFont: () => refuse(REFUSAL)
	});
	await menu(page, 'fonts');
	const dialog = page.getByRole('dialog', { name: 'Fonts' });
	await expect(dialog).toBeVisible();
	await still(page, 'the families arriving', async () => {
		await listed.open();
		await expect(dialog.getByRole('listitem')).toHaveCount(sizes.length);
	});
	await still(page, 'a refused install', async () => {
		await dialog.getByRole('button', { name: 'Install', exact: true }).first().click();
		await expect(dialog.getByRole('alert')).toBeVisible();
	});
	await page.screenshot({ path: `${SHOTS}/fonts-refused.png` });
	await stillThroughout(page, dialog);
});

// #59: files of one's own, chosen in the system's dialog - refused, then converted.
test('keeps the fonts dialog in place while fonts are added', async ({ page }) => {
	let refused = true;
	const row = { bytes: 24e6, installed: true };
	const core = await openWorkbench(page, {
		fontFamilies: () => [
			{ ...row, id: 'noto_sans', name: 'noto_sans', own: false },
			{ ...row, id: 'own-acme_bold', name: 'acme_bold', own: true }
		],
		addFonts: () => (refused ? refuse('Lato is one of the families in this list') : ['acme_regular']),
		removeFont: () => true
	});
	core.plugins['plugin:dialog|open'] = () => ['/home/anna/Acme.ttf'];
	await menu(page, 'fonts');
	const dialog = page.getByRole('dialog', { name: 'Fonts' });
	const add = dialog.getByRole('button', { name: 'Add font files…' });
	await expect(dialog.getByText('your own')).toBeVisible();
	await still(page, 'a refused font', async () => {
		await add.click();
		await expect(dialog.getByRole('alert')).toContainText('Lato');
	});
	refused = false;
	await still(page, 'a variable font', async () => {
		await add.click();
		await expect(dialog.getByText(/acme_regular: a variable font/)).toBeVisible();
	});
	expect(core.argsOf('addFonts').at(-1)).toEqual({ paths: ['/home/anna/Acme.ttf'] });
	await page.screenshot({ path: `${SHOTS}/fonts-own.png` });

	await dialog.getByRole('button', { name: 'Remove' }).last().click();
	await expect.poll(() => core.argsOf('removeFont')).toEqual([{ id: 'own-acme_bold' }]);
});

// #61: one font, and then all of one's own as one file.
test('keeps the fonts dialog in place while fonts are exported', async ({ page }) => {
	const written = gate();
	let refused = false;
	const row = { bytes: 24e6, installed: true };
	const core = await openWorkbench(page, {
		fontFamilies: () => [
			{ ...row, id: 'noto_sans', name: 'noto_sans', own: false },
			{ ...row, id: 'own-acme_bold', name: 'acme_bold', own: true },
			{ ...row, id: 'own-acme_regular', name: 'acme_regular', own: true }
		],
		exportFonts: async () => {
			await written.opened;
			return refused ? refuse('cannot write fonts.gz: fonts are written as .tar.gz or .zip') : null;
		}
	});
	let target: string | null = null;
	core.plugins['plugin:dialog|save'] = () => target;
	await menu(page, 'fonts');
	const dialog = page.getByRole('dialog', { name: 'Fonts' });
	const choose = async (font: string, form: string) => {
		await dialog.getByTitle(`Export ${font}`, { exact: true }).click();
		await page.screenshot({ path: `${SHOTS}/fonts-export.png` });
		await dialog.getByRole('menuitem', { name: form }).click();
	};

	// Escape is the menu's first, and the dialog's only after that.
	await dialog.getByTitle('Export acme_bold').click();
	await page.keyboard.press('Escape');
	await expect(dialog.getByRole('menu')).toHaveCount(0);
	await expect(dialog).toBeVisible();

	await choose('acme_bold', 'For versatiles serve');
	await expect(dialog.getByRole('menu')).toHaveCount(0);
	expect(core.argsOf('exportFonts'), 'no place was chosen').toEqual([]);

	target = '/home/anna/acme_bold.tar.gz';
	await still(page, 'a font being written', async () => {
		await choose('acme_bold', 'For versatiles serve');
		await expect(dialog.getByText('Writing acme_bold.tar.gz…')).toBeVisible();
	});
	await still(page, 'a font written', async () => {
		await written.open();
		await expect(dialog.getByText(/acme_bold.tar.gz is written/)).toBeVisible();
	});
	await page.screenshot({ path: `${SHOTS}/fonts-exported.png` });

	target = 'C:\\Users\\Anna\\fonts.zip';
	await choose('all your own fonts', 'For any web server');
	await expect(dialog.getByText(/^fonts.zip is written/)).toBeVisible();
	expect(core.argsOf('exportFonts')).toEqual([
		{ ids: ['own-acme_bold'], target: '/home/anna/acme_bold.tar.gz' },
		{ ids: ['own-acme_bold', 'own-acme_regular'], target }
	]);

	refused = true;
	await still(page, 'a refused export', async () => {
		await choose('noto_sans', 'For any web server');
		await expect(dialog.getByRole('alert')).toContainText('.tar.gz or .zip');
	});
	expectAllAnswered(core);
});

// #62: drawn from the bundled Noto Sans, over the suite's own server, as the map's labels are.
test('keeps a font’s details in place while it is looked at', async ({ page }) => {
	const face = { family: 'Noto Sans', width: 'normal', italic: false, own: false };
	const core = await openLauncher(
		page,
		new FakeCore({
			fontFamilies: () => [
				{ id: 'noto_sans', name: 'noto_sans', bytes: 48e6, installed: true, own: false },
				{ id: 'lato', name: 'lato', bytes: 5e6, installed: false, own: false }
			],
			fontCoverage: () => [
				{ face: { ...face, id: 'noto_sans_bold', weight: 700 }, blocks: '2-7,A-3F' },
				{ face: { ...face, id: 'noto_sans_regular', weight: 400 }, blocks: '2-7,A-3F,2000' }
			]
		})
	);
	// A file that is no glyph file, as a server that answers everything with its front page has.
	await page.route('**/noto_sans_*/131072-131327.pbf', (route) => route.fulfill({ body: '<!doctype html>' }));
	const asked: string[] = [];
	page.on('request', (request) => {
		if (request.url().includes('.pbf')) asked.push(request.url().split('/').slice(-2).join('/'));
	});

	await menu(page, 'fonts');
	const fonts = page.getByRole('dialog', { name: 'Fonts' });
	await expect(fonts.getByTitle('Inspect lato')).toHaveCount(0);
	await fonts.getByTitle('Inspect noto_sans').click();
	const dialog = page.getByRole('dialog', { name: 'Font noto_sans' });
	const cells = dialog.getByRole('list', { name: 'Characters' }).getByRole('listitem');
	await expect(dialog.getByText('noto_sans_regular')).toBeVisible();
	await expect(cells.filter({ hasText: '0041' })).toHaveAttribute('title', 'A U+0041');
	expect(asked, 'only what is shown is loaded').toEqual(['noto_sans_regular/0-255.pbf']);

	/** How much ink the sample has. */
	const ink = () =>
		dialog.locator('.sample canvas').evaluate((canvas: HTMLCanvasElement) =>
			canvas
				.getContext('2d')!
				.getImageData(0, 0, canvas.width, canvas.height)
				.data.reduce((sum, value, index) => sum + (index % 4 === 3 ? value : 0), 0)
		);
	const regular = await ink();
	expect(regular).toBeGreaterThan(10_000);
	await page.screenshot({ path: `${SHOTS}/font-details.png` });

	// The launcher at its smallest: the characters are further down, and not squeezed to nothing.
	await page.setViewportSize({ width: 720, height: 480 });
	await cells.filter({ hasText: '0041' }).scrollIntoViewIfNeeded();
	await expect(cells.filter({ hasText: '0041' })).toBeInViewport({ ratio: 1 });
	await page.screenshot({ path: `${SHOTS}/font-details-small.png` });
	await page.setViewportSize({ width: 1280, height: 800 });

	await still(page, 'another face', async () => {
		await dialog.getByLabel('Face').selectOption('noto_sans_bold');
		await expect.poll(ink).toBeGreaterThan(regular * 1.1);
	});
	await dialog.getByLabel('Face').selectOption('noto_sans_regular');

	const sample = dialog.getByLabel('Sample text');
	await still(page, 'a character it lacks', async () => {
		await sample.fill('Größe 漢字 '.repeat(20));
		await expect(dialog.getByText('Not in this font: 漢 (U+6F22), 字 (U+5B57)')).toBeVisible();
	});
	await page.emulateMedia({ colorScheme: 'dark' });
	const brightest = () =>
		dialog.locator('.sample canvas').evaluate((canvas: HTMLCanvasElement) =>
			canvas
				.getContext('2d')!
				.getImageData(0, 0, canvas.width, canvas.height)
				.data.reduce((most, value, index) => (index % 4 === 1 ? Math.max(most, value) : most), 0)
		);
	await expect.poll(brightest, 'light on dark').toBeGreaterThan(200);
	await page.screenshot({ path: `${SHOTS}/font-details-dark.png` });
	await page.emulateMedia({ colorScheme: 'light' });
	await still(page, 'no text', () => sample.fill(''));

	const range = dialog.getByLabel('Unicode range');
	await still(
		page,
		'another range',
		async () => {
			await range.selectOption({ label: 'U+0100 - U+01FF: Latin' });
			await expect(cells.filter({ hasText: '0100' })).toHaveCount(1);
		},
		{ except: '.characters' }
	);
	await still(page, 'a file that cannot be read', async () => {
		await range.selectOption(String(0x20000));
		await expect(dialog.getByRole('alert')).toContainText('noto_sans_regular/131072-131327.pbf cannot be read');
	});
	await expect(cells).toHaveCount(0);
	await page.screenshot({ path: `${SHOTS}/font-details-broken.png` });

	// Back to the list, which is still there.
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(fonts).toBeVisible();
	expectAllAnswered(core);
});

test('keeps the update dialog in place, whatever the answer', async ({ page }) => {
	const core = await openWorkbench(page);
	const dialog = page.getByRole('dialog', { name: 'Software update' });
	const notes = Array.from({ length: 40 }, (_, line) => `- a change worth a line, number ${line}`).join('\n');
	const answers: [string, () => unknown, RegExp][] = [
		['nothing new', () => null, /up to date/],
		['a refusal', () => refuse(REFUSAL), /Could not reach the update server/],
		[
			'an update',
			() => ({ rid: 1, currentVersion: '0.7.0', version: '0.8.0', date: null, body: notes, rawJson: {} }),
			/is available/
		]
	];
	for (const [index, [what, answer, says]] of answers.entries()) {
		const answered = gate();
		core.plugins['plugin:updater|check'] = async () => {
			await answered.opened;
			return answer();
		};
		if (index === 0) await menu(page, 'check-updates');
		else await still(page, 'asking again', () => dialog.getByRole('button', { name: 'Check again' }).click());
		await expect(dialog.getByText('Looking for a newer version')).toBeVisible();
		await still(page, what, async () => {
			await answered.open();
			await expect(dialog.getByText(says)).toBeVisible();
		});
	}
	await page.screenshot({ path: `${SHOTS}/update-available.png` });

	const installed = gate();
	core.plugins['plugin:updater|download_and_install'] = () => installed.opened;
	await still(page, 'installing', () => dialog.getByRole('button', { name: 'Install' }).click());
	await still(page, 'the install finishing', async () => {
		await installed.open();
		await expect(dialog.getByRole('button', { name: 'Restart now' })).toBeVisible();
	});
});

test('keeps the copy dialog in place when the kind of copy changes', async ({ page }) => {
	await openWorkbench(page, {
		copyPlan: () => ({
			carry: Array.from({ length: 30 }, (_, index) => ({
				from: `/home/anna/part-${index}.mbtiles`,
				to: `data/part-${index}.mbtiles`,
				bytes: 1e8 + index
			})),
			missing: [
				{
					graph: 'osm',
					field: 'filename',
					value: '/gone/berlin.mbtiles',
					kind: { kind: 'missing', path: '/gone/berlin.mbtiles' }
				}
			]
		})
	});
	await menu(page, 'save-copy');
	const dialog = page.getByRole('dialog', { name: 'Save a copy' });
	await expect(dialog).toBeVisible();
	await page.screenshot({ path: `${SHOTS}/copy-dialog.png` });
	await stillThroughout(page, dialog);
	await expect(dialog.getByRole('button', { name: 'Choose folder…' })).toBeVisible();
});

/** The workbench on a chain of one node with one parameter, which is what opens its helper. */
async function openNode(page: Page, operation: string, key: string, value: string, answers: Answers = {}) {
	const osm = await OSM_PROJECT.graph!({});
	const text = `${operation} ${key}="${value}"`;
	const nameSpan = { start: 0, end: operation.length };
	const span = { start: 0, end: text.length };
	const property = {
		key,
		keySpan: { start: operation.length + 1, end: operation.length + 1 + key.length },
		value: {
			kind: 'single',
			quote: 'double',
			value,
			span: { start: operation.length + 2 + key.length, end: text.length }
		},
		span: { start: operation.length + 1, end: text.length }
	};
	const node = { name: operation, nameSpan, span, properties: [property], sources: [], sourcesSpan: null };
	return openWorkbench(page, {
		graph: () => ({ ...osm, text, tokens: [], pipeline: { nodes: [node], span } }) as never,
		...answers
	});
}

test('keeps the curve dialog in place while its steps are edited', async ({ page }) => {
	await openNode(page, 'raster_format', 'quality', '80,70,14:50');
	await page.getByRole('button', { name: 'Set quality per zoom' }).click();
	const dialog = page.getByRole('dialog');
	await stillThroughout(page, dialog);
	const add = dialog.getByRole('button', { name: '+ step' });
	const use = dialog.getByRole('button', { name: 'Use' });
	const before = await use.boundingBox();
	for (let step = 0; step < 12; step++) await add.click();
	expect(await use.boundingBox(), 'adding steps grows the list and not the dialog').toEqual(before);
	await page.screenshot({ path: `${SHOTS}/steps-dialog.png` });
	await still(page, 'a value changing the text that will be written', async () => {
		await dialog.getByLabel('Value from zoom 14').fill('55');
		await dialog.getByLabel('Value from zoom 14').blur();
	});
});

// A distance per zoom, which a plain number box would show as empty.
test('shows and edits the width of a mask per zoom', async ({ page }) => {
	await openNode(page, 'raster_mask', 'buffer', '0:-2446,8:1500.5');
	await expect(page.locator('input[title="0:-2446,8:1500.5"]')).toBeVisible();
	await page.getByRole('button', { name: 'Set buffer per zoom' }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByLabel('Value from zoom 0')).toHaveValue('-2446');
	await expect(dialog.getByLabel('Value from zoom 8')).toHaveValue('1500.5');
	await page.screenshot({ path: `${SHOTS}/steps-dialog-buffer.png` });
	await still(page, 'a longer distance', async () => {
		await dialog.getByLabel('Value from zoom 8').fill('-123456.75');
		await dialog.getByLabel('Value from zoom 8').blur();
	});
});

test('keeps the dialog for contour lines in place while its rows are edited', async ({ page }) => {
	await openNode(page, 'dem_contour', 'intervals', '4:1000/1000,9:500/1000,10:200/1000,12:100/500,13:50/250');
	await page.getByRole('button', { name: 'Set intervals by zoom' }).click();
	const dialog = page.getByRole('dialog');
	await stillThroughout(page, dialog);
	await page.screenshot({ path: `${SHOTS}/intervals-dialog.png` });
	const use = dialog.getByRole('button', { name: 'Use' });
	const before = await use.boundingBox();
	const major = dialog.getByLabel('Distance between major lines from zoom 12, in metres');
	await still(page, 'a height that does not fit the other', async () => {
		await major.fill('250');
		await major.blur();
	});
	await expect(use).toBeDisabled();
	await page.screenshot({ path: `${SHOTS}/intervals-dialog-problem.png` });
	for (let row = 0; row < 12; row++) await dialog.getByRole('button', { name: '+ zoom level' }).click();
	expect(await use.boundingBox(), 'adding rows grows the list and not the dialog').toEqual(before);
});

for (const [operation, value] of [
	['dem_colorize', 'default'],
	['dem_slope', '']
]) {
	test(`keeps the ramp dialog of ${operation} in place, whichever colours are picked`, async ({ page }) => {
		await openNode(page, operation, 'ramp', value);
		await page.getByRole('button', { name: /^Set ramp by/ }).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByText('Generate from a gradient').click();
		await page.screenshot({ path: `${SHOTS}/ramp-dialog-${operation}.png` });
		await stillThroughout(page, dialog);
		await still(page, 'a range that is not one', () => dialog.getByLabel('To', { exact: true }).fill('-20000'));
		await dialog.getByLabel('To', { exact: true }).fill('45');
		await dialog.getByLabel('From', { exact: true }).fill('0');
		await dialog.getByLabel('Outside').selectOption('transparent');
		await still(page, 'replacing the stops with translucent ones', () =>
			dialog.getByRole('button', { name: 'Replace the stops' }).click()
		);
		await expect(dialog.getByText(/Transparent colours make RGBA tiles/)).toBeAttached();
	});
}

test('keeps the expression dialog in place while it is written, checked and looked up', async ({ page }) => {
	let problems = 0;
	const read = gate();
	const key = (name: string, values: number) => ({
		key: name,
		features: 100,
		values: Array.from({ length: values }, (_, index) => ({ literal: `'${name}_${index}'`, count: 50 - index })),
		more: values > 10
	});
	await openNode(page, 'vector_filter_features', 'expr', "kind == 'primary'", {
		vplCheckExpression: () => ({
			problems: Array.from({ length: problems }, (_, index) => ({
				message: `problem ${index}: there is no property of that name, and no function either`,
				start: 0,
				end: 4
			})) as never,
			tokens: [],
			reads: problems ? null : { names: ['$zoom'], properties: ['kind'], scope: 'feature' }
		}),
		scanContents: async () => {
			await read.opened;
			return {
				sampled: true,
				read: 64,
				undecodable: 0,
				levels: [],
				checks: { issues: [], tilejson: null } as never,
				properties: ['streets', 'buildings'].map((layer) => ({
					layer,
					features: 100,
					keys: [key('kind', 40), key('bridge', 1), ...Array.from({ length: 25 }, (_, index) => key(`tag_${index}`, 3))]
				})) as never
			};
		}
	});
	await page.getByRole('button', { name: 'Write expr' }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByText('Reads as an expression.')).toBeVisible();
	await page.screenshot({ path: `${SHOTS}/expression-dialog.png` });

	const kind = dialog.getByRole('button', { name: 'kind', exact: true });
	await kind.scrollIntoViewIfNeeded();
	await still(page, 'picking a property', () => kind.click());
	await still(page, 'reading the layers', () => dialog.getByRole('button', { name: 'Read layers' }).click());
	// Not the chips: what was read is a longer list than what one tile showed, in an order of its own.
	await still(
		page,
		'the values arriving',
		async () => {
			await read.open();
			await expect(dialog.getByRole('button', { name: "'kind_0'" })).toBeVisible();
		},
		{ except: '.chip' }
	);
	await still(page, 'filtering', () => dialog.getByLabel('Filter properties').fill('bri'));
	await still(page, 'a filter that finds nothing', () => dialog.getByLabel('Filter properties').fill('zzz'));
	await dialog.getByLabel('Filter properties').fill('');
	await still(page, 'writing more lines than the box holds', () =>
		dialog.getByRole('textbox', { name: 'Expression for expr' }).fill("kind == 'primary' ||\n".repeat(12))
	);
	problems = 9;
	await still(page, 'a long refusal', async () => {
		await dialog.getByRole('button', { name: 'Check' }).click();
		await expect(dialog.getByText('problem 0')).toBeVisible();
	});
	await page.screenshot({ path: `${SHOTS}/expression-refused.png` });
	// Not the line that says what is pointed at: its words are the answer, each as long as it is.
	await stillThroughout(page, dialog, '.doc');
});

test('keeps the tile dialog in place from a tile to a crowded one, and when something is picked', async ({ page }) => {
	const layers = ['water', 'streets', 'buildings'];
	let every = 1;
	await openWorkbench(page, {
		dissectTile: ({ z, x, y }) =>
			({
				z,
				x,
				y,
				format: 'mvt',
				compression: 'brotli',
				storedBytes: 61_000 * every,
				rawBytes: 120_000 * every,
				layers: layers.map((name, index) => ({
					name,
					extent: 4096,
					version: 2,
					features: 10 ** (index + 1),
					vertices: 4000,
					bytes: 10_000,
					geometryBytes: 6000,
					tagBytes: 1000,
					keyBytes: 1000,
					valueBytes: 1000,
					idBytes: 500,
					otherBytes: 500,
					attributes: [{ key: 'kind', features: 10, distinct: 4, bytes: 300 }]
				})),
				features: layers.map((_, layer) => ({
					layer,
					index: 0,
					id: 7,
					kind: 'point',
					vertices: 1,
					geometryBytes: 4,
					properties: { kind: 'primary', name: 'Unter den Linden' },
					parts: [{ points: [[100 + layer * 900, 2000]], closed: false, area: null }],
					malformed: false
				})),
				every,
				issues: [],
				repair: null,
				raster: null
			}) as never
	});
	await menu(page, 'inspect-tile');
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByRole('table', { name: 'Layers' })).toBeVisible();
	await page.screenshot({ path: `${SHOTS}/tile-dialog.png` });
	await still(page, 'picking a layer', () => dialog.getByRole('button', { name: 'streets' }).click());
	await dialog.getByRole('tab', { name: /Features/ }).click();
	await still(page, 'picking a feature', () => dialog.getByRole('button', { name: 'streets #0' }).click());
	await page.screenshot({ path: `${SHOTS}/tile-dialog-picked.png` });
	every = 12;
	// Not the rows, which are another tile's features; the headers they are sorted by are the same.
	await still(
		page,
		'a crowded tile',
		async () => {
			await dialog.getByRole('button', { name: 'Go' }).click();
			await expect(dialog.getByText(/Every 12th feature/)).toBeVisible();
		},
		{ except: 'tbody' }
	);
});

test('keeps the file dialog in place: the protocol, a refused address', async ({ page }) => {
	await openLauncher(page, new FakeCore({ importOpening: () => ({ kind: null, refused: REFUSAL }) as never }));
	await page.getByRole('button', { name: /Open a file/ }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('tab', { name: 'Server' }).click();
	await page.screenshot({ path: `${SHOTS}/file-dialog-server.png` });
	await stillThroughout(page, dialog);

	await dialog.getByRole('tab', { name: 'Web address' }).click();
	const address = dialog.getByLabel('Address of a remote file');
	await expect(dialog.getByText('Loading the catalogue')).toBeHidden({ timeout: 15_000 });
	await still(page, 'half an address', () => address.fill('https:'));
	await still(page, 'a refused address', async () => {
		await address.fill('https://example.org/berlin.versatiles');
		await expect(dialog.getByRole('alert')).toContainText('could not reach');
	});
	await page.screenshot({ path: `${SHOTS}/file-dialog-refused.png` });
});

/** Opens every pane that starts folded. */
async function openPanes(page: Page, names = ['Style', 'Layers', 'Analysis']) {
	for (const name of names) {
		const header = page.getByRole('button', { name: new RegExp(`^${name}\\b`, 'i') });
		if ((await header.getAttribute('aria-expanded')) === 'false') await header.click();
	}
	await page.waitForTimeout(500);
}

/** The core's half of the Style and Layers panes: a recipe that keeps what it is told. */
function styling(from: { theme?: string; overrides?: Record<string, unknown> } = {}): Answers {
	let appearance = { type: 'vector', theme: 'colorful', recolor: {}, overrides: {}, ...from };
	const recipe = () => ({ order: [], sources: { osm: { kind: 'vectorShortbread', appearance } } }) as never;
	return {
		style: recipe,
		setStyleTheme: ({ theme }) => {
			appearance = { ...appearance, theme: theme as string };
			return recipe();
		},
		setStyleRecolor: ({ recolor }) => {
			appearance = { ...appearance, recolor: recolor as object };
			return recipe();
		},
		setLayerOverride: ({ layer, patch }) => {
			appearance = { ...appearance, overrides: { ...appearance.overrides, [layer as string]: patch } };
			return recipe();
		},
		setCrop: () => null
	};
}

test('keeps the style pane, and the one under it, in place while a theme is chosen and adjusted', async ({ page }) => {
	const core = await openWorkbench(page, styling());
	await openPanes(page, ['Style', 'Layers']);
	await page.screenshot({ path: `${SHOTS}/pane-style.png` });

	const theme = page.getByRole('combobox', { name: 'Theme' });
	await theme.scrollIntoViewIfNeeded();
	for (const name of ['colorful-dark', 'toner', 'positrino', 'classic', 'colorful']) {
		await still(page, `the theme ${name}`, () => theme.selectOption(name));
	}
	for (const label of ['Hue', 'Saturation', 'Gamma']) {
		const slider = page.getByRole('slider', { name: new RegExp(`^${label}`) });
		await slider.scrollIntoViewIfNeeded();
		await slider.focus();
		await still(page, `adjusting ${label}`, () => page.keyboard.press('ArrowRight'));
	}
	await expect(page.getByRole('button', { name: 'reset', exact: true })).toBeVisible();
	expectAllAnswered(core);
});

// The room for a message is two lines, so that it is not a gap when there is none: each has to fit in it,
// rather than hide its second half where it has to be scrolled to.
for (const [what, recipe, says] of [
	['an unknown theme', { theme: 'no-such-theme' }, /^Unknown theme/],
	[
		'changes that apply to nothing',
		{ overrides: { gone: { visible: false }, lost: { visible: false } } },
		/2\s+changes\s+to/
	],
	['the usual hint', {}, /^These apply to every colour/]
] as const) {
	test(`says what there is to say in the style pane in the room there is: ${what}`, async ({ page }) => {
		await openWorkbench(page, styling(recipe));
		await openPanes(page, ['Style']);
		const slot = page.locator('.slot', { has: page.getByText(says) });
		await expect(slot).toBeVisible();
		const hidden = await slot.evaluate((element) => element.scrollHeight - element.clientHeight);
		// A pixel is rounding; a line is fifteen.
		expect(hidden).toBeLessThanOrEqual(2);
		await slot.scrollIntoViewIfNeeded();
		await page.screenshot({ path: `${SHOTS}/style-says-${what.replaceAll(' ', '-')}.png` });
	});
}

test('keeps a layer row in place when it is changed, and when its filter does not parse', async ({ page }) => {
	const core = await openWorkbench(page, styling());
	await openPanes(page, ['Layers']);
	await page.getByRole('button', { name: 'Expand osm' }).click();
	await page.getByRole('textbox', { name: 'Filter layers' }).fill('water');
	await page
		.getByRole('button', { name: /^Filter for/ })
		.first()
		.click();
	const zooms = page.getByRole('group', { name: /^Zoom properties of/ });
	await page.getByRole('combobox', { name: /^Add a zoom property to/ }).selectOption('maxzoom');
	const zoom = zooms.getByRole('textbox', { name: /^maxzoom of/ });
	await zoom.scrollIntoViewIfNeeded();
	await still(page, 'a highest zoom, refused and then set', async () => {
		await zoom.fill('9.5');
		await expect(page.getByText('maxzoom: a whole number is expected')).toBeVisible();
		await zoom.fill('9');
		await zoom.blur();
	});
	await expect.poll(() => JSON.stringify(core.argsOf('setLayerOverride'))).toContain('"maxZoom":9');
	await expect(page.getByRole('button', { name: /^Reset .*water/ }).first()).toBeVisible();
	await page.screenshot({ path: `${SHOTS}/layer-zooms.png` });
	const filter = page.getByRole('textbox', { name: /^Filter expression for/ });
	await filter.scrollIntoViewIfNeeded();
	await still(page, 'a filter that does not parse', () => filter.fill('["==", ["get", "kind"], "a very long value'));
	await page.screenshot({ path: `${SHOTS}/pane-layers.png` });
	expectAllAnswered(core);
});

test('keeps the colour panel in place, and records one change when it is done', async ({ page }) => {
	const recorded: unknown[] = [];
	let overrides: Record<string, unknown> = {};
	// The style Studio derives, which draws the places as circles: they have a number to be coloured by.
	const recipe = () =>
		({ order: [], sources: { osm: { kind: 'vectorOther', appearance: { type: 'inspector', overrides } } } }) as never;
	const core = await openWorkbench(page, {
		style: recipe,
		setLayerOverride: ({ layer, patch }) => {
			recorded.push(patch);
			overrides = { ...overrides, [layer as string]: patch };
			return recipe();
		}
	});
	const places = page.waitForResponse((response) => /\/tiles\/osm\/4\//.test(response.url()) && response.ok());
	for (let zoom = 0; zoom < 5; zoom++) {
		await page.getByRole('button', { name: 'Zoom in' }).click();
		await page.waitForTimeout(500);
	}
	await places;
	await page.waitForTimeout(1000);
	await openPanes(page, ['Layers']);
	await page.getByRole('textbox', { name: 'Filter layers' }).fill('place_labels');
	const swatch = page.getByRole('button', { name: 'Colour of derived:place_labels:points', exact: true });
	await swatch.click();
	const panel = page.getByRole('dialog', { name: /^Colour of/ });
	const box = await panel.boundingBox();
	await panel.getByRole('tab', { name: 'By a value' }).click();
	await expect(panel.getByRole('combobox', { name: 'Value', exact: true })).toHaveValue('population');
	await page.waitForTimeout(500);
	await page.screenshot({ path: `${SHOTS}/pane-layer-colour.png` });
	for (const name of ['Smooth', 'Equal steps', 'By hand', 'Classes', 'Equal counts', 'read again']) {
		await still(page, name, () => panel.getByRole('button', { name }).click());
	}
	await still(page, 'a colour of one’s own', () => panel.getByLabel('Colour of class 3').fill('#ff0000'));
	await still(page, 'a boundary by hand', async () => {
		await panel.getByLabel('Start of class 2').fill('100000');
		await panel.getByLabel('Start of class 2').blur();
	});
	await still(page, 'a number that is no value', async () => {
		await panel.getByLabel('Also no value').fill('-999');
		await panel.getByLabel('Also no value').blur();
	});
	await page.screenshot({ path: `${SHOTS}/pane-layer-colour-own.png` });
	expect(await panel.boundingBox()).toEqual(box);
	expect(recorded).toEqual([]);

	await panel.getByRole('button', { name: 'Done' }).click();
	await expect(panel).toBeHidden();
	expect(recorded).toHaveLength(1);
	await expect(swatch).toBeFocused();

	await swatch.click();
	await panel.getByRole('tab', { name: 'One colour' }).click();
	// The map has the focus by then, as it does after it was moved to look around.
	const map = (await page.getByRole('region', { name: 'Map' }).boundingBox())!;
	await page.mouse.move(map.x + map.width - 100, map.y + map.height / 2);
	await page.mouse.down();
	await page.mouse.move(map.x + map.width - 140, map.y + map.height / 2, { steps: 4 });
	await page.mouse.up();
	await expect(panel).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(panel).toBeHidden();
	expect(recorded).toHaveLength(1);
	expectAllAnswered(core);
});

const histogram = { empty: 0, first: 8, counts: [1, 4, 9, 16, 9, 4, 1] };
const level = (at: number) => ({
	level: at,
	tiles: 4 ** at,
	bytes: 4 ** at * 20_000,
	p50: 12_000,
	p95: 340_000,
	max: 610_000,
	histogram
});

test('keeps the analysis pane in place: measured again, refused, read level by level', async ({ page }) => {
	let refused = false;
	const layer = (name: string, bytes: number) => ({
		name,
		tiles: 9,
		features: 90,
		bytes,
		geometryBytes: bytes / 2,
		propertyBytes: bytes / 4,
		tagBytes: bytes / 8,
		idBytes: bytes / 8,
		otherBytes: 0
	});
	const wait = () => new Promise((resolve) => setTimeout(resolve, 120));
	const core = await openWorkbench(page, {
		...styling(),
		measureSizes: async () => {
			await wait();
			if (refused) return refuse(REFUSAL);
			return {
				...level(6),
				levels: [0, 1, 2, 3, 4, 5, 6].map(level),
				biggest: [{ z: 6, x: 33, y: 21, bytes: 610_000 }]
			};
		},
		scanContents: async ({ full }) => {
			await wait();
			if (refused) return refuse(REFUSAL);
			const all = ['water', 'land', 'streets', 'buildings', 'pois'];
			return {
				sampled: !full,
				read: full ? 5461 : 64,
				undecodable: 0,
				levels: [0, 3, 6].map((at, index) => ({
					level: at,
					tiles: 4 ** at,
					read: full ? 4 ** at : Math.min(4 ** at, 30),
					layers: all.slice(0, 1 + index * 2).map((name, place) => layer(name, 1000 * (place + 1)))
				})),
				checks: { issues: [], tilesWithIssues: 0, tilejson: null },
				properties: []
			};
		}
	});
	await openPanes(page, ['Analysis']);
	const pane = page.locator('section', { has: page.getByRole('heading', { name: 'Tile sizes' }) }).last();
	// The first time, the figures open under the button that asks for them: the button is what stays.
	const measure = page.getByRole('button', { name: /^Measur/ });
	const before = await measure.boundingBox();
	await measure.click();
	await expect(page.getByRole('table', { name: 'Biggest tiles' })).toBeVisible();
	const { x, y } = (await measure.boundingBox())!;
	expect({ x, y }).toEqual({ x: before!.x, y: before!.y });

	const read = page.getByRole('button', { name: /^Read (layers|again)/ });
	await read.click();
	await expect(page.getByRole('table', { name: 'Layers' })).toBeVisible();
	await page.screenshot({ path: `${SHOTS}/pane-analysis.png` });

	const level0 = page.getByRole('combobox', { name: 'Zoom' });
	await level0.scrollIntoViewIfNeeded();
	for (const value of ['0', '3', '6', '']) {
		// Not the rows: the heaviest layer is first, and which that is depends on the level.
		await still(page, `the layers of level ${value || 'all'}`, () => level0.selectOption(value), { except: 'tbody' });
	}
	const every = page.getByRole('button', { name: 'Read every tile' });
	await every.scrollIntoViewIfNeeded();
	await still(page, 'reading every tile', async () => {
		await every.click();
		await expect(page.getByText('Every tile read')).toBeVisible();
	});
	refused = true;
	await measure.scrollIntoViewIfNeeded();
	await still(page, 'a refused measurement', async () => {
		await measure.click();
		await expect(pane.getByRole('alert')).toBeVisible();
	});
	expectAllAnswered(core);
});

test('keeps the panes in place while the map is built again, however long it takes', async ({ page }) => {
	const core = await openWorkbench(page, {
		...styling(),
		forgetBuilds: () => undefined,
		mountGraph: async (args) => {
			await new Promise((resolve) => setTimeout(resolve, 300));
			return OSM_PROJECT.mountGraph!(args);
		}
	});
	await openPanes(page);
	const asked = core.argsOf('mountGraph').length;
	await still(page, 'reloading the map', async () => {
		await menu(page, 'reload-map');
		await expect.poll(() => core.argsOf('mountGraph').length).toBeGreaterThan(asked);
		await page.waitForTimeout(800);
	});
	expectAllAnswered(core);
});

test('keeps the pipeline pane in place: pointed at, cropped, and typed wrong', async ({ page }) => {
	const osm = await OSM_PROJECT.graph!({});
	const span = { start: 0, end: 14 };
	const core = await openWorkbench(page, styling());
	await page.getByRole('button', { name: /^Crop/ }).click();
	const pane = page.locator('section', { has: page.getByRole('button', { name: 'Export tiles…' }) }).last();
	await page.screenshot({ path: `${SHOTS}/pane-pipeline.png` });
	await stillThroughout(page, pane);
	await still(page, 'half a bounding box', async () => {
		await pane.getByRole('spinbutton', { name: 'W' }).fill('13');
		await expect(pane.getByText('A bounding box needs all four edges')).toBeVisible();
	});
	expectAllAnswered(core);

	// The same words, with two things wrong with them: what is wrong is said under the editor.
	const heights: (number | undefined)[] = [];
	for (const diagnostics of [
		[],
		[
			{ message: 'from_container is missing a parameter', span },
			{ message: REFUSAL, span }
		]
	]) {
		const other = await page.context().newPage();
		await openWorkbench(other, { ...styling(), graph: () => ({ ...osm, diagnostics }) as never });
		await other.getByRole('tab', { name: 'VPL' }).click();
		await other.waitForTimeout(300);
		heights.push((await other.getByRole('button', { name: 'Export tiles…' }).boundingBox())?.y);
		if (diagnostics.length > 0) await other.screenshot({ path: `${SHOTS}/pane-vpl-problems.png` });
		await other.close();
	}
	expect(heights[1]).toBe(heights[0]);
});

/** `from_stacked [ from_container filename=a, … ]`, as the core draws the tree of it. */
function stackOf(files: string[]) {
	const head = 'from_stacked [ ';
	let at = head.length;
	const sources = files.map((file) => {
		const start = at;
		const value = start + 'from_container filename='.length;
		const span = { start, end: value + file.length };
		at = span.end + 2;
		const property = {
			key: 'filename',
			keySpan: { start: start + 15, end: value - 1 },
			value: { kind: 'single', quote: 'none', value: file, span: { start: value, end: span.end } },
			span: { start: start + 15, end: span.end }
		};
		const nameSpan = { start, end: start + 14 };
		const node = { name: 'from_container', nameSpan, span, properties: [property], sources: [], sourcesSpan: null };
		return { nodes: [node], span };
	});
	const text = `${head}${files.map((file) => `from_container filename=${file}`).join(', ')} ]`;
	const span = { start: 0, end: text.length };
	const nameSpan = { start: 0, end: 12 };
	const node = { name: 'from_stacked', nameSpan, span, properties: [], sources, sourcesSpan: { start: 13, end: at } };
	return { text, pipeline: { nodes: [node], span } };
}

test('draws the sources of a stack whole', async ({ page }) => {
	const osm = await OSM_PROJECT.graph!({});
	const stack = stackOf(['aerial.versatiles', 'satellite.versatiles']);
	await openWorkbench(page, { graph: () => ({ ...osm, ...stack, tokens: [] }) as never });
	for (const name of ['source 1', 'source 2', 'another source']) {
		const source = page.getByRole('region', { name, exact: true });
		await expect(source).toBeVisible();
		const cut = await source.evaluate((element) => element.scrollHeight - element.clientHeight);
		expect(cut, `${name} has room for what is in it`).toBe(0);
	}
});

test('keeps the sources of a stack in place while pointed at, and moves one with the keyboard', async ({ page }) => {
	const osm = await OSM_PROJECT.graph!({});
	let files = ['aerial.versatiles', 'hamburg.versatiles', 'satellite.versatiles'];
	const view = () => ({ ...osm, ...stackOf(files), tokens: [] }) as never;
	const core = await openWorkbench(page, {
		graph: view,
		vplMoveSource: ({ from, to }) => {
			files = [...files];
			files.splice(Number(to), 0, ...files.splice(Number(from), 1));
			return stackOf(files).text;
		},
		setGraph: view
	});
	const pane = page.locator('section', { has: page.getByRole('button', { name: 'Export tiles…' }) }).last();
	const source = (index: number) => pane.getByRole('region', { name: `source ${index}`, exact: true });
	await expect(source(1)).toContainText('on top');
	await page.screenshot({ path: `${SHOTS}/pane-sources.png` });
	await stillThroughout(page, source(1));

	await source(2).getByRole('button', { expanded: true }).click();
	await page.waitForTimeout(300);
	await page.screenshot({ path: `${SHOTS}/pane-sources-folded.png` });
	const heading = (index: number) => source(index).locator('.slot-head').boundingBox();
	expect((await heading(2))?.height, 'folding leaves the heading as it is').toBe((await heading(1))?.height);

	// The key again moves it on: the focus has gone with it, and so has the fold.
	await source(3).getByRole('button', { name: 'Move source 3 up' }).focus();
	await page.keyboard.press('Enter');
	await expect(source(2).getByRole('button', { name: 'Move source 2 up' })).toBeFocused();
	await expect(source(3).getByRole('button', { expanded: false })).toBeVisible();
	await page.keyboard.press('Enter');
	await expect(source(1).getByRole('button', { name: 'Move source 1 down' })).toBeFocused();
	expect(files).toEqual(['satellite.versatiles', 'aerial.versatiles', 'hamburg.versatiles']);
	expectAllAnswered(core);
});

test('combines a source with another from the rail, and asks for the second at once', async ({ page }) => {
	const osm = await OSM_PROJECT.graph!({});
	let files: string[] = [];
	const marked = [{ message: "'from_stacked' needs at least two sources", span: { start: 0, end: 12 } }];
	const view = () =>
		(files.length === 0
			? osm
			: { ...osm, ...stackOf(files), tokens: [], diagnostics: files.length < 2 ? marked : [] }) as never;
	const become = (next: string[]) => () => stackOf((files = next)).text;
	const [first] = (await OSM_PROJECT.graphs!({})) as { name: string }[];
	const graphs = [first, { ...first, id: 99, name: 'hamburg', enabled: false }];
	const core = await openWorkbench(page, {
		graph: view,
		graphs: () => graphs as never,
		insertPipeline: () => {
			files = ['osm.versatiles', 'hamburg.versatiles'];
			return view();
		},
		vplCombine: become(['osm.versatiles']),
		vplRemoveSource: become(['osm.versatiles']),
		vplKeepSource: () => {
			files = [];
			return 'from_container';
		},
		setGraph: view
	});
	const pane = page.locator('section', { has: page.getByRole('button', { name: 'Export tiles…' }) }).last();
	await pane.getByRole('button', { name: '+ operation…' }).click();
	await page.getByRole('option', { name: 'from_stacked', exact: true }).hover();
	await page.screenshot({ path: `${SHOTS}/combine-menu.png` });
	await page.getByRole('option', { name: 'from_stacked', exact: true }).click();

	const menu = page.getByRole('listbox', { name: '+ source…' });
	await expect(menu).toBeInViewport({ ratio: 0.99 });
	await expect(page.getByRole('textbox', { name: '+ source…' })).toBeFocused();
	await expect(pane.getByRole('img', { name: /two sources/ })).toHaveCount(0);
	// What the map and the other panes do with the edit comes after it, and must not take the list away.
	await page.waitForTimeout(800);
	await page.screenshot({ path: `${SHOTS}/combine-second.png` });
	// A file asks which, and no file leaves one source, which is when that is said.
	await menu.getByRole('option', { name: 'VPL file…' }).click();
	const dialog = page.getByRole('dialog', { name: 'Insert a Pipeline' });
	await expect(dialog).toBeVisible();
	await expect(pane.getByRole('img', { name: /two sources/, includeHidden: true })).toHaveCount(0);
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(pane.getByRole('img', { name: /two sources/ })).toBeVisible();

	await pane.getByRole('button', { name: '+ source…' }).click();
	await menu.getByRole('option', { name: 'hamburg' }).click();
	await expect(pane.getByRole('region', { name: 'source 2' })).toBeVisible();
	expect(core.argsOf('insertPipeline')).toMatchObject([{ from: { graph: 99 } }]);

	await pane.getByRole('button', { name: 'Remove source 2' }).click();
	await expect(pane.getByRole('img', { name: /two sources/ })).toBeVisible();
	await expect(menu, 'nobody asked for a source this time').toHaveCount(0);
	await page.screenshot({ path: `${SHOTS}/combine-alone.png` });
	await pane.getByRole('button', { name: 'Keep source 1 alone' }).click();
	await expect(pane.getByRole('region', { name: 'source 1' })).toHaveCount(0);
	expectAllAnswered(core);
});

test('keeps the status bar in place: a job, its progress, a count of problems', async ({ page }) => {
	const core = await openWorkbench(page);
	const [{ channel }] = core.argsOf('subscribeJobs') as { channel: string }[];
	let index = 0;
	/** What the core sends down the channel the page subscribed with. */
	const job = (message: unknown) =>
		page.evaluate(
			([id, body]) =>
				(
					window as never as { __TAURI_INTERNALS__: { runCallback: (id: number, data: unknown) => void } }
				).__TAURI_INTERNALS__.runCallback(id as number, body),
			[Number(String(channel).split(':')[1]), { index: index++, message }]
		);
	const bar = page.locator('.strip');
	const running = (id: number) => ({
		id,
		label: `Writing part-${id}.versatiles`,
		lane: 'queued',
		state: { kind: 'running' },
		fraction: null,
		done: null,
		total: null,
		rate: null,
		etaSeconds: null,
		message: '',
		logLines: 0
	});
	await still(page, 'a job starting', async () => {
		await job({ kind: 'added', job: running(1) });
		await expect(bar.getByRole('button', { name: 'Cancel' })).toBeVisible();
	});
	await still(page, 'its progress', async () => {
		for (const fraction of [0.1, 0.5, 0.95]) {
			const done = fraction * 1e6;
			await job({
				kind: 'progress',
				id: 1,
				fraction,
				done,
				total: 1e6,
				rate: done,
				etaSeconds: 4000 * (1 - fraction),
				message: 'Writing tiles'
			});
			await page.waitForTimeout(60);
		}
	});
	await still(page, 'ten more jobs', async () => {
		for (let id = 2; id < 12; id++) await job({ kind: 'added', job: running(id) });
		await expect(bar.getByRole('button', { name: 'Jobs (11)' })).toBeVisible();
	});
	await still(page, 'eleven problems', async () => {
		for (let count = 1; count <= 11; count++) {
			await page.evaluate(
				(text) => void setTimeout(() => Promise.reject(new Error(text))),
				`problem of kind ${'x'.repeat(count)}`
			);
			await page.waitForTimeout(30);
		}
		await expect(bar.getByRole('button', { name: 'Problems (11)' })).toBeVisible();
	});
	await page.screenshot({ path: `${SHOTS}/status-bar-busy.png` });
	await still(page, 'the jobs finishing', async () => {
		for (let id = 1; id < 12; id++) await job({ kind: 'finished', id });
		await expect(bar.getByRole('button', { name: 'Jobs', exact: true })).toBeVisible();
	});
});

test('keeps the workbench in place wherever the pointer goes', async ({ page }) => {
	const core = await openWorkbench(page, styling());
	await openPanes(page);
	await stillThroughout(page, page.locator('body'), undefined, { operate: false });
	expectAllAnswered(core);
});

test('shows every background without scrolling', async ({ page }) => {
	await openWorkbench(page);
	await page.getByRole('button', { name: 'Background map' }).click();
	const panel = page.locator('.popover', { has: page.getByRole('button', { name: 'Satellite only' }) });
	await expect(panel.getByRole('button', { name: 'Satellite only' })).toBeInViewport({ ratio: 1 });
	expect(await panel.evaluate((element) => element.scrollHeight - element.clientHeight)).toBe(0);
	await page.screenshot({ path: `${SHOTS}/backgrounds.png` });
});

// Only in a browser: which element a click moves the focus to, and what a number box holds that is no
// number, are the browser's to say.
test('keeps a new parameter while its own helper is used', async ({ page }) => {
	await openNode(page, 'raster_mask', 'geojson', 'land.geojson');
	const node = page.locator('.node');
	await node.getByRole('button', { name: '+ parameter…' }).click();
	await page.getByRole('option', { name: /^buffer/ }).click();
	const line = node.locator('.arg', { hasText: 'buffer' });
	await line.getByRole('textbox').focus();
	await line.getByRole('button', { name: 'Set buffer per zoom' }).click();
	await expect(page.getByRole('dialog')).toBeVisible();
	await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
	await expect(line).toBeVisible();
});

test('puts the old number back when what was typed is none', async ({ page }) => {
	await openNode(page, 'raster_levels', 'gamma', '1.5');
	const box = page.locator('.node').getByRole('spinbutton');
	await box.fill('');
	await box.pressSequentially('-');
	await box.blur();
	await expect(box).toHaveValue('1.5');
});
