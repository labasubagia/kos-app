// The locale the app opens with when the reader has not chosen one: the device's
// own language list, or English when that list holds neither of ours.
import { describe, expect, it } from "vitest";
import { pickLocale } from "../../src/lib/i18n/detect";

describe("pickLocale", () => {
	it("matches an exact tag", () => {
		expect(pickLocale(["id"])).toBe("id");
		expect(pickLocale(["en"])).toBe("en");
	});

	it("matches a regional tag by its base language", () => {
		expect(pickLocale(["id-ID"])).toBe("id");
		expect(pickLocale(["en-GB"])).toBe("en");
		expect(pickLocale(["en-US"])).toBe("en");
	});

	it("accepts an underscore tag, which some WebViews report", () => {
		expect(pickLocale(["id_ID"])).toBe("id");
	});

	it("follows the device's own order of preference", () => {
		expect(pickLocale(["en-US", "id-ID"])).toBe("en");
		expect(pickLocale(["id-ID", "en-US"])).toBe("id");
	});

	it("skips languages it does not speak and takes the next one", () => {
		expect(pickLocale(["de-DE", "id-ID"])).toBe("id");
		expect(pickLocale(["fr-FR", "en-NZ"])).toBe("en");
	});

	it("returns null when nothing matches, so the caller falls back", () => {
		expect(pickLocale(["de-DE"])).toBeNull();
		expect(pickLocale(["ja"])).toBeNull();
		expect(pickLocale([])).toBeNull();
		expect(pickLocale(null)).toBeNull();
		expect(pickLocale(undefined)).toBeNull();
	});

	it("is case-insensitive", () => {
		expect(pickLocale(["ID-id"])).toBe("id");
	});
});
