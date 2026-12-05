<script lang="ts">
	// The list toolbar: the Filter popover (button, active count badge, the fields
	// the page supplies, and "Clear all filters"), the sort and column menus, and
	// the page's own actions on the right. Pages keep their filter state and the
	// active filter count; only the shell moves here.
	import { Badge } from "$lib/components/ui/badge/index.js";
	import { Button } from "$lib/components/ui/button/index.js";
	import { Label } from "$lib/components/ui/label/index.js";
	import { Popover, PopoverContent, PopoverTrigger } from "$lib/components/ui/popover/index.js";
	import { Filter, X } from "@lucide/svelte";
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
</script>

<div class="flex flex-wrap items-center justify-between gap-2">
	<div class="flex flex-wrap items-center gap-2">
		{@render leading?.()}

		{#if searchField}
			<!-- Dense row: the Filter/Sort/Columns buttons are size="sm" (h-8), so the
			     search field matches rather than sitting at the default h-10. -->
			<div class="w-full sm:w-56 [&_input]:h-8">{@render searchField()}</div>
		{/if}

		{#if fields}
			<Popover>
				<PopoverTrigger>
					{#snippet child({ props })}
						<Button variant="outline" size="sm" {...props} class="gap-2">
							<Filter class="h-4 w-4" />
							{$t("list.filter")}
							{#if activeFilters}
								<Badge variant="secondary" class="ml-1 h-5 px-1.5 text-xs">{activeCount}</Badge>
							{/if}
						</Button>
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
