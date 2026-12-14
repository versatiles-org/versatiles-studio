/**
 * Nothing moves unless the user opens, closes, adds, removes, resizes or scrolls something
 * (`docs/ui.md`) - held by doing everything else and looking (see `still.ts`).
 */

import { expect, test, type Page } from '@playwright/test';
import { OSM_PROJECT, refuse, type Answers } from './core';
import { SHOTS, expectAllAnswered, openWorkbench } from './harness';
import { moves, still } from './still';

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
