<script lang="ts">
	import Modal from '../../common/Modal.svelte';
	import Group from '../../common/Group.svelte';
	import Note from '../../common/Note.svelte';
	import type { CopyPlan } from '../../ipc/commands';
	import { bytes as formatBytes, count } from '../../common/format';

	// A copy of the project that works somewhere else (G1, S5.1).
	//
	// **Why this is not just "Save project" into another folder.** A pipeline names its source with
	// the path the file was imported from - an absolute one, under this account, on this machine.
	// Copy that folder to a colleague and every graph in it points at a file that is not there. This
	// carries the data in and rewrites the pipelines to name the copies.
	//
	// **What it will cost is shown before it is asked where to put it.** Tile containers are
	// gigabytes, and the honest moment to say so is before a file dialog, not during a copy that
	// cannot be interrupted.

	let {
		plan,
		onCancel,
		onWrite
	}: {
		plan: CopyPlan;
		onCancel: () => void;
		/** `zip` decides which kind of destination the caller asks for. */
		onWrite: (zip: boolean) => void;
	} = $props();

	/// A zip by default: a copy exists to be sent to somebody, and one file is what you attach.
	let zip = $state(true);

	const total = $derived(plan.carry.reduce((sum, file) => sum + file.bytes, 0));
</script>

<Modal title="Save a copy" width="32rem" height="32rem" onClose={onCancel}>
	<Note tone="lead">
		Carries the data your pipelines read, and rewrites them to name the copies - so the result opens on another machine.
	</Note>

	<!-- Groups of the kit (S13): the heading is the group's, and the choices are a radio group it names. -->
	<Group title="As">
		<div class="choices" role="radiogroup" aria-label="As">
			<label class="choice">
				<input type="radio" bind:group={zip} value={true} />
				<span>One <code>.zip</code> file</span>
			</label>
			<label class="choice">
				<input type="radio" bind:group={zip} value={false} />
				<span>A folder</span>
			</label>
		</div>
	</Group>

	<Group title="Carries" fill>
		{#if plan.carry.length === 0}
			<Note tone="empty">Nothing - every source is a URL, so the copy needs no data beside it.</Note>
		{:else}
			<p class="total">
				<strong>{count(plan.carry.length)} files · {formatBytes(total)}</strong>
			</p>
			<ul class="files">
				{#each plan.carry as file (file.to)}
					<li>
						<span class="path truncate">{file.to}</span>
						<span class="size">{formatBytes(file.bytes)}</span>
					</li>
				{/each}
			</ul>
		{/if}
	</Group>

	<!-- Said rather than refused: a project with one moved source is still worth copying, and the
		     copy keeps the name it had so it works wherever that file does exist. -->
	{#if plan.missing.length > 0}
		<Group title="Not found, so not carried">
			<ul class="files missing">
				{#each plan.missing as reference (reference.graph + reference.field + reference.value)}
					<li>
						<span class="path truncate">{reference.value}</span>
						<span class="size">{reference.graph}</span>
					</li>
				{/each}
			</ul>
		</Group>
	{/if}

	{#snippet actions()}
		<button type="button" class="button" onclick={onCancel}>Cancel</button>
		<button type="button" class="button primary commit" onclick={() => onWrite(zip)}>
			{zip ? 'Choose file…' : 'Choose folder…'}
		</button>
	{/snippet}
</Modal>

<style>
	.choices {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.choice {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-sm);
	}

	/* One width for both its words, so Cancel stays where it is when the choice changes. */
	.commit {
		min-width: 10rem;
	}

	.total {
		margin: 0;
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
	}

	.files {
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: var(--text-xs);

		li {
			display: flex;
			justify-content: space-between;
			gap: var(--space-3);
			padding: var(--space-1) 0;
			border-bottom: 1px solid var(--rule);
		}
	}

	/* One line, clipped - `.truncate`. The face is this list's own: a path is read character by
	   character, and a proportional one makes two that differ late look identical. */
	.path {
		font-family: var(--font-mono);
	}

	.size {
		flex: none;
		color: var(--ink-2);
		font-variant-numeric: tabular-nums;
	}

	/* The carried files scroll in their group; this one is named last and kept short. */
	.missing {
		max-height: 7rem;
		overflow-y: auto;

		.path {
			color: var(--error);
		}
	}
</style>
