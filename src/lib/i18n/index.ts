import { browser } from "$app/env";
import { addMessages, init, locale } from "svelte-i18n";
import { en } from "./en";
import { id } from "./id";
import { isAppLocale, type AppLocale } from "./locales";
import { deviceLanguages, pickLocale } from "./detect";

export { LOCALES, LOCALE_LABELS, isAppLocale } from "./locales";
export type { AppLocale } from "./locales";

/**
 * The app's translation setup. One module owns the catalog list, the reader's
 * choice and the store `$t` / `$locale` read from every component.
 *
 * Only two locales exist on purpose: the product is Indonesian-facing, English is
 * the language the codebase and the e2e suite are written in. Adding a third
 * locale means adding it to `LOCALES`, `LOCALE_LABELS` and a catalog file.
 */

/**
 * What a reader gets when nothing else decides: the language of their device, or
 * — when that is neither Indonesian nor English — English.
 */
export const FALLBACK_LOCALE: AppLocale = "en";

/** Per device, like the theme (`mode-watcher`) — not workspace data. */
export const LOCALE_STORAGE_KEY = "kos.locale";

/**
 * BCP-47 tags for `Intl` date and number formatting, one per UI locale. `en` maps
 * to `en-GB` because that is the format the app has always shown (`12 Feb 2027`).
 */
export const INTL_TAGS: Record<AppLocale, string> = { id: "id-ID", en: "en-GB" };

export function intlTag(current: string | null | undefined): string {
	return isAppLocale(current) ? INTL_TAGS[current] : INTL_TAGS[FALLBACK_LOCALE];
}

/**
 * BCP-47 tag for the calendar widget, which names each day cell for assistive
 * tech. English stays `en-US` because that is what the component rendered before
 * localization — the e2e suite matches "December 5, 2026" in those cells.
 */
export const CALENDAR_TAGS: Record<AppLocale, string> = { id: "id-ID", en: "en-US" };

export function calendarTag(current: string | null | undefined): string {
	return isAppLocale(current) ? CALENDAR_TAGS[current] : CALENDAR_TAGS[FALLBACK_LOCALE];
}

/**
 * The locale to open with, in order of authority:
 *
 * 1. the reader's own choice for this browser (`kos.locale`);
 * 2. the device's language list (`navigator.languages`), so a phone set to
 *    Indonesian opens in Indonesian and one set to anything else in English;
 * 3. `FALLBACK_LOCALE`.
 *
 * During prerender (Node) there is no `navigator`, so the static HTML ships in
 * `FALLBACK_LOCALE`; the browser resolves the real value before the first render.
 */
export function initialLocale(): AppLocale {
	if (!browser) return FALLBACK_LOCALE;
	try {
		const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
		if (isAppLocale(stored)) return stored;
	} catch {
		// A browser with storage blocked (private mode, site-data settings) must
		// still get a working app, just without a remembered choice.
	}
	return pickLocale(deviceLanguages()) ?? FALLBACK_LOCALE;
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
