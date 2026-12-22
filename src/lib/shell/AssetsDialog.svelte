<script lang="ts">
	import { untrack } from 'svelte';
	import { save } from '@tauri-apps/plugin-dialog';
	import { addFonts, exportFonts, fontFamilies, installFont, removeFont, type Family } from '../ipc/commands';
	import { megabytes } from '../common/format';
	import { askForFonts } from '../common/import';
	import { jobs } from '../state/jobs.svelte';
	import Menu, { type MenuItem } from '../common/Menu.svelte';
	import Modal from '../common/Modal.svelte';
	import Note from '../common/Note.svelte';
	import FontDialog from './FontDialog.svelte';

	// Font families, installed on demand (G7, S4.1, [Q9]).
	//
	// Studio bundles sprites and Latin glyphs so the first launch renders offline (S0.6). Everything
	// beyond Latin is 8-48 MB that most projects never need, so it is fetched when asked for - and
	// the size is on the row, because 48 MB is a decision to make before it starts rather than
	// during.
	//
	// **A dialog, not a mode** ([Q39]). This is an errand: you leave the map to fetch something you
	// will bring back to it, and come back to the window exactly as you left it. As a mode it never
	// actually replaced the map region, so the map's own controls floated over the font list.
	//
	// Closing it does not stop anything: an install is a job, the bar reports it, and the list
	// catches up when it lands.

	let { onClose }: { onClose: () => void } = $props();

	let families = $state<Family[]>([]);
	let problem = $state<string | null>(null);
	/// The font being looked at closely (#62).
	let inspected = $state<Family | null>(null);
	/// The variable fonts among the files last added, of which only one weight is converted (#59).
	let variable = $state<string[]>([]);
	/// Whether the manifest has been read, so "none" is an answer and not the moment before one.
	let loaded = $state(false);

	async function refresh() {
		try {
			families = await fontFamilies();
			loaded = true;
			problem = null;
		} catch (error) {
			problem = error instanceof Error ? error.message : String(error);
		}
	}

	$effect(() => void refresh());

	/// The install job for a family, if one is running. The bar shows its progress; this row only
	/// needs to know not to offer the button twice.
	const installing = (id: string) => jobs.active.some((job) => job.label === `Installing ${id}`);

	/// What "download all" would actually fetch - the ones neither installed nor already running.
	const missing = $derived(families.filter((family) => !family.installed && !installing(family.id)));
	const missingBytes = $derived(missing.reduce((total, family) => total + family.bytes, 0));

	async function install(id: string) {
		try {
			await installFont(id);
			problem = null;
		} catch (error) {
			problem = error instanceof Error ? error.message : String(error);
		}
	}

	/// Why an install or a conversion failed while this was open. The status bar says it too, but behind
	/// this dialog - and the launcher has none. What had failed before it opened is old news.
	const ended = new Set(untrack(() => jobs.all.filter((job) => job.state.kind === 'failed').map((job) => job.id)));
	const failure = $derived.by(() => {
		const latest = jobs.all.filter((job) => /^(Installing|Converting) /.test(job.label)).at(-1);
		return latest?.state.kind === 'failed' && !ended.has(latest.id) ? `${latest.label}: ${latest.state.error}` : null;
	});

	const converting = $derived(jobs.active.find((job) => job.label.startsWith('Converting ')));

	/// Converts font files of one's own (D9, #59). What it refuses is said here; the rest is a job.
	async function add() {
		try {
			const paths = await askForFonts();
			if (paths.length === 0) return;
			variable = [];
			exported = null;
			variable = await addFonts(paths);
			problem = null;
		} catch (error) {
			problem = error instanceof Error ? error.message : String(error);
		}
	}

	/// The fonts converted here. Exported together, because side by side their lists would hide each other.
	const own = $derived(families.filter((family) => family.own));

	/// The file being written, and then the one that was (#61).
	let exporting = $state<string | null>(null);
	let exported = $state<string | null>(null);

	const forms: MenuItem[] = [
		{ id: 'tar.gz', label: 'For versatiles serve', description: 'One .tar.gz, served as it is' },
		{ id: 'zip', label: 'For any web server', description: 'A .zip to unpack, one folder per font' }
	];

	async function write(ids: string[], name: string, form: string) {
		if (exporting !== null) return;
		exported = null;
		problem = null;
		try {
			const target = await save({
				title: 'Export Fonts',
				defaultPath: `${name}.${form}`,
				// The last part only, which is all a system dialog takes for an extension.
				filters: [{ name: 'Glyphs', extensions: [form.split('.').at(-1)!] }]
			});
			if (!target) return;
			const file = target.split(/[\\/]/).at(-1)!;
			exporting = file;
			await exportFonts(ids, target);
			exported = file;
		} catch (error) {
			problem = error instanceof Error ? error.message : String(error);
		} finally {
			exporting = null;
		}
	}

	/// Starts every missing family at once.
	///
	/// Submitted together rather than chained, because each is a job the runner already queues and
	/// reports; serialising them here would duplicate that and make the last one's arrival depend on
	/// this dialog still being open. The total is on the button, so a third of a gigabyte is a
	/// decision made before it starts rather than during - the same rule as the per-row size.
	async function installAll() {
		const wanted = missing.map((family) => family.id);
		for (const id of wanted) await install(id);
	}

	async function remove(id: string) {
		try {
			await removeFont(id);
			await refresh();
		} catch (error) {
			problem = error instanceof Error ? error.message : String(error);
		}
	}

	// A finished install changes what is installed, and the list is not told by anything else.
	$effect(() => {
		const running = jobs.active.length;
		void running;
		void refresh();
	});
