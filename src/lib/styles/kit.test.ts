/**
 * Keeps the kit honest ([S12.8](../../../docs/history.md), [Q70](../../../docs/decisions.md),
 * [S13](../../../docs/history.md), [Q71](../../../docs/decisions.md)).
 *
 * The token test stops a raw value; this stops a raw *part*. Before the kit, a note under a control
 * was spelled `note`, `hint`, `empty`, `nothing` and `none` in five panes, each with a scoped rule of
 * its own, and nothing failed. A component now takes its notes, groups, fields and tabs from
 * `lib/common/`, its bar rows from `lib/shell/`, and its buttons, rows, chevrons and popovers from
 * the classes in `base.css`; writing one by hand is the drift this names, with the file and the
 * spelling.
 *
 * **Every component.** S12 held the panes and the pane frame; the dialogs, the map's controls, the
 * status bar's panels and the launcher had each grown their own tabs, notes, glyph buttons and
 * floating surfaces meanwhile - the same drift one level out. S13 put them on the kit, and this
 * holds them there. The files that *are* the kit are the only ones exempt from the rules about
 * restyling a part.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { parse } from 'svelte/compiler';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../../', import.meta.url));

/** Every component under `lib/`, plus the two page roots. */
function components(dir = 'lib'): string[] {
	return readdirSync(join(SRC, dir), { withFileTypes: true }).flatMap((entry) => {
		const path = `${dir}/${entry.name}`;
		if (entry.isDirectory()) return components(path);
		return entry.name.endsWith('.svelte') ? [path] : [];
	});
}

/** The parts themselves, which are where a part is allowed to be styled. */
const KIT = new Set([
	'lib/common/Group.svelte',
	'lib/common/Field.svelte',
	'lib/common/Note.svelte',
	'lib/common/Tabs.svelte',
	'lib/common/Disclosure.svelte',
	'lib/common/Icon.svelte',
	'lib/shell/BarPanel.svelte',
	'lib/shell/BarRow.svelte'
]);

/**
 * Components whose SVG is a drawing of data rather than a glyph - the tile dialog draws a tile's
 * geometry (S14.5), the Analysis pane charts the tile sizes (#23), and the tile dialog counts a
 * raster tile's pixels - none of which an icon could.
 */
const DRAWINGS = new Set([
	'lib/shell/TileDrawing.svelte',
	'lib/shell/PixelHistogram.svelte',
	'lib/panes/analysis/SizeHistogram.svelte'
]);

