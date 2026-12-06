/**
 * The locale identities, kept in their own module so the detector can use them
 * without importing the SvelteKit-aware setup in `index.ts`.
 */
export const LOCALES = ["id", "en"] as const;

export type AppLocale = (typeof LOCALES)[number];

/** Endonyms: a language picker should name each language in that language. */
export const LOCALE_LABELS: Record<AppLocale, string> = {
	id: "Bahasa Indonesia",
	en: "English",
};

export function isAppLocale(value: unknown): value is AppLocale {
	return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}
