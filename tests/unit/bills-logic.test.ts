import { describe, expect, it } from "vitest";
import { dueDateFor } from "$lib/logic/bills";

// Mirrors the Postgres due-date rule: the check-in day is the anchor and is
// clamped to the billed month's last day. See tests/integration/due-date.test.ts.
describe("dueDateFor", () => {
	it("keeps the check-in day in a long month", () => {
		expect(dueDateFor("2026-03", "2026-01-31")).toBe("2026-03-31");
		expect(dueDateFor("2026-05", "2026-04-30")).toBe("2026-05-30");
	});

	it("clamps the 31st anchor to February", () => {
		expect(dueDateFor("2026-02", "2026-01-31")).toBe("2026-02-28");
		expect(dueDateFor("2028-02", "2026-01-31")).toBe("2028-02-29");
		expect(dueDateFor("2027-04", "2026-01-31")).toBe("2027-04-30");
	});

	it("does not rewrite the anchor after a clamp", () => {
		expect(dueDateFor("2028-03", "2028-02-29")).toBe("2028-03-29");
		expect(dueDateFor("2029-02", "2028-02-29")).toBe("2029-02-28");
		expect(dueDateFor("2029-03", "2028-02-29")).toBe("2029-03-29");
	});
});
