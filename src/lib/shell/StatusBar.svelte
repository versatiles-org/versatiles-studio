<script lang="ts" module>
	// What the application is doing, along the bottom of the window (Q24).
	//
	// Two things share this strip, because they are the same question asked at two scales: what is
	// happening *now* (a message, a progress bar, a failure), and what has happened this session
	// (the job list, expanded upward). S3.1 filled in the second.
	//
	// Errors land here rather than floating over the map: an error is a state the application is
	// in, which is exactly what a status bar is for, and covering the map to say so was never a
	// good trade.
	export type Status =
		| { kind: 'idle' }
		/**
		 * `waiting` asks for the moving bar when there is no `fraction` to fill one with: something is
		 * under way, it may take a while, and nothing can say how far it has got. Not every busy
		 * message is that - "Saved x" is one too - so it is asked for rather than assumed.
		 *
		 * `detail` is the step under way, such as "reading the tile index · 42%", shown beside the
		 * message where a job's pace goes.
		 */
		| { kind: 'busy'; message: string; fraction?: number; waiting?: boolean; detail?: string }
		/**
		 * `message` is the line to show - the cause of a chain rather than the whole of it ([Q59]) -
		 * and `full` is what it was cut from, for the tooltip. Equal when there was nothing to cut.
		 */
		| { kind: 'error'; message: string; full?: string };

	/**
	 * Which panel the bar has expanded, if any.
	 *
	 * **One at a time.** Both expand upward from the same strip, and two of them open would push the
	 * map into a letterbox - and they answer different questions anyway: what ran, and what broke.
	 *
	 * **Module state, because the bar is not the only thing that opens these.** Help → Problems… does
	 * too, and the menu has no component to reach through. There is one status bar per window, so a
	 * value shared across instances is shared with nothing.
	 */
	let expanded = $state<'jobs' | 'problems' | null>(null);

	export const panels = {
		get current(): 'jobs' | 'problems' | null {
			return expanded;
		},
		show(which: 'jobs' | 'problems'): void {
			expanded = which;
		},
		toggle(which: 'jobs' | 'problems'): void {
			expanded = expanded === which ? null : which;
		},
		close(): void {
			expanded = null;
		}
	};
</script>

<script lang="ts">
	import { jobs, cancelJob } from '../state/jobs.svelte';
	import { problems } from '../state/diagnostics.svelte';
	import JobsPanel from './JobsPanel.svelte';
	import DiagnosticsPanel from './DiagnosticsPanel.svelte';
	import { duration } from '../common/format';
	import { tiles } from '../state/tiles.svelte';
	import { tick } from 'svelte';

	let { status, onDismiss }: { status: Status; onDismiss?: () => void } = $props();

	/// Rounded to what the reader can act on: nobody waits on the difference between 6,142/s and
	/// 6,000/s, and the extra digits change every update, which reads as noise rather than detail.
	function rate(perSecond: number): string {
		if (perSecond >= 1_000_000) return `${(perSecond / 1_000_000).toFixed(1)}M/s`;
		if (perSecond >= 1_000) return `${Math.round(perSecond / 1_000)}k/s`;
		return `${Math.round(perSecond)}/s`;
	}

	/// The shared phrasing plus what it is about - see `common/format.ts` for why it rounds this
	/// hard. The export dialog reads the same numbers and says "about" instead.
	const left = (seconds: number) => `${duration(seconds)} left`;

	/// How fast, and how much longer - shown only once the job has said enough to mean it.
	function pace(current: NonNullable<typeof job>): string | undefined {
		const parts: string[] = [];
		if (current.rate !== null) parts.push(rate(current.rate));
		if (current.etaSeconds !== null) parts.push(left(current.etaSeconds));
		return parts.length > 0 ? parts.join(' · ') : undefined;
	}

	const open = $derived(panels.current);

	/// The running job the bar reports on, if any. See `jobs.current` for why it is the newest.
	const job = $derived(jobs.current);

	/// What the strip says, and how much of it is done.
	///
	/// A job outranks a `status` message but not an error: the error is the thing that needs
	/// answering, and burying it under a progress bar for a job that is still fine would be exactly
	/// backwards. `fraction` is `undefined` - not zero - when nothing can say how far along it is;
	/// pretending to know is worse than admitting it.
	const line = $derived.by(
		(): {
			message: string;
			/** What the message was cut from, for the tooltip. */
			full?: string;
			fraction?: number;
			pace?: string;
			error?: boolean;
			cancel?: number;
			waiting?: boolean;
		} => {
			if (status.kind === 'error') return { message: status.message, full: status.full, error: true };
			if (job) {
				return {
					message: job.message || job.label,
					fraction: job.fraction ?? undefined,
					pace: pace(job),
					cancel: job.id
				};
			}
			if (status.kind === 'busy') {
				return { message: status.message, fraction: status.fraction, waiting: status.waiting, pace: status.detail };
			}
			// Below the others on purpose: a job or a failure is something the user started or needs
			// to act on, while this is the map catching up. It fills the bar when nothing else needs
			// it, which is exactly when a slow pipeline leaves someone wondering (S2.16).
			if (tiles.message) return { message: tiles.message };
			return { message: '' };
		}
	);

	const waiting = $derived(jobs.active.length);

	let jobsButton = $state<HTMLButtonElement>();
	let problemsButton = $state<HTMLButtonElement>();

	/// The panel's ×. **The focus goes back to the bar's button** for the panel, where the keyboard
	/// came from - left on the × it would fall to the page as the panel goes. The problem count's
	/// button may have gone with a cleared list; Jobs is always there.
	async function close() {
		const was = open;
		panels.close();
		await tick();
		(was === 'problems' ? (problemsButton ?? jobsButton) : jobsButton)?.focus();
	}
