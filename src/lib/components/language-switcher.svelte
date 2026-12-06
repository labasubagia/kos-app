<script lang="ts">
	import { t, locale } from "svelte-i18n";
	import ChevronDownIcon from "@lucide/svelte/icons/chevron-down";
	import LanguagesIcon from "@lucide/svelte/icons/languages";
	import { Button } from "$lib/components/ui/button";
	import * as DropdownMenu from "$lib/components/ui/dropdown-menu";
	import { FALLBACK_LOCALE, LOCALES, LOCALE_LABELS, applyLocale, isAppLocale, type AppLocale } from "$lib/i18n";

	/**
	 * The language switch, in the same two places as the theme switch: a row above
	 * the account block in the sidebar and a row of buttons in the Settings card.
	 * Both write through `applyLocale`, so they always agree.
	 */
	let { variant = "row" }: { variant?: "row" | "buttons" } = $props();

	// `$locale` is null until a catalog is parsed; fall back to the default so the
	// row never renders an empty label.
	const active = $derived(isAppLocale($locale) ? $locale : FALLBACK_LOCALE);

	function choose(next: AppLocale) {
		applyLocale(next);
	}
</script>

{#if variant === "row"}
	<DropdownMenu.Root>
		<DropdownMenu.Trigger>
			{#snippet child({ props })}
				<button
					{...props}
					class="flex w-full items-center gap-3 px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
					aria-label="{$t('language.label')}: {LOCALE_LABELS[active]}"
				>
					<LanguagesIcon class="h-4 w-4 shrink-0 opacity-70" />
					{$t("language.label")}
					<span class="ml-auto truncate text-xs">{LOCALE_LABELS[active]}</span>
					<ChevronDownIcon class="h-3.5 w-3.5 shrink-0 opacity-70" />
				</button>
			{/snippet}
		</DropdownMenu.Trigger>
		<DropdownMenu.Content align="start" class="w-52">
			<DropdownMenu.RadioGroup
				aria-label={$t("language.label")}
				value={active}
				onValueChange={(value) => choose(value as AppLocale)}
			>
				{#each LOCALES as option}
					<DropdownMenu.RadioItem value={option} closeOnSelect>{LOCALE_LABELS[option]}</DropdownMenu.RadioItem>
				{/each}
			</DropdownMenu.RadioGroup>
		</DropdownMenu.Content>
	</DropdownMenu.Root>
{:else}
	<div class="flex flex-wrap gap-2" role="group" aria-label={$t("language.label")}>
		{#each LOCALES as option}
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
