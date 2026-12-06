<script lang="ts">
	import { t, locale } from "svelte-i18n";
	import * as DropdownMenu from "$lib/components/ui/dropdown-menu";
	import { Button } from "$lib/components/ui/button/index.js";
	import Flag from "$lib/components/flag.svelte";
	import { FALLBACK_LOCALE, LOCALES, LOCALE_LABELS, applyLocale, isAppLocale, type AppLocale } from "$lib/i18n";

	/**
	 * The language switch, in the same two places as the theme switch: a flag icon
	 * above the account block in the sidebar and a row of buttons in the Settings
	 * card. Both write through `applyLocale`, so they always agree.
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
	<!-- Icon-only trigger: the flag is the state, the title/aria label names it.
	     A bits-ui Tooltip cannot wrap the menu trigger without the two fighting
	     over the same element's props, so the native title carries the hint. -->
	<DropdownMenu.Root>
		<DropdownMenu.Trigger>
			{#snippet child({ props })}
				<button
					{...props}
					class="flex h-8 w-10 items-center justify-center rounded border border-transparent text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground aria-expanded:bg-sidebar-accent"
					title="{$t('language.label')}: {LOCALE_LABELS[active]}"
					aria-label="{$t('language.label')}: {LOCALE_LABELS[active]}"
				>
					<Flag locale={active} />
				</button>
			{/snippet}
		</DropdownMenu.Trigger>
		<DropdownMenu.Content align="start" class="w-52">
			<DropdownMenu.RadioGroup
				aria-label={$t("language.label")}
				value={active}
				onValueChange={(value) => choose(value as AppLocale)}
			>
				{#each LOCALES as option (option)}
					<DropdownMenu.RadioItem value={option} closeOnSelect>
						<Flag locale={option} />
						{LOCALE_LABELS[option]}
					</DropdownMenu.RadioItem>
				{/each}
			</DropdownMenu.RadioGroup>
		</DropdownMenu.Content>
	</DropdownMenu.Root>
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
