// @vitest-environment jsdom

/**
 * The help popover: what it shows, and the link to the whole text when there is one.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { openUrl } from '@tauri-apps/plugin-opener';
import { readFileSync } from 'node:fs';
import Help from './Help.svelte';
import { dismiss, pin, type HelpContent } from '../state/help.svelte';
import { VPL_REFERENCE } from './repository';

vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn().mockResolvedValue(undefined) }));

beforeEach(() => {
	dismiss();
	vi.mocked(openUrl).mockClear();
});
afterEach(cleanup);

function show(content: HelpContent) {
	document.body.innerHTML = '<div class="sidebar"><button id="t">?</button></div>';
	render(Help);
	pin(content, document.getElementById('t')!);
	flushSync();
}

describe('the reference link', () => {
	it('opens the page in the browser, not in the window', async () => {
		const reference = `${VPL_REFERENCE}dem_contour.html`;
		show({ title: 'dem_contour', summary: 'transforms tiles', body: 'Contour lines.', reference });

		const link = screen.getByRole('link', { name: 'Full reference' });
		const event = new MouseEvent('click', { bubbles: true, cancelable: true });
		await fireEvent(link, event);

		expect(event.defaultPrevented).toBe(true);
		expect(openUrl).toHaveBeenCalledWith(reference);
	});

	it('is not there for help that is already the whole text', () => {
		show({ title: 'bbox', summary: 'text · optional', body: 'A parameter.' });
		expect(screen.queryByRole('link')).toBeNull();
	});

	// The opener refuses a URL outside its scope without a word, so a link that drifted from the
	// capability would look fine and open nothing.
	it('stays inside the scope the opener allows', () => {
		const capability = JSON.parse(readFileSync('src-tauri/capabilities/default.json', 'utf8'));
		const opener = capability.permissions.find(
			(p: string | { identifier: string }) => typeof p === 'object' && p.identifier === 'opener:allow-open-url'
		);
		const scopes: string[] = opener.allow.map((entry: { url: string }) => entry.url);
		expect(scopes).toContain(`${VPL_REFERENCE}*`);
	});
});
