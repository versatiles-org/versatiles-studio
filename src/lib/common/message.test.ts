/**
 * What the status bar says when the core hands back a context stack ([Q59]).
 *
 * The bar fits about eighty characters and truncates the rest. A chain's first eighty are the layers
 * every failure has in common, so what it showed was the part that never differs.
 */

import { describe, expect, it } from 'vitest';
import { headline } from './message';

/** The real thing, from a `from_tilejson` build against a server that dropped the connection. */
const CHAIN = [
	'Failed to build pipeline from VPL',
	'Failed to create read operation from VPL node',
	'Failed to build from_tilejson operation in VPL node "from_tilejson"',
	'error sending request for url (https://sgx.geodatenzentrum.de/tiles/bm.json)',
	'client error (SendRequest)',
	'connection error',
	'Connection reset by peer (os error 54)'
].join(': ');

describe('the line a status bar gets', () => {
	it('is the cause, not the scaffolding around it', () => {
		expect(headline(CHAIN)).toBe('Connection reset by peer (os error 54)');
	});

	it('is short enough to read in a bar', () => {
		expect(CHAIN.length).toBeGreaterThan(200);
		expect(headline(CHAIN).length).toBeLessThan(80);
	});

	// A parse error is already one short sentence, and there is nothing to take off it.
	it('leaves a message that is already one thing alone', () => {
		for (const message of [
			"expected '=', got end of input",
			'unexpected character',
			"unknown operation 'nonsense_operation'"
		]) {
			expect(headline(message)).toBe(message);
		}
	});

	/**
	 * **Two layers is a sentence, not a stack.** Reducing `no such file: /home/anna/berlin.mbtiles`
	 * to the path would throw away the half that says what went wrong.
	 */
	it('keeps a sentence that merely contains a colon', () => {
		expect(headline('no such file: /home/anna/berlin.mbtiles')).toBe('no such file: /home/anna/berlin.mbtiles');
	});

	// Split on `": "`, so the colons inside these are not layer boundaries.
	it('does not cut a URL, a Windows path or a tile coordinate in half', () => {
		expect(headline('cannot read https://example.org/tiles.json')).toBe('cannot read https://example.org/tiles.json');
		expect(headline('cannot read C:\\maps\\berlin.mbtiles')).toBe('cannot read C:\\maps\\berlin.mbtiles');
		expect(headline('HTTP 404 for tile 12/2200/1343')).toBe('HTTP 404 for tile 12/2200/1343');
	});

	// A chain that ends in nothing is malformed rather than informative.
	it('walks back past an empty last layer', () => {
		expect(headline('outer: middle: the cause: ')).toBe('the cause');
	});

	/** A plain JPEG opened as a raster, as the core sends it (#38). */
	it('passes over a GDAL error that says nothing', () => {
		const silent = "CPL error class: '3', error number: '0', error msg: ''";
		expect(
			headline(
				'Failed to create read operation from VPL node: Failed to build read operation: ' +
					'Building from_gdal_raster operation in VPL node "from_gdal_raster": ' +
					'Failed to create RasterSource from file "/home/anna/plan.jpg": ' +
					'Failed to create RasterSource via factory: Failed to create GDAL dataset via factory: ' +
					`Failed to compute bounding box for GDAL dataset: Failed to get geo transform from GDAL dataset: ${silent}`
			)
		).toBe('Failed to get geo transform from GDAL dataset');
		expect(headline(`Failed to get geo transform: ${silent}`)).toBe('Failed to get geo transform');
		expect(headline("one: two: GDAL method 'GDALOpenEx' returned a NULL pointer. Error msg: ''")).toBe(
			"GDAL method 'GDALOpenEx' returned a NULL pointer"
		);
		// Nothing above it to fall back on, so the wrapper is all there is.
		expect(headline(silent)).toBe(silent);
	});

	it('takes what GDAL said out of its wrapper, colons and quotes included', () => {
		expect(
			headline(
				"one: two: GDAL method 'GDALGetSpatialRef' returned a NULL pointer. " +
					"Error msg: 'Unable to get a spatial reference'"
			)
		).toBe('Unable to get a spatial reference');
		expect(
			headline("one: two: CPL error class: '3', error number: '4', error msg: ''a.tif': No such file: gone'")
		).toBe("'a.tif': No such file: gone");
	});

	it('has something to say about an empty message', () => {
		expect(headline('')).toBe('');
	});
});
