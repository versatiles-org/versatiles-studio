/**
 * A file that is read only in part says so (S6.8).
 *
 * versatiles-rs skips a row it cannot place and warns about it, on a thread no window is waiting for.
 * Unit tests cover the listener and the window's half; only the application shows that the warning
 * gets from one to the other.
 */

import { resolve } from 'node:path';
import { browser, expect, $ } from '@wdio/globals';
import { invoke, openProject } from '../support';

/** Two places, and one whose longitude is a question mark. */
const PLACES = resolve(import.meta.dirname, '../fixtures/places.vpl');

/** Waits for the bar's button to say how many problems there are. */
async function counted(count: number): Promise<void> {
	await $(`button*=Problems (${count})`).waitForDisplayed({
		timeout: 20_000,
		timeoutMsg: `the bar never said there are ${count}`
	});
}

before(() => openProject(PLACES));

describe('a CSV with a row that has no place', () => {
	it('is counted in the bar, and named in the list', async () => {
		await counted(1);
		await $('button*=Problems (1)').click();
		await expect($('.message[title*="places.csv had 1 unreadable row(s)"]')).toBeDisplayed();
	});

	// Straight to the core, past everything in this window that counts: what moves the number is the
	// core saying that there is something new.
	it('is joined by what the core records later', async () => {
		const report = { level: 'warn', origin: 'core', message: 'said behind the window', detail: null };
		await invoke('log_diagnostic', { report });
		await counted(2);
		await browser.waitUntil(async () => $('.message[title="said behind the window"]').isDisplayed(), {
			timeout: 10_000,
			timeoutMsg: 'the open list never showed it'
		});
	});
});
