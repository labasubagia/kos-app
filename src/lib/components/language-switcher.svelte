<script lang="ts">
	import { t, locale } from "svelte-i18n";
	import LanguagesIcon from "@lucide/svelte/icons/languages";
	import * as DropdownMenu from "$lib/components/ui/dropdown-menu";
	import { Button } from "$lib/components/ui/button";
	import { FALLBACK_LOCALE, LOCALES, LOCALE_LABELS, applyLocale, isAppLocale, type AppLocale } from "$lib/i18n";

	/**
	 * The language switch, in the same two places as the theme switch: a submenu
	 * inside the sidebar's account menu and a row of buttons in the Settings
	 * card. Both write through `applyLocale`, so they always agree.
	 */
	let { variant = "buttons" }: { variant?: "menu" | "buttons" } = $props();

	// `$locale` is null until a catalog is parsed; fall back to the default so the
	// row never renders an empty label.
	const active = $derived(isAppLocale($locale) ? $locale : FALLBACK_LOCALE);

	function choose(next: AppLocale) {
		applyLocale(next);
	}
</script>

{#if variant === "menu"}
	<!-- A submenu of the account menu: the trigger names the current locale as a
	     code, the content names every language in that language (no flags — a
	     flag stands for a country, not a language). -->
	<DropdownMenu.Sub>
		<DropdownMenu.SubTrigger>
			<LanguagesIcon class="h-4 w-4" />
			{$t("language.label")}
			<span class="flex-1 text-right text-xs uppercase text-muted-foreground">{active}</span>
		</DropdownMenu.SubTrigger>
		<DropdownMenu.SubContent class="w-44">
			<DropdownMenu.RadioGroup
				aria-label={$t("language.label")}
				value={active}
				onValueChange={(value) => choose(value as AppLocale)}
			>
				{#each LOCALES as option (option)}
					<DropdownMenu.RadioItem value={option} closeOnSelect>
						{LOCALE_LABELS[option]}
					</DropdownMenu.RadioItem>
				{/each}
			</DropdownMenu.RadioGroup>
		</DropdownMenu.SubContent>
	</DropdownMenu.Sub>
{:else}
	<div class="flex flex-wrap gap-2" role="group" aria-label={$t("language.label")}>
		{#each LOCALES as option (option)}
			<Button
				variant={active === option ? "default" : "outline"}
				size="sm"
				aria-pressed={active === option}
				onclick={() => choose(option)}
			>
				{LOCALE_LABELS[option]}
			</Button>
		{/each}
	</div>
{/if}
