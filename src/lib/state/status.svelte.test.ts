import { beforeEach, describe, expect, it, vi } from 'vitest';

// The bar keeps a failure for as long as the next one takes to arrive; the log keeps it for the
// session, which is what a person writing an issue an hour later has to work from (S6.8).
const ipc = vi.hoisted(() => ({
	logDiagnostic: vi.fn(async () => 1),
	diagnostics: vi.fn(async () => []),
	clearDiagnostics: vi.fn(async () => null)
}));
vi.mock('../ipc/commands', () => ipc);

const { status } = await import('./status.svelte');

beforeEach(() => vi.clearAllMocks());

describe('what the bar says', () => {
	it('reports a plain message as itself', () => {
		status.fail('no such file');
		expect(status.current).toEqual({ kind: 'error', message: 'no such file' });
	});

	// `String({ message: 'x' })` is `"[object Object]"`, which is what the bar used to say whenever
	// an error arrived as an object - one call site had learnt to unwrap it and seventeen had not.
	it('unwraps an error object rather than stringifying it', () => {
		status.fail(new Error('opening berlin.mbtiles'));
		expect(status.current).toEqual({ kind: 'error', message: 'opening berlin.mbtiles' });

		status.fail({ message: 'from the core' });
		expect(status.current).toEqual({ kind: 'error', message: 'from the core' });
	});

	// A plain busy message has no bar, because some of them are done already ("Saved x"); a wait
	// asks for the moving one.
	it('marks a wait, and only a wait, for the moving bar', () => {
		status.busy('Saved x.vpl');
		expect(status.current).toEqual({ kind: 'busy', message: 'Saved x.vpl' });
		status.waiting('Opening planet.pmtiles…');
		expect(status.current).toEqual({ kind: 'busy', message: 'Opening planet.pmtiles…', waiting: true });
		status.settle();
		expect(status.current).toEqual({ kind: 'idle' });
	});

	// Opening a large container reads its index, then computes its pyramid. The bar fills for each,
	// and the message stays the one the wait began with (#21).
	it('fills a wait with how far it has got, keeping its message', () => {
		status.waiting('Opening planet.pmtiles…');
		status.advance('reading the tile index', 0.426);
		expect(status.current).toEqual({
			kind: 'busy',
			message: 'Opening planet.pmtiles…',
			waiting: true,
			fraction: 0.426,
			detail: 'reading the tile index · 42%'
		});

		// MBTiles cannot say how many tiles its pyramid has, so the bar goes back to moving.
		status.advance('computing the tile pyramid', null);
		expect(status.current).toEqual({
			kind: 'busy',
			message: 'Opening planet.pmtiles…',
			waiting: true,
			detail: 'computing the tile pyramid'
		});
	});

	// Progress can arrive after the wait it belonged to, and must not draw a bar under a message
	// about something else, or over a failure.
	it('ignores progress when nothing is waiting', () => {
		status.busy('Saved x.vpl');
		status.advance('reading the tile index', 0.5);
		expect(status.current).toEqual({ kind: 'busy', message: 'Saved x.vpl' });

		status.fail('it broke');
		status.advance('reading the tile index', 0.5);
		expect(status.current).toEqual({ kind: 'error', message: 'it broke' });
	});

	it('settles a busy message', () => {
		status.busy('Opening…');
		expect(status.current.kind).toBe('busy');
		status.settle();
		expect(status.current).toEqual({ kind: 'idle' });
	});

	// An error is a state somebody has to read. An operation finishing after one has landed must not
	// wipe it - the failure is the more important of the two things the bar could be saying.
	it('does not let a finishing operation wipe an error', () => {
		status.fail('it broke');
		status.settle();
		expect(status.current).toEqual({ kind: 'error', message: 'it broke' });
	});

	// A build that failed and then succeeded: the error was right at the time, and is not any more (#41).
	it('takes back the failure of a build once that graph builds', () => {
		status.fail('no georeferencing', 1);
		status.settle();
		status.settle(2);
		expect(status.current).toEqual({ kind: 'error', message: 'no georeferencing' });
		status.settle(1);
		expect(status.current).toEqual({ kind: 'idle' });
	});

	it('keeps a failure from elsewhere whatever builds, also one that came after a failed build', () => {
		status.fail('no georeferencing', 1);
		status.fail('could not save');
		status.settle(1);
		expect(status.current).toEqual({ kind: 'error', message: 'could not save' });
	});

	it('records every failure it shows, with the detail the bar has no room for', async () => {
		status.fail(new Error('opening berlin.mbtiles'));

		// Awaited, because reporting is queued: a bar that waited on the core before it could show a
		// failure would put an IPC round trip in front of every error message.
		await vi.waitFor(() => expect(ipc.logDiagnostic).toHaveBeenCalledTimes(1));
		const [reported] = ipc.logDiagnostic.mock.calls[0] as unknown as [
			{ level: string; origin: string; message: string; detail: string | null }
		];
		expect(reported.level).toBe('error');
		expect(reported.origin).toBe('webview');
		expect(reported.message).toBe('opening berlin.mbtiles');
		// The stack is the half a status bar cannot show and a bug report cannot do without.
		expect(reported.detail).toContain('opening berlin.mbtiles');
	});

	it('carries a fraction when there is one to show', () => {
		status.busy('Writing…', 0.4);
		expect(status.current).toEqual({ kind: 'busy', message: 'Writing…', fraction: 0.4 });
		status.dismiss();
	});
});

