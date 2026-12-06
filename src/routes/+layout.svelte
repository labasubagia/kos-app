<script lang="ts">
	import "../app.css";
	// Side-effect import: installs the catalogs and picks the language before any
	// page renders its first string.
	import "$lib/i18n";
	import { ModeWatcher } from "mode-watcher";
	import { locale } from "svelte-i18n";
	import { FALLBACK_LOCALE } from "$lib/i18n";
	import { Toaster } from "$lib/components/ui/sonner";
	import * as Tooltip from "$lib/components/ui/tooltip";
	import type { LayoutProps } from "./$types";

	let { children }: LayoutProps = $props();

	// Keep <html lang> in step with the UI language: screen readers, spellcheck and
	// hyphenation read it, and the prerendered shell can only ship one. The default
	// is in app.html, so this only has to follow a switch.
	$effect(() => {
		document.documentElement.lang = $locale ?? FALLBACK_LOCALE;
	});
</script>

<!-- Two jobs: it injects the pre-paint script that sets the `dark` class before the
     first frame (so a dark-mode reload never flashes white), and it keeps the class
     in sync with the stored preference and the OS. It lives in the root layout, not
     the app shell, so /login, /signup and /create-tenant follow the theme too. -->
<ModeWatcher track />

<!-- One tooltip provider for the whole app: table row actions and the occupancy
     timeline both hang tooltips off it, so the delay is a single decision. -->
<Tooltip.Provider delayDuration={150}>
	{@render children()}
</Tooltip.Provider>

<Toaster closeButton richColors />
