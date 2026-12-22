/**
 * The faces a label can be drawn in (#58): every installed family's, and the bundled one's.
 *
 * Held once for the window, because every layer's table asks. Read when the window opens and again when
 * a family is installed or removed, here or in another window.
 */

import { fontFaces, type Face } from '../ipc/commands';

/** `null` until the first answer, which is not the same as there being none: nothing is "missing" yet. */
let faces = $state<Face[] | null>(null);

export const fonts = {
	get faces() {
		return faces;
	},

	/** Keeps what it has when the core cannot say; the failure is in the problem log already. */
	async load(): Promise<void> {
		faces = await fontFaces().catch(() => faces);
	}
};
