import { beforeEach, expect, it, vi } from 'vitest';
import type { StyleSpecification } from 'maplibre-gl';

/** What an export says about fonts that are nowhere but on this computer (#59). */

const dialog = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => dialog);

const ipc = vi.hoisted(() => ({ exportStyle: vi.fn(), exportStyleBundle: vi.fn(), fontFaces: vi.fn() }));
vi.mock('../ipc/commands', () => ipc);

const { styleExport } = await import('./style-export.svelte');
const { fonts } = await import('./fonts.svelte');

const label = (id: string, font: string) => ({ id, type: 'symbol', source: 'osm', layout: { 'text-font': [font] } });
const STYLE = {
	version: 8,
	sources: {},
	layers: [label('city', 'acme_bold'), label('town', 'noto_sans_regular')]
} as unknown as StyleSpecification;

beforeEach(async () => {
	vi.clearAllMocks();
	dialog.save.mockResolvedValue('/tmp/style.json');
	ipc.exportStyleBundle.mockResolvedValue([]);
	ipc.fontFaces.mockResolvedValue([
		{ id: 'acme_bold', own: true },
		{ id: 'acme_unused', own: true },
		{ id: 'noto_sans_regular', own: false }
	]);
	await fonts.load();
});

it('names the converted fonts a style.json needs hosted, and a bundle needs none', async () => {
	await styleExport.write('json', STYLE, null);
	expect(styleExport.ownFonts).toEqual(['acme_bold']);

	await styleExport.bundle(STYLE);
	expect(styleExport.ownFonts).toEqual([]);
});

it('says nothing about a style that was not written', async () => {
	dialog.save.mockResolvedValue(null);
	await styleExport.write('json', STYLE, null);
	expect(ipc.exportStyle).not.toHaveBeenCalled();
	expect(styleExport.ownFonts).toEqual([]);
});
