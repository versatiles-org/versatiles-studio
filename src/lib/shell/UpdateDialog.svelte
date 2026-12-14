<script lang="ts">
	import { updates } from '../state/updates.svelte';
	import Modal from '../common/Modal.svelte';
	import Note from '../common/Note.svelte';

	// Auto-update, as a person sees it (G4, S5.8, [Q47]).
	//
	// **It was a button and a live sentence on the application bar**, which was the right shape while
	// the bar existed and no shape at all once the verbs moved to the native menu (S0.1): a menu item
	// cannot say "Installing…", and it certainly cannot offer to restart.
	//
	// **A dialog is not a contradiction of "never interrupt".** What that rule is about is
	// *unsolicited* announcements - an application that stops your work to mention a patch release is
	// what people turn updaters off to escape. This opens because somebody just asked, and answering a
	// direct question is the one time a modal is the polite form.
	//
	// **Closing it never cancels anything.** An install carries on; reopening shows where it got to.
	// The state lives in `state/updates.svelte.ts`, so this component holds none of it.

	let { onClose }: { onClose: () => void } = $props();

	const state = $derived(updates.state);

	// Asked as it opens, because opening it *is* the question. Not when something is already known:
	// reopening after an install should show what happened, not throw it away and look again.
	$effect(() => {
		if (updates.state.kind === 'idle') void updates.check();
	});

	/// Whether another check would tell you anything you have not just been told.
	const canRecheck = $derived(state.kind === 'current' || state.kind === 'failed');
</script>

<Modal title="Software update" width="26rem" height="20rem" {onClose}>
	<!-- `aria-live` because every one of these arrives on its own, seconds after the dialog opened. -->
	<div class="said slot" aria-live="polite">
		{#if state.kind === 'checking'}
			<p>Looking for a newer version…</p>
		{:else if state.kind === 'current'}
			<p>Studio is up to date.</p>
		{:else if state.kind === 'available'}
			<p><strong>{state.version}</strong> is available.</p>
			<!-- The release notes, when there are any: what an update contains is the whole of what
			     someone is deciding about, and "an update is available" asks them to decide blind. -->
			{#if state.notes}<pre class="notes">{state.notes}</pre>{/if}
		{:else if state.kind === 'installing'}
			<p>Installing…</p>
		{:else if state.kind === 'ready'}
			<p><strong>{state.version}</strong> is installed, and starts with the next launch.</p>
		{:else if state.kind === 'failed'}
			<Note tone="problem">{state.message}</Note>
		{/if}
	</div>

	<!-- **The committing press is the rightmost**, which is the order every other dialog uses - the
	     row is `justify-content: flex-end`, so last is right. This one had the dismissal after the
	     primary, so `Install` and `Restart now` sat where four other dialogs put `Cancel`, and the
	     hand that had just used one of those would land on `Later`.

	     `Check again` stays first, at the far end: it is neither the commit nor the way out.

	     **All three are always there**, faded while there is nothing for them to do. They used to come
	     and go with the state, and the state changes on its own - so `Close` slid to the left under the
	     pointer the moment an update was found. -->
	{#snippet actions()}
		<button type="button" class="button again" disabled={!canRecheck} onclick={() => void updates.check()}>
			Check again
		</button>
		<button type="button" class="button" onclick={onClose}>
			{state.kind === 'ready' ? 'Later' : 'Close'}
		</button>
		<!-- Restarting is its own press: only the window knows whether there is unsaved work in it,
		     and deciding for someone is the same overreach as updating without asking. -->
		<button
			type="button"
			class="button primary commit"
			disabled={state.kind !== 'available' && state.kind !== 'ready'}
			onclick={() => void (state.kind === 'ready' ? updates.restart() : updates.install())}
		>
			{state.kind === 'ready' ? 'Restart now' : 'Install'}
		</button>
	{/snippet}
</Modal>

<style>
	/* What the title and the buttons leave, from "Looking…" to a page of release notes. */
	.said {
		flex: 1 1 0;

		p {
			margin: 0 0 var(--space-3);
		}

		strong {
			font-variant-numeric: tabular-nums;
		}
	}

	/* One width for both its words, so the button beside it stays where it is. */
	.commit {
		min-width: 9rem;
	}

	.again {
		margin-right: auto;
	}

	/* Wraps: release notes are somebody else's Markdown, and a long line
	   in them must not decide how wide this dialog is. */
	.notes {
		margin: 0;
		padding: var(--space-3);
		border-radius: var(--radius);
		background: var(--chrome);
		color: var(--ink-2);
		font-family: var(--font-mono);
		font-size: var(--text-mono-adjust);
		white-space: pre-wrap;
	}
</style>
