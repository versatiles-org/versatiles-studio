/**
 * What the application is doing, shown along the bottom ([Q24](../../../docs/decisions.md)).
 *
 * **Here rather than in `App.svelte` because eighteen places wrote it.** Every operation that takes
 * a moment says so, and every one that fails says that - so a status write is the one thing almost
 * every other module needs. Left in the component, each of those modules would have had to be handed
 * a callback to reach it; a module they can import instead is the difference between five clean
 * extractions and five with a constructor argument nobody wants.
 *
 * **Errors live here too.** An error is a state the application is in, which is exactly what a
 * status bar is for, and covering the map to say so was never a good trade.
 *
 * The `Status` shape stays with `StatusBar`, which is what renders it.
 */

import type { Status } from '../shell/StatusBar.svelte';
import { describe, record } from './diagnostics.svelte';
import { headline } from '../common/message';

let current = $state<Status>({ kind: 'idle' });

/** The graph whose build the error in the bar came from, or `null` for any other failure (#41). */
let failed: number | null = null;

export const status = {
	get current(): Status {
		return current;
	},

	/** Says what is happening, with an optional fraction for a progress bar. */
	busy(message: string, fraction?: number): void {
		current = fraction === undefined ? { kind: 'busy', message } : { kind: 'busy', message, fraction };
	},

	/**
	 * Says what is happening, with a moving bar because nothing can say how far along it is.
	 *
	 * For a wait that can be long - opening a remote container reads its whole index first - so the
	 * bar shows the app is working rather than stuck. `advance` fills it once there is something to
	 * fill it with.
	 */
	waiting(message: string): void {
		current = { kind: 'busy', message, waiting: true };
	},

	/**
	 * Says how far a wait has got, keeping its message: "Opening planet.pmtiles…" stays, and the
	 * step and its percentage go beside it (#21).
	 *
	 * **Only a wait.** Progress that arrives after the wait has ended, or after it failed, belongs to
	 * nothing on screen any more.
	 */
	advance(step: string, fraction: number | null): void {
		if (current.kind !== 'busy' || !current.waiting) return;
		const { message } = current;
		if (fraction === null) {
			current = { kind: 'busy', message, waiting: true, detail: step };
		} else {
			current = { kind: 'busy', message, waiting: true, fraction, detail: `${step} · ${Math.floor(fraction * 100)}%` };
		}
	},

	/**
	 * Quiets a "busy" that has finished.
	 *
	 * **Only a busy one.** An error is a state somebody has to read and dismiss, and an operation
	 * finishing after one has landed must not wipe it - the failure is the more important of the two
	 * things the bar could be saying.
	 *
	 * **Except the failure this operation has put right** (#41). `built` is the graph that has just
	 * been built: an error from an earlier build of it is no longer true, and beside a map that draws
	 * it reads as if something were still broken. The problems panel keeps the record.
	 */
	settle(built: number | null = null): void {
		const resolved = current.kind === 'error' && built !== null && failed === built;
		if (current.kind === 'busy' || resolved) current = { kind: 'idle' };
	},

	/**
	 * Reports a failure.
	 *
	 * Takes `unknown` because every caller is a `catch`, and narrowing at each of eighteen call sites
	 * is eighteen chances to narrow it differently.
	 *
	 * **Unwraps `.message` here rather than at the call site.** `String({ message: 'no such file' })`
	 * is `"[object Object]"`, which is what the bar said whenever an error arrived as an object - one
	 * call site had learnt to unwrap it and the other seventeen had not. Deciding how an error
	 * becomes text is this function's job, and there is one of it.
	 *
	 * **And records it, for the same reason there is one of it.** Every `catch` in the application
	 * already comes here, so this is where a failure can be kept without nineteen call sites each
	 * remembering to keep it - and the bar shows one line and then loses it to the next failure,
	 * which is no use to anybody writing an issue an hour later (S6.8).
	 *
	 * `graph` is the graph whose build failed, so that building it can take this back - see `settle`.
	 */
	fail(error: unknown, graph: number | null = null): void {
		failed = graph;
		const { message, detail } = describe(error);
		// **The bar gets the cause; the panel gets the chain** ([Q59]). The core's errors arrive as a
		// context stack joined with `": "`, and a bar that fits eighty characters was keeping the
		// eighty every failure has in common while cutting off the part that differs. Nothing is lost:
		// the whole message is the bar's `title`, and the problems panel is built for the long version.
		const line = headline(message);
		// `full` only when something was cut, so an ordinary one-sentence failure is the same shape it
		// has always been and no tooltip repeats what is already on screen.
		current = line === message ? { kind: 'error', message } : { kind: 'error', message: line, full: message };
		// **The chain goes first in the detail, whatever else is there.** Every failure of the core
		// already has a detail - the command it came from - so a chain kept only where there was none
		// was kept for none of them, and a report said `''` and nothing more (#38). A stack starts with
		// its own message, and does not need it twice.
		const whole = line === message || detail?.includes(message) ? null : message;
		record({
			level: 'error',
			origin: 'webview',
			message: line,
			detail: [whole, detail].filter(Boolean).join('\n') || null
		});
	},

	/** Clears whatever it is saying - the dismiss button, and nothing else. */
	dismiss(): void {
		current = { kind: 'idle' };
	}
};
