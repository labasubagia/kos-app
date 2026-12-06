<script lang="ts">
	import { onMount } from "svelte";
	import MonitorIcon from "@lucide/svelte/icons/monitor";
	import MoonIcon from "@lucide/svelte/icons/moon";
	import SunIcon from "@lucide/svelte/icons/sun";
	import type { LucideIcon } from "@lucide/svelte";
	import { resetMode, setMode, userPrefersMode } from "mode-watcher";
	import { t } from "svelte-i18n";
	import * as DropdownMenu from "$lib/components/ui/dropdown-menu";
	import { Button } from "$lib/components/ui/button";

	/**
	 * The theme switch, in the two places the app offers it: a submenu inside the
	 * sidebar's account menu (reachable from every page) and a row of buttons in
	 * the Settings card. Both write through `mode-watcher`, so they always agree.
	 */
	let { variant = "buttons" }: { variant?: "menu" | "buttons" } = $props();

	// The stored preference, not the resolved theme: "System" stays its own answer
	// while the OS happens to be dark, otherwise the switch could never offer it back.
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

{#if variant === "menu"}
	<!-- A submenu of the account menu: the trigger names the current preference,
	     the content offers every mode as a radio choice. -->
	<DropdownMenu.Sub>
		<DropdownMenu.SubTrigger>
			<active.icon class="h-4 w-4" />
			{$t("theme.label")}
			<!-- `flex-1` + `text-right`: the value hugs the chevron at the right edge
			     instead of floating mid-row (the trigger's own chevron carries
			     `ml-auto`, which splits the free space with a second `ml-auto`). -->
			<span class="flex-1 text-right text-xs text-muted-foreground">{$t(active.labelKey)}</span>
		</DropdownMenu.SubTrigger>
		<DropdownMenu.SubContent class="w-44">
			<DropdownMenu.RadioGroup
				aria-label={$t("theme.label")}
				value={active.value}
				onValueChange={(value) => choose(value as ThemeChoice)}
			>
				{#each modes as item (item.value)}
					<DropdownMenu.RadioItem value={item.value} closeOnSelect>
						<item.icon class="h-4 w-4" />
						{$t(item.labelKey)}
					</DropdownMenu.RadioItem>
				{/each}
			</DropdownMenu.RadioGroup>
		</DropdownMenu.SubContent>
	</DropdownMenu.Sub>
{:else}
	<div class="flex flex-wrap gap-2" role="group" aria-label={$t("theme.label")}>
		{#each modes as item (item.value)}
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
