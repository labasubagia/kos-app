<script lang="ts">
	import { onMount } from "svelte";
	import ChevronDownIcon from "@lucide/svelte/icons/chevron-down";
	import MonitorIcon from "@lucide/svelte/icons/monitor";
	import MoonIcon from "@lucide/svelte/icons/moon";
	import SunIcon from "@lucide/svelte/icons/sun";
	import type { LucideIcon } from "@lucide/svelte";
	import { resetMode, setMode, userPrefersMode } from "mode-watcher";
	import { t } from "svelte-i18n";
	import { Button } from "$lib/components/ui/button";
	import * as DropdownMenu from "$lib/components/ui/dropdown-menu";

	/**
	 * The theme switch, in the two places the app offers it: a row above the account
	 * block in the sidebar (reachable from every page) and a row of buttons in the
	 * Settings card. Both write through `mode-watcher`, so they always agree.
	 */
	let { variant = "row" }: { variant?: "row" | "buttons" } = $props();

	// The stored preference, not the resolved theme: "System" stays its own answer
	// while the OS happens to be dark, otherwise the menu could never offer it back.
	type ThemeChoice = "system" | "light" | "dark";

	const modes: { value: ThemeChoice; labelKey: string; icon: LucideIcon }[] = [
		{ value: "system", labelKey: "theme.system", icon: MonitorIcon },
		{ value: "light", labelKey: "theme.light", icon: SunIcon },
		{ value: "dark", labelKey: "theme.dark", icon: MoonIcon },
	];

	// Every route is prerendered, so the server renders "System" and a browser with a
	// stored "dark" would hydrate different text. Staying on "System" until mount
	// keeps the markup identical; mode-watcher's head script already painted the
	// right theme, so this only delays the label by one frame.
	let mounted = $state(false);
	onMount(() => {
		mounted = true;
	});

	const preference = $derived(mounted ? userPrefersMode.current : "system");
	const active = $derived(modes.find((item) => item.value === preference) ?? modes[0]);

	function choose(value: ThemeChoice) {
		// `resetMode` is how mode-watcher stores "follow the OS"; `setMode("system")`
		// writes the same value, but the pair documents the intent.
		if (value === "system") resetMode();
		else setMode(value);
	}
</script>

{#if variant === "row"}
	<DropdownMenu.Root>
		<DropdownMenu.Trigger>
			{#snippet child({ props })}
				<!-- A full-width row rather than a 32px icon in the header: the sidebar is
				     256px wide and every inline control there truncates the boarding-house
				     name or the signed-in email. A row costs height, which the nav has. -->
				<button
					{...props}
					class="flex w-full items-center gap-3 px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
					aria-label={$t("theme.rowAria", { values: { name: $t(active.labelKey) } })}
				>
					<active.icon class="h-4 w-4 shrink-0 opacity-70" />
					{$t("theme.label")}
					<span class="ml-auto truncate text-xs">{$t(active.labelKey)}</span>
					<ChevronDownIcon class="h-3.5 w-3.5 shrink-0 opacity-70" />
				</button>
			{/snippet}
		</DropdownMenu.Trigger>
		<DropdownMenu.Content align="start" class="w-44">
			<DropdownMenu.RadioGroup
				aria-label={$t("theme.label")}
				value={preference}
				onValueChange={(value) => choose(value as ThemeChoice)}
			>
				{#each modes as item}
					<DropdownMenu.RadioItem value={item.value} closeOnSelect>
						<item.icon class="h-4 w-4" />
						{$t(item.labelKey)}
					</DropdownMenu.RadioItem>
				{/each}
			</DropdownMenu.RadioGroup>
		</DropdownMenu.Content>
	</DropdownMenu.Root>
{:else}
	<div class="flex flex-wrap gap-2" role="group" aria-label={$t("theme.label")}>
		{#each modes as item}
			{@const selected = preference === item.value}
			<!-- The selected choice fills with `primary`, the same mark the sidebar uses
			     for the active page: outline-vs-secondary was too faint to read in dark. -->
			<Button
				variant={selected ? "default" : "outline"}
				size="sm"
				aria-pressed={selected}
				onclick={() => choose(item.value)}
			>
				<item.icon class="h-4 w-4" />
				{$t(item.labelKey)}
			</Button>
		{/each}
	</div>
{/if}
