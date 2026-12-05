import { LOCALES, type AppLocale } from "./locales";

/**
 * Best guess at the reader's language from the browser's own preference list
 * (`navigator.languages`), so a first visit opens in the language the device is
 * already set to instead of a fixed one.
 *
 * Kept free of SvelteKit imports so it can be unit-tested: the caller passes the
 * list, this only decides. Rules, in order:
 *
 * - an exact tag match wins (`id`, `en`);
 * - otherwise the first tag whose base language is one of ours (`id-ID`, `en-GB`);
 * - otherwise `null`, and the caller falls back to English.
 *
 * `id` is checked before `en` only per entry, not across entries: a device set to
 * `["en-US", "id-ID"]` gets English, because that is the reader's first choice.
 */
export function pickLocale(preferred: readonly string[] | null | undefined): AppLocale | null {
	for (const tag of preferred ?? []) {
		const normalized = tag.toLowerCase().replace("_", "-");
		const exact = LOCALES.find((locale) => locale === normalized);
		if (exact) return exact;
		const base = normalized.split("-")[0];
		const byBase = LOCALES.find((locale) => locale === base);
		if (byBase) return byBase;
	}
	return null;
}

/** `navigator.languages` (or `navigator.language`), as plain strings. */
export function deviceLanguages(): string[] {
	if (typeof navigator === "undefined") return [];
	const lazy = navigator as Navigator & { languages?: readonly string[] };
	const list = lazy.languages;
	if (list && list.length > 0) return [...list];
	return lazy.language ? [lazy.language] : [];
}
