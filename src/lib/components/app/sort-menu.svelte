<script lang="ts">
	import { ChevronUp, ChevronDown, ArrowUpDown, ArrowUp, ArrowDown, X, Plus } from "@lucide/svelte";
	import { t } from "svelte-i18n";
	import { Popover, PopoverContent, PopoverTrigger } from "$lib/components/ui/popover/index.js";
	import { Badge } from "$lib/components/ui/badge/index.js";
	import { Button } from "$lib/components/ui/button/index.js";
	import * as Tooltip from "$lib/components/ui/tooltip/index.js";
	import { moveSort, addSort, removeSort, toggleSortDir, clearSorts, type SortDir, type SortState } from "$lib/sorting";

	interface SortOption {
		key: string;
		label: string;
		// The direction a first click starts in; ascending when omitted.
		dir?: SortDir;
	}

	let {
		sorts = $bindable([] as SortState<string>[]),
		options = [],
	}: {
		sorts: SortState<string>[];
		options: SortOption[];
	} = $props();

	// The sort tooltip and its popover share the trigger button; both are
	// controlled so one layer closes before the other opens (see the markup).
	let tipOpen = $state(false);
	let menuOpen = $state(false);
</script>

<Popover>
	<PopoverTrigger>
		{#snippet child({ props: popoverProps })}
			<Tooltip.Root>
				<Tooltip.Trigger>
					{#snippet child({ props: tooltipProps })}
						<!-- Icon-only with a hover tooltip, like the row actions; the
						     active sort count rides as a small superscript badge. The
						     popover trigger owns the click, so its props spread last. -->
						<Button
							variant="outline"
							size="icon-sm"
							{...tooltipProps}
							{...popoverProps}
							class="relative"
							aria-label={$t("list.sort.button")}
						>
							<ArrowUpDown class="h-4 w-4" />
							{#if sorts.length > 0}
								<Badge variant="secondary" class="absolute -top-1 -right-1 h-4 min-w-4 px-1 text-[10px] leading-none">
									{sorts.length}
								</Badge>
							{/if}
						</Button>
					{/snippet}
				</Tooltip.Trigger>
				{#if !menuOpen}
					<Tooltip.Content>{$t("list.sort.button")}</Tooltip.Content>
				{/if}
			</Tooltip.Root>
		{/snippet}
	</PopoverTrigger>
	<PopoverContent class="w-80 p-4" side="bottom" align="end">
		{#if sorts.length > 0}
			<!-- Active sorts (priority order) -->
			<div>
				<p class="px-2 py-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
					{$t("list.sort.applied")}
				</p>
				{#each sorts as s, i (s.key)}
					<div class="flex items-center gap-2 px-2 py-1.5">
						<Button
							variant="ghost"
							size="icon-sm"
							class="h-6 w-6 p-0 cursor-pointer opacity-50 hover:opacity-100 disabled:opacity-20 disabled:cursor-not-allowed"
							onclick={() => (sorts = moveSort(sorts, i, -1))}
							disabled={i === 0}
							aria-label={$t("list.sort.moveUp")}
						>
							<ChevronUp class="h-3.5 w-3.5" />
						</Button>
						<Button
							variant="ghost"
							size="icon-sm"
							class="h-6 w-6 p-0 cursor-pointer opacity-50 hover:opacity-100 disabled:opacity-20 disabled:cursor-not-allowed"
							onclick={() => (sorts = moveSort(sorts, i, 1))}
							disabled={i === sorts.length - 1}
							aria-label={$t("list.sort.moveDown")}
						>
							<ChevronDown class="h-3.5 w-3.5" />
						</Button>
						<span class="text-sm flex-1">{options.find((o) => o.key === s.key)?.label ?? s.key}</span>
						<!-- Direction toggle button -->
						<Button
							variant="outline"
							size="sm"
							class="h-6 px-2 text-xs gap-1 cursor-pointer"
							onclick={() => (sorts = toggleSortDir(sorts, s.key))}
						>
							{#if s.dir === "asc"}
								<ArrowUp class="h-3.5 w-3.5" />
							{:else}
								<ArrowDown class="h-3.5 w-3.5" />
							{/if}
						</Button>
						<Button
							variant="ghost"
							size="icon-sm"
							class="h-6 w-6 p-0 text-destructive hover:bg-destructive/10"
							onclick={() => (sorts = removeSort(sorts, s.key))}
							aria-label={$t("list.sort.remove")}
						>
							<X class="h-3.5 w-3.5" />
						</Button>
					</div>
				{/each}
			</div>
			<hr class="border-border" />
		{/if}
		<!-- Available columns to add -->
		<div>
			<p class="px-2 py-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{$t("list.sort.add")}</p>
			{#each options as opt (opt.key)}
				{#if !sorts.some((s) => s.key === opt.key)}
					<button
						type="button"
						class="flex items-center justify-between gap-2 w-full px-2 py-1.5 text-sm text-left hover:bg-accent rounded"
						onclick={() => (sorts = addSort(sorts, opt.key, opt.dir))}
					>
						<span>{opt.label}</span>
						<Plus class="h-3.5 w-3.5 text-muted-foreground" />
					</button>
				{/if}
			{/each}
		</div>

		<div class="pt-3 border-t">
			<button
				type="button"
				class="text-destructive flex items-center justify-between gap-2 w-full px-2 py-1.5 text-sm hover:bg-destructive/10 rounded"
				onclick={() => (sorts = clearSorts())}
			>
				<span>{$t("list.sort.clear")}</span>
				<X class="h-3.5 w-3.5" />
			</button>
		</div>
	</PopoverContent>
</Popover>
