<script lang="ts">
	// The list toolbar: the Filter popover (button, active count badge, the fields
	// the page supplies, and "Clear all filters"), the sort and column menus, and
	// the page's own actions on the right. Pages keep their filter state and the
	// active filter count; only the shell moves here.
	import { Badge } from "$lib/components/ui/badge/index.js";
	import { Button } from "$lib/components/ui/button/index.js";
	import * as Tooltip from "$lib/components/ui/tooltip/index.js";
	import { Label } from "$lib/components/ui/label/index.js";
	import { Popover, PopoverContent, PopoverTrigger } from "$lib/components/ui/popover/index.js";
	import { Filter, Search, X } from "@lucide/svelte";
	import { t } from "svelte-i18n";
	import type { Snippet } from "svelte";
	import type { SortState } from "$lib/sorting";
	import SortMenu from "$lib/components/app/sort-menu.svelte";
	import ColumnMenu from "$lib/components/app/column-menu.svelte";

	let {
		activeFilters = false,
		activeCount = 0,
		onClear,
		sorts = $bindable([] as SortState<string>[]),
		sortOptions,
		visible = $bindable({}),
		columns,
		storageKey,
		leading,
		searchField,
		fields,
		actions,
	}: {
		/** Whether the badge is shown at all. */
		activeFilters?: boolean;
		/** Number shown in the badge. */
		activeCount?: number;
		onClear: () => void;
		sorts?: SortState<string>[];
		sortOptions: { key: string; label: string }[];
		visible?: Record<string, boolean>;
		columns: { key: string; label: string; locked?: boolean; hint?: string }[];
		storageKey: string;
		/** Extra controls before the filter button, e.g. a month picker. */
		leading?: Snippet;
		/** Free-text search field, kept outside the filter popover so it is always visible. */
		searchField?: Snippet;
		/** The filter popover's fields. Omit it when search is the only filter, so the
		 * Filter button does not open an empty popover. */
		fields?: Snippet;
		/** Right-hand side controls, e.g. the "Add …" button. */
		actions: Snippet;
	} = $props();

	// The filter tooltip and its popover share the trigger button; both are
	// controlled so one layer closes before the other opens (see the markup).
	let filterTipOpen = $state(false);
	let filterMenuOpen = $state(false);
</script>

<div class="flex flex-wrap items-center justify-between gap-2">
	<div class="flex flex-wrap items-center gap-2">
		{@render leading?.()}

		{#if searchField}
			<!-- Dense row: the Filter/Sort/Columns buttons are size="icon-sm" (h-8), so the
			     search field matches rather than sitting at the default h-10. The search
			     icon sits inside the field on the right; `[&_input]` beats the input's
			     own px-3 so the placeholder text never runs under it. -->
			<div class="relative w-full sm:w-56 [&_input]:h-8 [&_input]:pr-9">
				{@render searchField()}
				<Search
					class="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
					aria-hidden="true"
				/>
			</div>
		{/if}

		{#if fields}
			<!-- Tooltip and popover share one trigger, so both are controlled: the
			     tooltip is suppressed while the popover is open and closed on click,
			     otherwise the two layers stack and fight over the same hover. -->
			<Popover bind:open={filterMenuOpen} onOpenChange={() => (filterTipOpen = false)}>
				<PopoverTrigger>
					{#snippet child({ props: popoverProps })}
						<Tooltip.Root bind:open={filterTipOpen}>
							<Tooltip.Trigger>
								{#snippet child({ props: tooltipProps })}
									<Button {...tooltipProps} {...popoverProps} class="relative" aria-label={$t("list.filter")}>
										<Filter class="h-4 w-4" />
										{#if activeFilters && activeCount > 0}
											<Badge
												variant="secondary"
												class="absolute -top-1 -right-1 h-4 min-w-4 px-1 text-[10px] leading-none"
											>
												{activeCount}
											</Badge>
										{/if}
									</Button>
								{/snippet}
							</Tooltip.Trigger>
							{#if !filterMenuOpen}
								<Tooltip.Content>{$t("list.filter")}</Tooltip.Content>
							{/if}
						</Tooltip.Root>
					{/snippet}
				</PopoverTrigger>
				<PopoverContent class="w-80 p-4" side="bottom" align="end">
					<div class="space-y-4">
						{@render fields()}
					</div>
					<div class="mt-4 border-t pt-3">
						<button
							type="button"
							class="text-destructive flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-sm hover:bg-destructive/10"
							onclick={onClear}
						>
							<span>{$t("list.clearAllFilters")}</span>
							<X class="h-3.5 w-3.5" />
						</button>
					</div>
				</PopoverContent>
			</Popover>
		{/if}

		<SortMenu bind:sorts options={sortOptions} />
		<ColumnMenu bind:visible options={columns} {storageKey} />
	</div>

	{@render actions()}
</div>