</script>

<!-- Wide enough for a long name in full, and tall enough for the whole manifest and a few of one's own. -->
<Modal title="Fonts" width="42rem" height="44rem" {onClose}>
	<Note tone="lead">
		Studio ships Latin glyphs and the sprite set. A family here covers everything its script has - install one when a
		map needs text Studio cannot draw yet. Or add TTF or OTF files of your own, if their licence allows them to be
		converted and used in a map. Hosting an exported font publishes it, which its licence has to allow as well.
	</Note>

	<ul class="list slot">
		{#each families as family (family.id)}
			<li class="family">
				{#if family.installed}
					<button
						type="button"
						class="link name truncate"
						title="Inspect {family.name}"
						onclick={() => (inspected = family)}
					>
						{family.name}
					</button>
				{:else}
					<span class="name truncate" title={family.name}>{family.name}</span>
				{/if}
				<span class="size">{megabytes(family.bytes)}</span>
				{#if family.installed}
					<span class="state">{family.own ? 'your own' : 'installed'}</span>
					<Menu
						label="Export…"
						title="Export {family.name}"
						items={forms}
						onPick={(form) => void write([family.id], family.name, form)}
					/>
					<button type="button" class="button" onclick={() => void remove(family.id)}>Remove</button>
				{:else if installing(family.id)}
					<span class="state">installing…</span>
					<span></span>
					<span></span>
				{:else}
					<span class="state"></span>
					<span></span>
					<button type="button" class="button" onclick={() => void install(family.id)}>Install</button>
				{/if}
			</li>
		{:else}
			{#if loaded}<li><Note tone="empty">No families in this build's manifest.</Note></li>{/if}
		{/each}
		{#if own.length > 1}
			<li class="family">
				<span class="all">All your own fonts</span>
				<span class="size">{megabytes(own.reduce((total, family) => total + family.bytes, 0))}</span>
				<span></span>
				<Menu
					label="Export…"
					title="Export all your own fonts"
					items={forms}
					onPick={(form) =>
						void write(
							own.map((family) => family.id),
							'fonts',
							form
						)}
				/>
				<span></span>
			</li>
		{/if}
	</ul>

	<div class="slot" style:--lines={2}>
		{#if problem ?? failure}
			<Note tone="problem">{problem ?? failure}</Note>
		{:else if exporting}
			<Note>Writing {exporting}…</Note>
		{:else if exported}
			<Note tone="aside">
				{exported} is written. A style has one address for all its glyphs, so host it together with the other fonts the style
				uses.
			</Note>
		{:else if variable.length > 0}
			<Note tone="aside">
				{variable.join(', ')}: a variable font, so only its default weight is converted. For others, add a file per
				weight.
			</Note>
		{:else if converting}
			<Note>{converting.label}…</Note>
		{/if}
	</div>

	{#snippet actions()}
		<!-- Disabled rather than hidden once everything is here: a button that vanishes leaves you
		     wondering whether you imagined it, and "nothing left to fetch" is worth saying. -->
		<button type="button" class="button bulk" disabled={missing.length === 0} onclick={() => void installAll()}>
			{missing.length === 0 ? 'Everything installed' : `Download all - ${megabytes(missingBytes)}`}
		</button>
		<button type="button" class="button" onclick={() => void add()}>Add font files…</button>
		<button type="button" class="button primary" onclick={onClose}>Done</button>
	{/snippet}
</Modal>

{#if inspected}
	<FontDialog family={inspected} onClose={() => (inspected = null)} />
{/if}

<style>
	.list {
		margin: 0;
		padding: 0;
		list-style: none;
		/* What the dialog has left, full or not: the families arrive after it is up. */
		flex: 1 1 0;
	}

	.family {
		display: grid;
		/* Every row the same four tracks, and the sizes given a track of their own - each `li` is its
		   own grid, so a column only lines up if its width does not depend on the row. */
		grid-template-columns: 1fr 5rem 4.5rem 3.5rem 5.5rem;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-2) 0;
		border-bottom: 1px solid var(--rule);

		.name {
			justify-self: start;
			max-width: 100%;
			font-family: var(--font-mono);
			font-size: var(--text-sm);
		}

		.all {
			font-size: var(--text-sm);
		}

		/* Right-aligned and tabular, so a column of sizes can be compared down rather than read
		   across. One unit for the whole column is the other half of that - see `megabytes`. */
		.size {
			color: var(--ink-2);
			font-size: var(--text-xs);
			font-variant-numeric: tabular-nums;
			text-align: right;
		}

		.state {
			color: var(--ink-2);
			font-size: var(--text-xs);
		}
	}

	/* Away from `Done`: one fetches a third of a gigabyte, the other leaves. */
	.bulk {
		margin-right: auto;
	}
</style>
