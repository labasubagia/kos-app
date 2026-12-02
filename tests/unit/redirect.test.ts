// `safeRedirect` decides where the sign-in form goes after a successful login.
// The value comes from the URL, so an unvalidated one is an open redirect.
import { describe, expect, it } from "vitest";
import { safeRedirect } from "../../src/lib/redirect";

describe("safeRedirect", () => {
	it("keeps a same-site path", () => {
		expect(safeRedirect("/bills", "/dashboard")).toBe("/bills");
		expect(safeRedirect("/bills?period=2026-01", "/dashboard")).toBe("/bills?period=2026-01");
		expect(safeRedirect("/kos-app/rooms", "/dashboard")).toBe("/kos-app/rooms");
	});

	it("falls back when the value is missing or empty", () => {
		expect(safeRedirect(null, "/dashboard")).toBe("/dashboard");
		expect(safeRedirect(undefined, "/dashboard")).toBe("/dashboard");
		expect(safeRedirect("", "/dashboard")).toBe("/dashboard");
	});

	it("rejects anything that is not a plain same-site path", () => {
		for (const hostile of [
			"//evil.example",
			"//evil.example/login",
			"https://evil.example",
			"javascript:alert(1)",
			"\\evil.example",
			"/\\evil.example",
			"bills",
			"../admin",
		]) {
			expect(safeRedirect(hostile, "/dashboard"), hostile).toBe("/dashboard");
		}
	});
});
