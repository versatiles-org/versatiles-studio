/**
 * The launcher, as a page: its doors, its footer, and what it looks like.
 */

import { expect, test } from '@playwright/test';
import { FakeCore } from './core';
import { SHOTS, emit, expectAllAnswered, openLauncher } from './harness';

test('offers three doors and says what it is', async ({ page }) => {
	const core = await openLauncher(page, new FakeCore({ appVersion: () => '0.7.0' }));

	await expect(page.locator('button.door strong')).toHaveText([
		'Open a file',
		'Open a project folder',
		'New empty project'
	]);
	await expect(page.locator('footer')).toHaveText(/VersaTiles Studio 0\.7\.0 · beta/);
	await page.screenshot({ path: `${SHOTS}/launcher.png` });
	expectAllAnswered(core);
});

// Fonts and updates are Studio's, not a project's, so this window answers for them too - and says itself
// when a conversion fails, having no status bar to say it.
test('opens the fonts from the menu, and says why a conversion failed', async ({ page }) => {
	const core = await openLauncher(
		page,
		new FakeCore({
			fontFamilies: () => [{ id: 'lato', name: 'lato', bytes: 8e6, installed: false, own: false }],
			addFonts: () => []
		})
	);
	core.plugins['plugin:dialog|open'] = () => ['/home/anna/Acme.ttf'];
	await emit(page, 'studio://menu', 'fonts');
	const dialog = page.getByRole('dialog', { name: 'Fonts' });
	await expect(dialog.getByText('lato')).toBeVisible();
	await dialog.getByRole('button', { name: 'Add font files…' }).click();
	await expect.poll(() => core.argsOf('addFonts')).toEqual([{ paths: ['/home/anna/Acme.ttf'] }]);

	const [{ channel }] = core.argsOf('subscribeJobs') as { channel: string }[];
	const send = (index: number, message: unknown) =>
		page.evaluate(
			([id, body]) =>
				(
					window as never as { __TAURI_INTERNALS__: { runCallback: (id: number, data: unknown) => void } }
				).__TAURI_INTERNALS__.runCallback(id as number, body),
			[Number(String(channel).split(':')[1]), { index, message }]
		);
	const job = { id: 1, label: 'Converting acme_bold', state: { kind: 'running' }, message: '', logLines: 0 };
	await send(0, { kind: 'added', job });
	await expect(dialog.getByText('Converting acme_bold…')).toBeVisible();
	await send(1, { kind: 'failed', id: 1, error: 'the disk is full' });
	await expect(dialog.getByRole('alert')).toHaveText('Converting acme_bold: the disk is full');
	await page.setViewportSize({ width: 880, height: 580 });
	await page.screenshot({ path: `${SHOTS}/launcher-fonts.png` });

	await dialog.getByRole('button', { name: 'Done' }).click();
	await expect(dialog).toHaveCount(0);
	expectAllAnswered(core);
});
