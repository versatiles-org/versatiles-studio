/**
 * Nothing moves unless the user opens, closes, adds, removes, resizes or scrolls something
 * (`docs/ui.md`) - held by doing everything else and looking (see `still.ts`).
 */

import { expect, test, type Page } from '@playwright/test';
import { FakeCore, OSM_PROJECT, refuse, type Answers } from './core';
import { SHOTS, emit, expectAllAnswered, openLauncher, openWorkbench } from './harness';
import { moves, still, stillThroughout } from './still';

const menu = (page: Page, item: string) => emit(page, 'studio://menu', item);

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
			return sizes.map((size, index) => ({ id: `noto_sans_${index}`, bytes: size * 1e6, installed: index % 3 === 0 }));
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
					keys: [key('kind', 40), key('bridge', 1), ...Array.from({ length: 60 }, (_, index) => key(`tag_${index}`, 3))]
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