</script>

{#if open === 'jobs'}
	<JobsPanel list={jobs.all} onClose={close} />
{:else if open === 'problems'}
	<DiagnosticsPanel onClose={close} />
{/if}

<!-- Always present, even when idle. A bar that appears and disappears moves everything else with
     it; a quiet one costs a row and keeps the layout still.

     **The message takes what is left, and everything after it has a place of its own** - the progress,
     the button that answers it, the two ways in - kept whether or not it is there. They used to share
     the row, so a job pushed its own message aside and a count of ten pushed the button beside it. -->
<div class={['strip', { error: line.error }]}>
	<!-- `alert` only for an error, so a screen reader hears a failure without hearing every step of
	     a conversion it is not being asked about. -->
	<!-- The tooltip carries the whole of a chain the line was cut from, so nothing is only in the
	     problems panel ([Q59]). -->
	<span class="message truncate" role={line.error ? 'alert' : undefined} title={line.full ?? line.message}>
		{line.message}
	</span>

	<!-- Beside the message rather than inside it: the message changes with every stage and this
	     changes with every update, and one string rebuilt from both would flicker in two rhythms. -->
	{#if line.pace}<span class="pace">{line.pace}</span>{/if}

	<span class="place progress-place">
		{#if line.fraction !== undefined || line.cancel !== undefined || line.waiting}
			<div
				class={['progress', { indeterminate: line.fraction === undefined }]}
				role="progressbar"
				aria-valuemin={0}
				aria-valuemax={1}
				aria-valuenow={line.fraction}
				aria-label={line.message}
			>
				<div class="bar" style:width={line.fraction === undefined ? undefined : `${line.fraction * 100}%`}></div>
			</div>
		{/if}
	</span>

	<span class="place answer-place">
		{#if line.cancel !== undefined}
			<button type="button" class="button action" onclick={() => cancelJob(line.cancel!)}>Cancel</button>
		{/if}
		{#if line.error && onDismiss}
			<button type="button" class="button action" onclick={onDismiss}>Dismiss</button>
		{/if}
	</span>

	<!-- The way into what has gone wrong, and how a user gets a report to paste into an issue
	     (S6.8). Beside Jobs because they are the same question at two scales: what ran, and what
	     broke. Shown only once something has, so a clean session carries no invitation to worry. -->
	<span class="place problems-place">
		{#if problems.count > 0}
			<button
				type="button"
				class="action jobs problems"
				bind:this={problemsButton}
				aria-expanded={open === 'problems'}
				onclick={() => panels.toggle('problems')}
			>
				Problems ({problems.count})
			</button>
		{/if}
	</span>

	<!-- The way into the history, and the only thing here that is always visible. Its count is
	     what is still running, which is the number worth knowing at a glance. -->
	<span class="place jobs-place">
		<button
			type="button"
			class="action jobs"
			bind:this={jobsButton}
			aria-expanded={open === 'jobs'}
			onclick={() => panels.toggle('jobs')}
		>
			Jobs{waiting > 0 ? ` (${waiting})` : ''}
		</button>
	</span>
</div>

<style>
	/* Tabular figures, because these numbers are replaced two or three times a second: proportional
	   digits change the width of the line as they change value, and the eye reads the movement
	   before it reads the number. */
	.pace {
		flex: none;
		color: var(--ink-2);
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
	}

	.strip {
		display: flex;
		align-items: center;
		gap: var(--space-4);
		min-width: 0;
		/* Holds its height when empty, so nothing shifts when a message arrives. */
		min-height: 1.9rem;
		padding: 0 var(--space-5);

		&.error {
			background: var(--error-bg);

			.message {
				color: var(--error);
			}
		}
	}

	.message {
		flex: 1;
		min-width: 0;
		font-size: var(--text-sm);
		color: var(--ink-2);
	}

	/* Wide enough for the longest thing each will say, and as wide when it says nothing. */
	.place {
		display: flex;
		flex: none;
		align-items: center;
		justify-content: flex-end;
	}

	.progress-place {
		width: 7rem;
	}

	.answer-place {
		width: 4.5rem;
	}

	.problems-place {
		width: 6.5rem;
	}

	.jobs-place {
		width: 4.5rem;
	}

	.progress {
		width: 7rem;
		height: 0.3rem;
		border-radius: var(--radius);
		background: var(--chrome);
		overflow: hidden;

		&.indeterminate .bar {
			width: 40%;
			animation: sweep 1.1s ease-in-out infinite;
		}
	}

	.bar {
		height: 100%;
		background: var(--accent);
		transition: width 120ms linear;
	}

	.action {
		flex: none;
		padding: 0 var(--space-3);
		font-size: var(--text-sm);
	}

	.jobs {
		color: var(--ink-2);

		&:hover,
		&[aria-expanded='true'] {
			color: var(--ink);
		}
	}

	/* Coloured, unlike Jobs: it is only there when something is wrong, so it is saying that rather
	   than offering a place to look. */
	.problems {
		color: var(--error);
	}

	@keyframes sweep {
		0% {
			transform: translateX(-100%);
		}
		100% {
			transform: translateX(250%);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.progress.indeterminate .bar {
			width: 100%;
			animation: none;
			opacity: 0.5;
		}
		.bar {
			transition: none;
		}
	}
</style>
