<script lang="ts">
	import { untrack } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { fontCoverage, serverBaseUrl, type Coverage, type Family } from '../ipc/commands';
	import { megabytes } from '../common/format';
	import Group from '../common/Group.svelte';
	import Modal from '../common/Modal.svelte';
	import Note from '../common/Note.svelte';
	import { styleName } from '../panes/layers/fonts';
	import GlyphCanvas from './GlyphCanvas.svelte';
	import { codeOf, heightOf, pointsIn, RANGE, rangesIn, readGlyphs, scriptsIn, set, type Glyph } from './glyph-files';

	// A closer look at one installed font (#62): what it is, a text in it, and the characters it has.
	//
	// **Drawn from the files the map uses**, over the same server, so what is wrong with a converted
	// font can be seen here rather than looked for on a map.
	//
	// **Over the list, at its size**, so going in and out moves nothing and the list is where it was.
	let { family, onClose }: { family: Family; onClose: () => void } = $props();

	const PANGRAM = 'The quick brown fox jumps over the lazy dog 0123456789';
	const SAMPLE = 32;
	const CELL = 40;
	const CELL_TEXT = 24;

	let faces = $state<Coverage[]>([]);
	let base = '';
	let problem = $state<string | null>(null);
	let faceId = $state('');
	let text = $state(PANGRAM);
	let picked = $state(0);
	let width = $state(0);

	const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

	$effect(() => {
		const { id } = family;
		void Promise.all([fontCoverage(id), serverBaseUrl()])
			.then(([found, url]) => {
				if (found.length === 0) throw new Error('It lists no fonts.');
				base = url;
				faces = found.sort((a, b) => Number(a.face.italic) - Number(b.face.italic) || a.face.weight - b.face.weight);
				// A font without Latin would open on a line of boxes.
				if (!found.some(({ blocks }) => scriptsIn(pointsIn(blocks)).includes('Latin'))) text = '';
				faceId = (found.find(({ face }) => face.weight === 400) ?? found[0]).face.id;
			})
			.catch((error) => (problem = said(error)));
	});

	const chosen = $derived(faces.find(({ face }) => face.id === faceId));
	const points = $derived(pointsIn(chosen?.blocks ?? ''));
	const scripts = $derived(scriptsIn(points));
	const ranges = $derived(rangesIn(points));
	/// The range picked, or the first where this face does not have that one.
	const range = $derived(ranges.find(({ start }) => start === picked) ?? ranges[0]);

	/// What each file asked for turned out to hold, by its path. Absent while it is on its way.
	const files = new SvelteMap<string, Map<number, Glyph> | Error>();
	const asked: string[] = [];
	const pathOf = (start: number) => `${faceId}/${start}-${start + RANGE - 1}.pbf`;

	async function load(path: string) {
		if (asked.includes(path)) return;
		asked.push(path);
		try {
			const answer = await fetch(`${base}/assets/glyphs/${path}`);
			if (!answer.ok) throw new Error(`the server answered ${answer.status}`);
			files.set(path, readGlyphs(await answer.arrayBuffer()));
		} catch (error) {
			files.set(path, new Error(`${path} cannot be read: ${said(error)}`));
		}
	}

	/// The files the sample needs, of those there are - and the one whose characters are shown.
	const needed = $derived.by(() => {
		const starts = [...text].map((character) => character.codePointAt(0)!).map((point) => point - (point % RANGE));
		const there = starts.filter((start) => ranges.some((each) => each.start === start));
		return [...new Set(range ? [range.start, ...there] : there)].map(pathOf);
	});
	$effect(() => {
		const paths = needed;
		untrack(() => paths.forEach((path) => void load(path)));
	});

	const glyphOf = (point: number): Glyph | null | undefined => {
		const start = point - (point % RANGE);
		if (!ranges.some((each) => each.start === start)) return null;
		const file = files.get(pathOf(start));
		// A file that cannot be read is said below; its characters are not known to be missing.
		return file instanceof Map ? (file.get(point) ?? null) : undefined;
	};
	const sample = $derived(set(text, glyphOf, (width * 24) / SAMPLE));

	const shown = $derived(range ? files.get(pathOf(range.start)) : undefined);
	const cells = $derived(shown instanceof Map ? [...shown.values()].sort((a, b) => a.id - b.id) : []);
	const unreadable = $derived(
		needed.map((path) => files.get(path)).find((file): file is Error => file instanceof Error)
	);
