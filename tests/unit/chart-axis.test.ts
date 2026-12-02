// Unit coverage for the balance chart's x-axis layout (issue #170).
//
// The old rule (`index % step` plus "always show the last label") could place
// two day labels in the same spot: the forced last label landed 1–4 days from
// its neighbour, i.e. a few pixels apart, while a `dd MMM` label is ~31 px wide.
// These tests pin the replacement: evenly spread ticks, first and last always
// included, never closer than the budget, and a diagonal layout once the window
// is too long for horizontal labels.
import { describe, expect, it } from "vitest";
import { DIAGONAL_LABEL_SPACE, HORIZONTAL_LABEL_SPACE, xAxisLayout, type XAxisLayout } from "$lib/logic/finance";

const WIDTHS = [360, 600, 900, 1280];
const COUNTS = [1, 2, 3, 7, 30, 90, 182, 365, 731];

/** Every pair of neighbouring labels is at least `space` px apart. */
function minGap(layout: XAxisLayout, count: number, plotWidth: number): number {
	let gap = Infinity;
	for (let i = 1; i < layout.ticks.length; i++) {
		const days = layout.ticks[i] - layout.ticks[i - 1];
		gap = Math.min(gap, (days / Math.max(1, count - 1)) * plotWidth);
	}
	return gap;
}

const budget = (layout: XAxisLayout) => (layout.rotated ? DIAGONAL_LABEL_SPACE : HORIZONTAL_LABEL_SPACE);

describe("xAxisLayout", () => {
	it("labels nothing for an empty series and the only point for a single day", () => {
		expect(xAxisLayout(0, 900).ticks).toEqual([]);
		expect(xAxisLayout(1, 900)).toEqual({ ticks: [0], rotated: false });
	});

	it("labels both ends of a two-point series", () => {
		expect(xAxisLayout(2, 900).ticks).toEqual([0, 1]);
	});

	it("always includes the first and the last point", () => {
		for (const width of WIDTHS) {
			for (const count of COUNTS) {
				for (const space of [HORIZONTAL_LABEL_SPACE, DIAGONAL_LABEL_SPACE]) {
					const layout = xAxisLayout(count, width - 76, { horizontal: space, diagonal: space });
					expect(layout.ticks[0]).toBe(0);
					expect(layout.ticks.at(-1)).toBe(count - 1);
				}
			}
		}
	});

	it("keeps the ticks strictly increasing and unique", () => {
		for (const width of WIDTHS) {
			for (const count of COUNTS) {
				const { ticks } = xAxisLayout(count, width - 76);
				expect(new Set(ticks).size).toBe(ticks.length);
				expect(ticks.toSorted((a, b) => a - b)).toEqual(ticks);
			}
		}
	});

	it("never puts two labels closer than the space they need", () => {
		for (const width of WIDTHS) {
			const plotWidth = width - 76;
			for (const count of COUNTS) {
				const layout = xAxisLayout(count, plotWidth);
				if (layout.ticks.length < 2) continue;
				// The forced last label used to overlap by up to ~20 px; keep a margin.
				expect(minGap(layout, count, plotWidth)).toBeGreaterThanOrEqual(budget(layout));
			}
		}
	});

	it("stays horizontal for short windows and turns diagonal for long ones", () => {
		const plotWidth = 824; // 900 px card
		expect(xAxisLayout(30, plotWidth).rotated).toBe(false);
		expect(xAxisLayout(90, plotWidth).rotated).toBe(false);
		expect(xAxisLayout(365, plotWidth).rotated).toBe(true);
		expect(xAxisLayout(731, plotWidth).rotated).toBe(true);
	});

	it("turns diagonal earlier on a narrow chart", () => {
		// Same 90-day window: 30 labels fit on a wide card, not on a phone.
		expect(xAxisLayout(90, 824).rotated).toBe(false);
		expect(xAxisLayout(90, 284).rotated).toBe(true);
	});

	it("fits more labels when diagonal", () => {
		const horizontal = xAxisLayout(365, 824, { diagonal: HORIZONTAL_LABEL_SPACE });
		const diagonal = xAxisLayout(365, 824);
		expect(diagonal.ticks.length).toBeGreaterThan(horizontal.ticks.length);
	});

	it("degrades to both ends on a zero-width plot instead of dividing by zero", () => {
		expect(xAxisLayout(365, 0).ticks).toEqual([0, 364]);
		expect(xAxisLayout(365, -50).ticks).toEqual([0, 364]);
	});
});
