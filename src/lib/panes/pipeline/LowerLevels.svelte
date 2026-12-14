<script lang="ts">
	import Group from '../../common/Group.svelte';
	import Note from '../../common/Note.svelte';
	import type { LowerLevels } from '../../ipc/commands';

	// How an export of an image gets its lower zoom levels, in the export dialog.
	//
	// **A choice and not a rule**: the faster way makes a file that is not quite what the map showed,
	// and runs a pipeline that is not quite the one in the pane. So it says what it is about, and shows
	// the pipeline that will run - which is also what to write for the same file from the command line.
	let {
		levels,
		build = $bindable()
	}: {
		/** The two pipelines, from the core (`studio_core::overview`). */
		levels: LowerLevels;
		/** Whether each level is built from the one above it. */
		build: boolean;
	} = $props();
</script>

<Group title="Lower zoom levels" fill>
	<div class="choice">
		<Note>An image has only one zoom level. The lower ones are scaled down from it.</Note>
		<label>
			<input type="checkbox" bind:checked={build} aria-describedby="lower-levels-why" />
			Build each level from the one above it
		</label>
		<Note id="lower-levels-why">
			Faster than reading the whole image for every tile. Can look slightly different from the map.
		</Note>
		<Note>This export runs the pipeline below. Yours stays as it is.</Note>
		<pre aria-label="The pipeline this export runs">{build ? levels.built : levels.read}</pre>
	</div>
</Group>

<style>
	.choice {
		display: flex;
		flex: 1;
		flex-direction: column;
		gap: var(--space-2);
	}

	label {
		font-size: var(--text-sm);
	}

	/* The room that is left, whichever pipeline it shows and however long its paths are. */
	pre {
		flex: 1 0 5rem;
		height: 0;
		margin: 0;
		padding: var(--space-2);
		overflow: auto;
		overscroll-behavior: contain;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--chrome);
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		line-height: 1.45;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		user-select: text;
	}
</style>
