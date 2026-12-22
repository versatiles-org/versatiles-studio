<script lang="ts">
	import { untrack, type Snippet } from 'svelte';
	import { place, windowSize } from '../../common/popup';

	// The panel a property helper opens beside its field: the colour's well, the number's slider and
	// curve (#50, #51).
	//
	// **Tried while it is open, recorded when it closes** (Q77): dragging a slider is fifty values, and
	// fifty undo steps would make undo useless. So this only says how it was closed - a click elsewhere,
	// Return or a scroll records (`onClose`), Escape takes the map back (`onCancel`) - and the helper
	// inside decides what that means for what it holds. Shift+Return is left to the field, for a line.
	//
	// **Rendered only while open**, so its listeners on the window exist only while there is something
	// for them to close.

	let {
		anchor,
		label,
		width = 200,
		onClose,
		onCancel,
		children
	}: {
		/** The button that opened it: where it goes, and a click on it is not a click elsewhere. */
		anchor: HTMLElement;
		label: string;
		width?: number;
		onClose: () => void;
		onCancel: () => void;
		children: Snippet;
	} = $props();

	/** Where the button is, measured on opening - a panel is made for one button - and on every scroll. */
	let rect = $state(untrack(() => anchor.getBoundingClientRect()));
	const placement = $derived(place(rect, windowSize(), width));
	let panel = $state<HTMLElement>();

	function key(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.preventDefault();
			onCancel();
		} else if (event.key === 'Enter' && !event.shiftKey) {
			// On a button in the panel, Enter presses that button.
			if (event.target instanceof Element && panel?.contains(event.target) && event.target.closest('button')) return;
			event.preventDefault();
			onClose();
		}
	}

	const inside = (target: EventTarget | null) =>
		target instanceof Node && (panel?.contains(target) || anchor.contains(target));

	function outside(event: PointerEvent) {
		if (!inside(event.target)) onClose();
	}

	// **A scroll moves the panel with its button, and closes it only once the button is gone.** Other
	// popups close on any scroll (`popup.ts`), and here that recorded what was being tried: trying a
	// value re-renders the table under the panel, the pane's scroll position adjusts to it, and the
	// panel closed - recording - before Escape could take it back. The panel's own list is its own.
	function scrolled(event: Event) {
		if (inside(event.target)) return;
		const next = anchor.getBoundingClientRect();
		if (next.bottom < 0 || next.top > windowSize().height) onClose();
		else rect = next;
	}
</script>

<svelte:window onkeydown={key} onpointerdown={outside} onscrollcapture={scrolled} />

<div
	bind:this={panel}
	class="panel popover"
	role="dialog"
	aria-label={label}
	style:left="{placement.left}px"
	style:width="{placement.width}px"
	style:top={placement.top === undefined ? undefined : `${placement.top}px`}
	style:bottom={placement.bottom === undefined ? undefined : `${placement.bottom}px`}
>
	{@render children()}
</div>

<style>
	/* The face is the kit's `.popover`; this is where it sits and how it is laid out. */
	.panel {
		position: fixed;
		z-index: 40;
		display: grid;
		gap: var(--space-2);
		padding: var(--space-2);
		font-size: var(--text-xs);
	}
</style>
