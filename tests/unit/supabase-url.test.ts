import { describe, expect, it } from "vitest";
import { resolveSupabaseUrl } from "$lib/supabase";

describe("resolveSupabaseUrl", () => {
	it("uses the internal URL on the server when it is set", () => {
		// The compose app container: 127.0.0.1 is the container, the gateway is a
		// sibling service. SSR has to follow the internal address.
		expect(resolveSupabaseUrl(true, "http://127.0.0.1:54321", "http://gateway:8000")).toBe("http://gateway:8000");
	});

	it("keeps the public URL in the browser even when the internal one is set", () => {
		// The browser never resolves `gateway`; it must stay on the published port.
		expect(resolveSupabaseUrl(false, "http://127.0.0.1:54321", "http://gateway:8000")).toBe("http://127.0.0.1:54321");
	});

	it("falls back to the public URL when no internal one is configured", () => {
		expect(resolveSupabaseUrl(true, "http://127.0.0.1:54321", undefined)).toBe("http://127.0.0.1:54321");
	});
});
