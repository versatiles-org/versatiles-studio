/**
 * Which layer's colour is being chosen, if any (#44).
 *
 * The panel is opened by a swatch in the Layers pane and drawn beside it, over the map - so it belongs
 * to neither, and this is what the two share. What is being *chosen* is not here: that is a preview of
 * the recipe, which `style.svelte.ts` holds like every other one.
 */

import { style } from './style.svelte';

export interface Colouring {
	graph: number;
	/** The source's name, which the recipe and the stack file it under. */
	source: string;
	/** The layer's id in its source's own style. */
	layer: string;
	/** The swatch that opened it: where the panel goes, and where the focus goes back to. */
	trigger: HTMLElement;
}

let target = $state.raw<Colouring | null>(null);

const close = () => {
	const trigger = target?.trigger;
	target = null;
	trigger?.focus();
};

export const colouring = {
	get target(): Colouring | null {
		return target;
	},

	holds(source: string, layer: string): boolean {
		return target?.source === source && target.layer === layer;
	},

	/**
	 * Opens on a layer, or closes when it is the one already open - the swatch is a switch.
	 *
	 * Going from one layer to another keeps what was chosen for the first. It is what the map shows, and
	 * ⌘Z takes it back; dropping it would not be so easily undone.
	 */
	async toggle(next: Colouring): Promise<void> {
		const same = this.holds(next.source, next.layer);
		const kept = style.commitPaint();
		target = same ? null : next;
		await kept;
	},

	/**
	 * Keeps what was chosen, as one step of the undo history.
	 *
	 * Saving does this first: the `style.json` in a project is what the map shows, and the project beside
	 * it has to say the same.
	 */
	async done(): Promise<void> {
		if (!target) return;
		close();
		await style.commitPaint();
	},

	/** Puts the colour back as it was. */
	cancel(): void {
		if (!target) return;
		style.cancelPaint();
		close();
	}
};
