import { describe, expect, it } from "vitest";
import { monthRange, monthWindow } from "$lib/logic/timeline";

describe("timeline window", () => {
	it("ends on the running month, so today is the rightmost column", () => {
		const window = monthWindow("2026-03", 2, 0);
		expect(window.months).toEqual(["2026-01", "2026-02", "2026-03"]);
		expect(window.from).toBe("2026-01-01");
		expect(window.to).toBe("2026-03-31");
	});

	it("charts a reversed custom pick in calendar order", () => {
		const window = monthRange("2026-03", "2026-02");
		expect(window.months).toEqual(["2026-02", "2026-03"]);
		expect(window.from).toBe("2026-02-01");
		expect(window.to).toBe("2026-03-31");
	});
});