const files = [...components(), 'App.svelte', 'Launcher.svelte'];
const users = files.filter((path) => !KIT.has(path));
const read = (path: string) => readFileSync(join(SRC, path), 'utf8');
const markup = (text: string) => text.replace(/<style>.*?<\/style>/gs, '').replace(/<!--.*?-->/gs, '');
const styles = (text: string) =>
	[...text.matchAll(/<style>(.*?)<\/style>/gs)]
		.map((m) => m[1])
		.join('\n')
		.replace(/\/\*.*?\*\//gs, '');

/** The spellings a note went by, and the elements they were written on. */
const NOTE_WORDS = 'note|hint|empty|nothing|none|problem|error|unsupported|lead|verdict|err|message|said|drop';
/** The spellings a quiet, glyph, link or add button went by. */
const BUTTON_WORDS =
	'reset|edit|step|nudge|ghost|fold|drop|browse|clear|remove|close|forget|confirm|repository|trigger';

/**
 * The notes of a component that come and go - inside an `{#if}`, an `{#each}` or an `{#await}` - with
 * nothing round them that keeps its size: a `.slot`, or a `<Group fill>`.
 */
function loose(path: string): string[] {
	const text = read(path);
	const found: string[] = [];
	const walk = (node: unknown, comes: boolean): void => {
		if (Array.isArray(node)) {
			for (const child of node) walk(child, comes);
			return;
		}
		if (typeof node !== 'object' || node === null) return;
		const { type, name, start, attributes } = node as {
			type?: string;
			name?: string;
			start: number;
			attributes?: { name?: string; start: number; end: number }[];
		};
		if (type === 'Component' && name === 'Note' && comes)
			found.push(`${path}:${text.slice(0, start).split('\n').length}`);
		const holds = (attributes ?? []).some(
			(attribute) =>
				(attribute.name === 'class' && /\bslot\b/.test(text.slice(attribute.start, attribute.end))) ||
				(attribute.name === 'fill' && name === 'Group')
		);
		if (holds) return;
		const inside = comes || /^(If|Each|Await)Block$/.test(type ?? '');
		for (const [key, child] of Object.entries(node)) if (key !== 'attributes') walk(child, inside);
	};
	walk(parse(text, { modern: true }).fragment, false);
	return found;
}

/** How a class list starts: `class="a b"`, or `class={['a b', { c: on }]}` where one depends on something. */
const CLASS = `class=(?:"|\\{\\[')`;

describe('the kit', () => {
	it('has components to check', () => {
		expect(users.length).toBeGreaterThan(30);
	});

	/// A paragraph of secondary text is a `Note` with a tone, not a `<p>` with a class.
	it('is where every note comes from', () => {
		const offenders = users.flatMap((path) =>
			[...markup(read(path)).matchAll(new RegExp(`<p[^>]*${CLASS}[^"']*\\b(?:${NOTE_WORDS})\\b`, 'g'))].map(
				(m) => `${path}: ${m[0]}`
			)
		);
		expect(offenders, 'use <Note tone="…">').toEqual([]);
	});

	/// A heading inside a pane or a dialog is a `Group`, in sentence case. The uppercase label is a
	/// title's: the pane header the frame draws, and the launcher's two columns - the one window
	/// with no panes, whose columns are its panes.
	it('keeps the uppercase label for a title alone', () => {
		const offenders = users
			.filter((path) => path !== 'lib/shell/Pane.svelte' && path !== 'lib/common/LandingScreen.svelte')
			.filter((path) => /section-label/.test(markup(read(path))))
			.map((path) => path);
		expect(offenders, 'use <Group title="…"> - the uppercase label is a title’s').toEqual([]);
	});

	/// A side panel's hierarchy is the kit's (Q70): the pane title in bold capitals on its band, a
	/// `Group` heading in bold sentence case, an item - a `Disclosure`, a node - in the regular
	/// weight. A pane that sets its own bold or capitals draws a level the kit does not have, and it
	/// was a node card's bold name and a slot's bold capitals that turned the pipeline upside down.
	/// The VPL editor's bold is syntax colouring, not a level.
	it('leaves the weight and the capitals of a side panel to the kit', () => {
		const SYNTAX = new Set(['lib/panes/pipeline/VplEditor.svelte']);
		const offenders = users
			.filter((path) => path.startsWith('lib/panes/') && !SYNTAX.has(path))
			.flatMap((path) =>
				[...styles(read(path)).matchAll(/font-weight:\s*(?:[6-9]00|bold)|text-transform:\s*uppercase/g)].map(
					(m) => `${path}: ${m[0]}`
				)
			);
		expect(offenders, 'a title is .section-label, a heading is <Group>, an item is <Disclosure>').toEqual([]);
	});

	/// A button that is a word in the accent is `.quiet`, a glyph is `.icon`, a word that goes
	/// somewhere is `.link`, and the "+ …" that adds something is `.add`. None is a class of the
	/// component's own.
	it('is where every quiet, glyph, link and add button comes from', () => {
		const offenders = users.flatMap((path) =>
			[...markup(read(path)).matchAll(new RegExp(`<button[^>]*${CLASS}(?:${BUTTON_WORDS})(?: [^"']*)?["']`, 'g'))].map(
				(m) => `${path}: ${m[0].slice(0, 60)}`
			)
		);
		expect(offenders, 'use class="quiet", "icon", "link" or "add"').toEqual([]);
	});

	/// A tab strip is `Tabs`: one look, and the arrow keys everywhere. Three components had drawn
	/// their own, at three sizes and with two ARIA patterns.
	it('is where every tab strip comes from', () => {
		const offenders = users.filter((path) => /role="tab(?:list)?"/.test(markup(read(path))));
		expect(offenders, 'use <Tabs items={…}>').toEqual([]);
	});

	/// A glyph is drawn by `Icon`, not typed. A × in the UI font is a different weight on every
	/// platform, and two components had pasted the power switch's SVG.
	it('is where every glyph comes from', () => {
		// A glyph standing alone as an element's content - `>×<` - or a pasted SVG. Not a glyph inside
		// a word: `×3` after a repeated problem is a count, and reads as one.
		const GLYPHS = /[>}]\s*[×✎↑↓↺↻¶▭⋮◉○▸▾]\s*<\/|<svg\b/;
		const offenders = users
			.filter((path) => !DRAWINGS.has(path))
			.filter((path) => GLYPHS.test(markup(read(path)).replace(/\/\/.*$/gm, '')));
		expect(offenders, 'use <Icon name="…">').toEqual([]);
	});

	/// A component may style what is its own; it may not restyle a part. A `Note` that is a
	/// different grey in one pane is exactly the drift this exists to stop.
	it('is never restyled', () => {
		const parts =
			'note|hint|empty|nothing|reset|section-label|toolbar|list-row|icon|quiet|chevron|pane-body|field|group|' +
			'popover|tabs|tab|add|facts|figures|link|button';
		const offenders = users.flatMap((path) =>
			[...styles(read(path)).matchAll(new RegExp(`^\\s*\\.(?:${parts})\\b[^{]*\\{`, 'gm'))].map(
				(m) => `${path}: ${m[0].trim()}`
			)
		);
		expect(offenders, 'the part is styled once, in lib/common, lib/shell or base.css').toEqual([]);
	});

	/// Nothing moves (the invariant in docs/ui.md), and a note that comes and goes is what moved things
	/// most: a dialog is centred, so a line more pushed all of it. `Modal` asks for a height, which the
	/// types hold; this holds the other half, that such a note has room kept for it. What a note does
	/// not cover is `ui/still.ui.ts`, which operates every dialog and looks.
	it('keeps room in a dialog for every note that comes and goes', () => {
		const dialogs = users.filter((path) => /<Modal\b/.test(markup(read(path))));
		expect(dialogs.length).toBeGreaterThan(5);
		expect(dialogs.flatMap(loose), 'put it in a class="slot" or a <Group fill>').toEqual([]);
	});

	/// The label column is one width. A component that sets its own has decided something the kit
	/// decided.
	it('lays every label column out at --label-width', () => {
		const offenders = users.flatMap((path) =>
			[...styles(read(path)).matchAll(/grid-template-columns:\s*\d[\d.]*rem/g)].map((m) => `${path}: ${m[0]}`)
		);
		expect(offenders, 'use var(--label-width)').toEqual([]);
	});

	/// A floating surface is `.popover`, and the blur that lifts it off the map is part of that face.
	/// The tooltip is the one quieter exception - a caption beside a field, not a surface - and keeps
	/// its own.
	it('floats everything on the one popover face', () => {
		const offenders = users
			.filter((path) => path !== 'lib/map/Tooltip.svelte')
			.filter((path) => /backdrop-filter/.test(styles(read(path))));
		expect(offenders, 'add class="popover" and drop the face rules').toEqual([]);
	});

	/// Disabled is one fade, `--disabled-opacity`. A component writing a number of its own is how
	/// four components came to four values.
	it('fades a disabled control by the one token', () => {
		const offenders = users.flatMap((path) =>
			[...styles(read(path)).matchAll(/:disabled[^{]*\{[^}]*opacity:\s*0?\.\d+/g)].map((m) => `${path}: ${m[0].trim()}`)
		);
		expect(offenders, 'use opacity: var(--disabled-opacity)').toEqual([]);
	});

	/// Native controls take the accent from `base.css`, once.
	it('leaves the accent of native controls to base.css', () => {
		const offenders = users.filter((path) => /accent-color/.test(styles(read(path))));
		expect(offenders, 'base.css sets accent-color for every checkbox, radio and range').toEqual([]);
	});
});
