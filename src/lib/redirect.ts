// A `?redirect=` value is attacker-controllable input: it arrives in the URL,
// and the login/create-tenant pages navigate to it after a successful sign-in.
// Only same-site paths are allowed, so it can never become an open redirect to
// another origin (`//evil.example`, `https://evil.example`, `javascript:`).
/** Returns `raw` when it is a plain same-site path, otherwise `fallback`. */
export function safeRedirect(raw: string | null | undefined, fallback: string): string {
	if (!raw) return fallback;
	if (!raw.startsWith("/") || raw.startsWith("//")) return fallback;
	// Some browsers normalize a backslash to a slash ("/\evil.example").
	if (raw.includes("\\")) return fallback;
	return raw;
}
