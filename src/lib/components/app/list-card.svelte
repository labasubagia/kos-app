<script lang="ts">
	// The card every list page wraps its table in: skeleton rows while loading,
	// "nothing matches" and "nothing yet" states, the table itself, and the
	// pagination footer. Pages supply the skeleton and the table markup.
	import { Button } from "$lib/components/ui/button/index.js";
	import { X } from "@lucide/svelte";
	import { t } from "svelte-i18n";
	import type { Snippet } from "svelte";
	import TablePagination from "$lib/components/app/table-pagination.svelte";
	import { DEFAULT_PAGE_SIZE } from "$lib/list-query";

	let {
		loading = false,
		total,
		filtered = false,
		filteredTitle,
		filteredText,
		emptyTitle,
		emptyText,
		onClear,
		page = $bindable(1),
		pageSize = $bindable(DEFAULT_PAGE_SIZE),
		/** Optional heading and note above the table, mirroring the arrears card. */
		heading = "",
		note = "",
		skeleton,
		table,
	}: {
		loading?: boolean;
		total: number;
		/** Whether filters are active, so an empty list can say why. */
		filtered?: boolean;
		filteredTitle?: string;
		filteredText?: string;
		emptyTitle: string;
		emptyText: string;
		onClear?: () => void;
		page?: number;
		pageSize?: number;
		heading?: string;
		note?: string;
		skeleton: Snippet;
		table: Snippet;
	} = $props();
</script>

<div class="rounded-2xl border bg-card">
	{#if heading || note}
		<div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b px-2 py-2">
			{#if heading}
				<h2 class="text-sm font-semibold">{heading}</h2>
			{/if}
			{#if note}
				<p class="text-xs text-muted-foreground" data-testid="list-note">{note}</p>
			{/if}
		</div>
	{/if}
	{#if filtered && !loading && total > 0}
		<div class="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-xs text-muted-foreground">
			<span data-testid="filtered-note">
				{$t("list.filteredNote", { values: { count: total } })}
			</span>
			{#if onClear}
				<button type="button" class="underline underline-offset-2 hover:text-foreground" onclick={onClear}>
					{$t("list.clearFilters")}
				</button>
			{/if}
		</div>
	{/if}
	{#if loading}
		{@render skeleton()}
	{:else if total === 0 && filtered}
		<div class="flex flex-col items-center gap-1 p-10 text-center">
			<p class="text-sm font-medium">{filteredTitle ?? $t("list.filteredTitle")}</p>
			<p class="text-sm text-muted-foreground">{filteredText ?? $t("list.filteredText")}</p>
			{#if onClear}
				<Button variant="outline" size="sm" class="mt-2" onclick={onClear}>
					<X class="mr-2 h-4 w-4" />
					{$t("list.clearFilters")}
				</Button>
			{/if}
		</div>
	{:else if total === 0}
		<div class="flex flex-col items-center gap-1 p-10 text-center">
			<p class="text-sm font-medium">{emptyTitle}</p>
			<p class="text-sm text-muted-foreground">{emptyText}</p>
		</div>
	{:else}
		{@render table()}
	{/if}
	{#if !loading && total > 0}
		<TablePagination bind:page bind:pageSize {total} />
	{/if}
</div>
