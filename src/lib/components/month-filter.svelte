<script lang="ts">
	import * as Popover from "$lib/components/ui/popover";
	import { Button } from "$lib/components/ui/button";
	import { cn } from "$lib/utils.js";
	import { t, locale } from "svelte-i18n";
	import { MONTH_SHORT, MONTH_SHORT_ID, isIndonesian, periodLabel } from "$lib/logic/bills";
	import { businessToday } from "$lib/stores/auth.svelte";

	// Month filter used by list pages. `value` is a YYYY-MM period, or "" for
	// "all months" when `allowAll` is enabled. Defaults to the current month.
	let {
		id = "",
		value = $bindable(""),
		allowAll = true,
		onchange,
		class: className = "",
	}: {
		id?: string;
		value: string;
		allowAll?: boolean;
		onchange?: (value: string) => void;
		class?: string;
	} = $props();

	// The visible month starts on the business month, loaded from the server after
	// auth (#224): the browser's clock must not decide which month is "now". The
	// value only seeds `gridYear`; the layout does not mount before it is loaded.
	const currentPeriod = ($businessToday ?? "").slice(0, 7);
	const firstPeriod = value || currentPeriod;

	let open = $state(false);
	let gridYear = $state(Number(firstPeriod.slice(0, 4)));

	// Reopening the popover should start on the year of the current selection.
	$effect(() => {
		if (open) gridYear = Number((value || currentPeriod).slice(0, 4));
	});

	const selectedMonth = $derived(value ? Number(value.slice(5, 7)) : 0);
	const months = $derived(isIndonesian($locale) ? MONTH_SHORT_ID : MONTH_SHORT);

	function choose(year: number, month: number) {
		value = `${year}-${String(month).padStart(2, "0")}`;
		open = false;
		onchange?.(value);
	}

	function chooseAll() {
		value = "";
		open = false;
		onchange?.("");
	}
</script>

<Popover.Root bind:open>
	<Popover.Trigger
		id={id || undefined}
		data-testid="month-filter"
		class={cn(
			"inline-flex h-10 shrink-0 items-center gap-2 border border-input bg-background px-3 text-sm transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none data-[state=open]:bg-accent",
			className,
		)}
	>
		{periodLabel(value, $locale, $t("common.allMonths"))}
	</Popover.Trigger>
	<Popover.Content align="start" class="w-auto p-3">
		<div class="flex items-center justify-between">
			<Button size="sm" variant="ghost" onclick={() => (gridYear -= 1)} aria-label={$t("picker.previousYear")}>‹</Button
			>
			<span class="text-sm font-medium">{gridYear}</span>
			<Button size="sm" variant="ghost" onclick={() => (gridYear += 1)} aria-label={$t("picker.nextYear")}>›</Button>
		</div>
		<div class="mt-2 grid grid-cols-3 gap-1">
			{#each months as label, i}
				<Button
					size="sm"
					variant={gridYear === Number(firstPeriod.slice(0, 4)) && i + 1 === selectedMonth ? "default" : "ghost"}
					class="h-8"
					onclick={() => choose(gridYear, i + 1)}
				>
					{label}
				</Button>
			{/each}
		</div>
		{#if allowAll}
			<div class="mt-2 border-t pt-2">
				<Button size="sm" variant="ghost" class="w-full" onclick={chooseAll}>{$t("common.allMonths")}</Button>
			</div>
		{/if}
	</Popover.Content>
</Popover.Root>