</script>

<Modal title="Font {family.name}" heading={chosen?.face.family ?? family.name} width="42rem" height="44rem" {onClose}>
	<dl class="facts">
		<dt><label for="font-face">Face</label></dt>
		<dd>
			<select id="font-face" bind:value={faceId} disabled={faces.length < 2}>
				{#each faces as { face } (face.id)}
					<option value={face.id}>{styleName(face)} ({face.weight})</option>
				{/each}
			</select>
		</dd>
		<dt>In a style</dt>
		<dd class="readout"><code>{faceId}</code></dd>
		<dt>Scripts</dt>
		<dd class="slot scripts">{chosen ? scripts.join(', ') || 'none, only signs and symbols' : ''}</dd>
		<dt>Size</dt>
		<dd>{megabytes(family.bytes)}{faces.length > 1 ? `, all ${faces.length} faces` : ''}</dd>
	</dl>

	<Group title="Sample">
		<input type="text" bind:value={text} aria-label="Sample text" placeholder="Type a text…" spellcheck="false" />
		<div class="sample slot" bind:clientWidth={width}>
			<GlyphCanvas placed={sample.placed} {width} height={heightOf(sample.lines, SAMPLE)} size={SAMPLE} />
		</div>
		<div class="readout lacking" aria-live="polite">
			{#if sample.missing.length > 0}
				Not in this font: {sample.missing.map((each) => `${each} (${codeOf(each.codePointAt(0)!)})`).join(', ')}
			{/if}
		</div>
	</Group>

	<div class="table">
		<Group title="Characters" fill>
			{#snippet action()}
				<select
					class="range"
					aria-label="Unicode range"
					value={range?.start}
					disabled={ranges.length < 2}
					onchange={(event) => (picked = Number(event.currentTarget.value))}
				>
					{#each ranges as { start, label } (start)}
						<option value={start}>{label}</option>
					{/each}
				</select>
			{/snippet}
			{#if shown instanceof Error}
				<Note>These characters cannot be shown.</Note>
			{:else}
				<ul class="characters" aria-label="Characters">
					{#each cells as glyph (glyph.id)}
						{const name = $derived(`${String.fromCodePoint(glyph.id)} ${codeOf(glyph.id)}`)}
						<li title={name} aria-label={name}>
							<GlyphCanvas
								placed={[{ x: (24 * CELL) / CELL_TEXT / 2 - glyph.advance / 2, line: 0, glyph }]}
								width={CELL}
								height={CELL}
								size={CELL_TEXT}
							/>
							<span class="code" aria-hidden="true">{codeOf(glyph.id).slice(2)}</span>
						</li>
					{/each}
				</ul>
			{/if}
		</Group>
	</div>

	<div class="slot">
		{#if problem ?? unreadable}<Note tone="problem">{problem ?? unreadable?.message}</Note>{/if}
	</div>

	{#snippet actions()}
		<button type="button" class="button primary" onclick={onClose}>Back to the fonts</button>
	{/snippet}
</Modal>

<style>
	/* Two lines, whichever face is chosen: the largest have a dozen scripts. */
	.scripts {
		--lines: 2;
		height: 2lh;
	}

	/* Two lines of the sample, however long it is. */
	.sample {
		height: 102px;
	}

	/* One line exactly: the characters it names come from another font, which may be a taller one. */
	.lacking {
		flex: none;
		height: 1lh;
		color: var(--error);
		font-size: var(--text-xs);
	}

	/* The heading's line is the group's, but this is a control in it. */
	.range {
		margin-left: auto;
		font-weight: 400;
	}

	/* What is left, but never less than a few rows: in a small window the dialog scrolls instead. */
	.table {
		display: flex;
		flex: 1 0 14rem;
		flex-direction: column;
	}

	.characters {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(44px, 1fr));
		gap: var(--space-1);
		margin: 0;
		padding: 0;
		list-style: none;

		li {
			display: flex;
			flex-direction: column;
			align-items: center;
			border: 1px solid var(--rule);
			border-radius: var(--radius);
		}

		.code {
			color: var(--ink-2);
			font-family: var(--font-mono);
			font-size: var(--text-xs);
		}
	}
</style>
