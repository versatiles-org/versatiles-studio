<script lang="ts">
	import { readNumber } from './location';

	// One number of the map's readout, which is also the field that changes it (#57).
	//
	// **Always an input, dressed as text.** One put in the text's place on a click would have to match it
	// to the pixel, or everything beside it would jump - and could not be reached with the keyboard.
	//
	// **Only what was typed is applied.** The number shown is rounded, so leaving a field nobody typed in
	// must not write it back: that would move the map by the rounding.

	let {
		label,
		text,
		value,
		width,
		step,
		strong = false,
		onSet,
		onOpen
	}: {
		label: string;
		/** The number as the readout shows it, rounded. */
		text: string;
		/** The number as the map has it - what a step starts from and Escape returns to. */
		value: number;
		/** Its room, in characters. */
		width: number;
		/** What an arrow key adds; ten times that with Shift. */
		step: number;
		strong?: boolean;
		onSet: (value: number) => void;
		/** Whether the field is being edited. */
		onOpen: (open: boolean) => void;
	} = $props();

	/// What was typed and not applied yet, `null` while the field shows the map's own number.
	let typed = $state<string | null>(null);
	/// The number the arrow keys started from, for Escape.
	let before: number | null = null;

	function apply() {
		const number = typed === null ? null : readNumber(typed);
		typed = null;
		if (number !== null) onSet(number);
	}

	function key(event: KeyboardEvent & { currentTarget: HTMLInputElement }) {
		// The map moves under these too, and the window has shortcuts of its own.
		event.stopPropagation();
		if (event.key === 'Enter') {
			event.currentTarget.blur();
		} else if (event.key === 'Escape') {
			typed = null;
			if (before !== null) onSet(before);
			event.currentTarget.blur();
		} else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
			event.preventDefault();
			const from = typed === null ? value : (readNumber(typed) ?? value);
			before ??= value;
			typed = null;
			onSet(from + (event.key === 'ArrowUp' ? 1 : -1) * step * (event.shiftKey ? 10 : 1));
		}
	}
</script>

<input
	type="text"
	inputmode="decimal"
	autocomplete="off"
	spellcheck="false"
	class={{ strong }}
	style:width="{width}ch"
	aria-label={label}
	title="{label} - click to change"
	value={typed ?? text}
	oninput={(event) => (typed = event.currentTarget.value)}
	onmousedown={(event) => {
		// The first click takes the whole number, to be typed over; the next ones place the caret.
		if (document.activeElement === event.currentTarget) return;
		event.preventDefault();
		event.currentTarget.focus();
	}}
	onfocus={(event) => {
		before = null;
		onOpen(true);
		event.currentTarget.select();
	}}
	onblur={() => {
		apply();
		onOpen(false);
	}}
	onkeydown={key}
/>

<style>
	/* The kit's text field, with everything that makes it look like one taken off again - which takes
	   the kit's own selector (`base.css`), as a plainer one loses to it. */
	input:not([type='checkbox']):not([type='radio']):not([type='range']):not([type='color']) {
		box-sizing: content-box;
		height: auto;
		min-width: 0;
		margin: 0;
		padding: 0;
		border: 0;
		border-radius: 0;
		background: transparent;
		box-shadow: none;
		color: inherit;
		font: inherit;
		text-align: right;
		cursor: text;

		&:hover {
			color: var(--ink);
			text-decoration: underline dotted;
		}

		&:focus {
			color: var(--ink);
			text-decoration: none;
		}

		&.strong {
			color: var(--ink);
			font-weight: 600;
		}
	}
</style>
