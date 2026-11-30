<script lang="ts">
	import { ChevronLeft, ChevronRight } from "@lucide/svelte";
	import { Button } from "$lib/components/ui/button/index.js";
	import {
		Select,
		SelectContent,
		SelectItem,
		SelectTrigger,
		SelectValue,
	} from "$lib/components/ui/select/index.js";
	import { DEFAULT_PAGE_SIZE, PAGE_SIZES, pageSummary, totalPages } from "$lib/list-query";

	/**
	 * Footer for a paged list: a row count, the page size, and prev/next.
	 * `page` and `pageSize` are bindable so a page can reset to 1 when a filter
	 * changes by assigning to `page`.
	 */
	let {
		page = $bindable(1),
		pageSize = $bindable(DEFAULT_PAGE_SIZE),
		total = 0,
		disabled = false,
	}: {
		page?: number;
		pageSize?: number;
		total?: number;
		disabled?: boolean;
	} = $props();

	const pages = $derived(totalPages(total, pageSize));
	const summary = $derived(pageSummary(page, pageSize, total));
	const sizeItems = $derived(PAGE_SIZES.map((size) => ({ value: String(size), label: `${size} per page` })));

	function go(next: number) {
		page = Math.min(Math.max(1, next), pages);
	}
</script>

<div class="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2">
	<p class="text-sm text-muted-foreground" data-testid="pagination-summary">{summary}</p>
	<div class="flex items-center gap-2">
		<Select
			type="single"
			value={String(pageSize)}
			onValueChange={(next) => {
				pageSize = Number(next);
				page = 1;
			}}
			items={sizeItems}
		>
			<SelectTrigger class="h-8 w-[8.5rem]" aria-label="Rows per page">
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{#each PAGE_SIZES as size (size)}
					<SelectItem value={String(size)} label={`${size} per page`}>{size} per page</SelectItem>
				{/each}
			</SelectContent>
		</Select>
		<span class="text-sm whitespace-nowrap text-muted-foreground" data-testid="pagination-page">
			Page {page} of {pages}
		</span>
		<Button
			variant="outline"
			size="sm"
			class="gap-1"
			onclick={() => go(page - 1)}
			disabled={disabled || page <= 1}
			aria-label="Previous page"
		>
			<ChevronLeft class="h-4 w-4" />
			Previous
		</Button>
		<Button
			variant="outline"
			size="sm"
			class="gap-1"
			onclick={() => go(page + 1)}
			disabled={disabled || page >= pages}
			aria-label="Next page"
		>
			Next
			<ChevronRight class="h-4 w-4" />
		</Button>
	</div>
</div>
