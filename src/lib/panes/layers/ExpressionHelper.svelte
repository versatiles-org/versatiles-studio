<script lang="ts">
	import Note from '../../common/Note.svelte';
	import ExpressionEditor from './ExpressionEditor.svelte';
	import HelperPopover from './HelperPopover.svelte';
	import { format } from './filter';
	import type { Words } from './operators';
	import { read, type Definition } from './properties';

	// The expression helper of the property table (#55): the `ƒ` beside a value no other helper can read,
	// and beside anything that is already an expression.
	//
	// **Checked as it is typed, tried while it is valid, recorded when it closes** - as every helper's
	// panel is (`HelperPopover`). What does not pass says why, in MapLibre's words, and the map keeps the
	// last thing that did; closing on it records nothing. Shift+Return is a new line.
	//
	// **Opening is not an edit**: the contour width's `case` opens and closes as it was.

	let {
		value,
		def,
		key,
		words,
		label,
		judge,
		onTry,
		onSet,
		onCancel
	}: {
		value: unknown;
		def: Definition;
		key: string;
		words: Words;
		label: string;
		/** MapLibre's objection to a value for this property, or `null`. */
		judge: (value: unknown) => string | null;
		onTry: (value: unknown) => void;
		onSet: (value: unknown) => void;
		onCancel: () => void;
	} = $props();

	let open = $state(false);
	let button = $state<HTMLButtonElement>();
	let text = $state('');
	let problem = $state<string | null>(null);
	/** What was tried while open, `undefined` until something is. */
	let chosen = $state<unknown>(undefined);

	function toggle() {
		if (open) return close();
		text = value === undefined ? '' : format(value);
		problem = null;
		chosen = undefined;
		open = true;
	}

	function edited(next: string) {
		const parsed = read(next);
		if (!parsed.ok) {
			problem = parsed.problem;
			return;
		}
		if (parsed.value === undefined) {
			problem = 'Empty. Clear the field beside it to give the property back to the theme.';
			return;
		}
		problem = judge(parsed.value);
		if (problem !== null) return;
		chosen = parsed.value;
		onTry(parsed.value);
	}

	function close() {
		if (chosen !== undefined) {
			if (problem === null) onSet(chosen);
			else onCancel();
		}
		open = false;
		chosen = undefined;
	}

	function cancel() {
		if (chosen !== undefined) onCancel();
		open = false;
		chosen = undefined;
		button?.focus();
	}
</script>

<button
	bind:this={button}
	type="button"
	class="icon expression"
	aria-label={label}
	aria-expanded={open}
	title="{label}: an expression, with the operators and the source's properties at hand"
	onclick={toggle}
>
	ƒ
</button>

{#if open && button}
	<HelperPopover anchor={button} {label} width={300} onClose={close} onCancel={cancel}>
		<ExpressionEditor
			bind:text
			{def}
			{key}
			{words}
			label="Expression for {label}"
			invalid={problem !== null}
			onEdit={edited}
		/>
		<div class="slot" style:--lines={2}>
			<Note live tone={problem === null ? 'hint' : 'problem'}>
				{problem ?? (chosen === undefined ? 'Return records it, Escape leaves it as it was.' : 'on the map')}
			</Note>
		</div>
	</HelperPopover>
{/if}

<style>
	.expression {
		font-style: italic;
		font-family: var(--font-mono);
	}
</style>
