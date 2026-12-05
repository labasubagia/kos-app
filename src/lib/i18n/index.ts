import { browser } from "$app/env";
import { addMessages, init, locale } from "svelte-i18n";
import { en } from "./en";
import { id } from "./id";

/**
 * The app's translation setup. One module owns the catalog list, the stored
 * preference and the store `$t` / `$locale` read from every component.
 *
 * Only two locales exist on purpose: the product is Indonesian-facing, English
 * is kept because it is the language the codebase and the e2e suite are written
 * in. Adding a third locale means adding it to `LOCALES`, the `LocaleLabels`
 * map and a catalog file — nothing else.
 */
export const LOCALES = ["id", "en"] as const;

export type AppLocale = (typeof LOCALES)[number];

/** New visitors get Indonesian; English stays selectable in Settings. */
export const DEFAULT_LOCALE: AppLocale = "id";

/** Per device, like the theme (`mode-watcher`) — not workspace data. */
export const LOCALE_STORAGE_KEY = "kos.locale";

/** Endonyms: a language picker should name each language in that language. */
export const LOCALE_LABELS: Record<AppLocale, string> = {
	id: "Bahasa Indonesia",
	en: "English",
};

export function isAppLocale(value: unknown): value is AppLocale {
	return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/**
 * BCP-47 tags for `Intl` date and number formatting, one per UI locale. `en` maps
 * to `en-GB` because that is the format the app has always shown (`12 Feb 2027`).
 */
export const INTL_TAGS: Record<AppLocale, string> = { id: "id-ID", en: "en-GB" };

export function intlTag(current: string | null | undefined): string {
	return isAppLocale(current) ? INTL_TAGS[current] : INTL_TAGS[DEFAULT_LOCALE];
}

/**
 * BCP-47 tag for the calendar widget, which names each day cell for assistive
 * tech. English stays `en-US` because that is what the component rendered before
 * localization — the e2e suite matches "December 5, 2026" in those cells.
 */
export const CALENDAR_TAGS: Record<AppLocale, string> = { id: "id-ID", en: "en-US" };

export function calendarTag(current: string | null | undefined): string {
	return isAppLocale(current) ? CALENDAR_TAGS[current] : CALENDAR_TAGS[DEFAULT_LOCALE];
}

/**
 * The locale to start with. Reads the stored preference in the browser; during
 * prerender (Node, no localStorage) this is `DEFAULT_LOCALE`, so the static HTML
 * ships in the default language.
 */
export function initialLocale(): AppLocale {
	if (!browser) return DEFAULT_LOCALE;
	try {
		const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
		return isAppLocale(stored) ? stored : DEFAULT_LOCALE;
	} catch {
		// A browser with storage blocked (private mode, site-data settings) must
		// still get a working app, just without a remembered choice.
		return DEFAULT_LOCALE;
	}
}

/** Switch the UI language and remember the choice for this browser. */
export function applyLocale(next: AppLocale) {
	locale.set(next);
	if (browser) {
		try {
			localStorage.setItem(LOCALE_STORAGE_KEY, next);
		} catch {
			/* storage unavailable: the switch still works for this page view */
		}
	}
}

addMessages("en", en as unknown as Record<string, string>);
addMessages("id", id as unknown as Record<string, string>);

init({ fallbackLocale: "en", initialLocale: initialLocale() });
