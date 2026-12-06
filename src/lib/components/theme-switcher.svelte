<script lang="ts">
	import { onMount } from "svelte";
	import MonitorIcon from "@lucide/svelte/icons/monitor";
	import MoonIcon from "@lucide/svelte/icons/moon";
	import SunIcon from "@lucide/svelte/icons/sun";
	import type { LucideIcon } from "@lucide/svelte";
	import { resetMode, setMode, userPrefersMode } from "mode-watcher";
	import { t } from "svelte-i18n";
	import { Button } from "$lib/components/ui/button";
	import * as DropdownMenu from "$lib/components/ui/dropdown-menu";
	import * as Tooltip from "$lib/components/ui/tooltip/index.js";

	/**
	 * The theme switch, in the two places the app offers it: an icon toggle above
	 * the account block in the sidebar (reachable from every page) and a row of
	 * buttons in the Settings card. Both write through `mode-watcher`, so they
	 * always agree.
	 */
	let { variant = "row" }: { variant?: "row" | "buttons" } = $props();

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
	const next = $derived(modes[(modes.indexOf(active) + 1) % modes.length]);

	function choose(value: ThemeChoice) {
		// `resetMode` is how mode-watcher stores "follow the OS"; `setMode("system")`
		// writes the same value, but the pair documents the intent.
		if (value === "system") resetMode();
		else setMode(value);
	}
</script>

{#if variant === "row"}
	<!-- One icon toggle instead of a menu: the icon shows the current preference,
	     one click cycles to the next (system → light → dark → system), and the
	     tooltip names both the current and the next mode. -->
	<Tooltip.Root>
		<Tooltip.Trigger>
			{#snippet child({ props })}
				<Button
					{...props}
					variant="ghost"
					size="icon-sm"
					class="text-muted-foreground hover:text-foreground"
					aria-label={$t("theme.rowAria", { values: { name: $t(active.labelKey) } })}
					onclick={() => choose(next.value)}
				>
					<active.icon class="h-4 w-4" />
				</Button>
			{/snippet}
		</Tooltip.Trigger>
		<Tooltip.Content>
			{$t("theme.label")}: {$t(active.labelKey)} → {$t(next.labelKey)}
		</Tooltip.Content>
	</Tooltip.Root>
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