/**
 * A chain in a bar that fits eighty characters ([Q59]).
 *
 * The core's errors arrive as a context stack joined with `": "`, and the eighty characters that
 * survived truncation were the layers every failure has in common - so the bar reported the same
 * thing whatever had gone wrong.
 */
describe('an error that arrives as a context chain', () => {
	const CHAIN =
		'Failed to build pipeline from VPL: Failed to create read operation from VPL node: ' +
		'error sending request for url (https://example.org/tiles.json): Connection reset by peer';

	it('says the cause in the bar', () => {
		status.fail(new Error(CHAIN));
		expect(status.current).toEqual({
			kind: 'error',
			message: 'Connection reset by peer',
			full: CHAIN
		});
	});

	// Nothing is only in the problems panel: the bar's tooltip carries what the line was cut from.
	it('keeps the whole of it for the tooltip', () => {
		status.fail(new Error(CHAIN));
		expect((status.current as { full?: string }).full).toBe(CHAIN);
	});

	// Every core failure arrives named after its command, and that was all its detail said (#38).
	it('records the whole chain next to the command it came from', async () => {
		const { CommandFailed } = await import('../ipc/failure');
		status.fail(new CommandFailed('mountGraph', CHAIN));
		await vi.waitFor(() => expect(ipc.logDiagnostic).toHaveBeenCalledTimes(1));
		expect(ipc.logDiagnostic.mock.calls[0]).toEqual([
			{
				level: 'error',
				origin: 'webview',
				message: 'Connection reset by peer',
				detail: `${CHAIN}\nwhile calling mountGraph`
			}
		]);
	});

	it('does not repeat a chain its stack already starts with', async () => {
		status.fail(new Error(CHAIN));
		await vi.waitFor(() => expect(ipc.logDiagnostic).toHaveBeenCalledTimes(1));
		const [{ detail }] = ipc.logDiagnostic.mock.calls[0] as unknown as [{ detail: string }];
		expect(detail.split(CHAIN)).toHaveLength(2);
	});

	// A parse error is already one short sentence, and a tooltip repeating the line helps nobody.
	it('leaves an ordinary failure exactly as it was', () => {
		status.fail(new Error("expected '=', got end of input"));
		expect(status.current).toEqual({ kind: 'error', message: "expected '=', got end of input" });
	});
});
