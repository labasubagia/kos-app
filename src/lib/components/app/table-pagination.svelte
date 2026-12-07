<script lang="ts">
	import { ChevronLeft, ChevronRight } from "@lucide/svelte";
	import { t } from "svelte-i18n";
	import { Button } from "$lib/components/ui/button/index.js";
	import * as Tooltip from "$lib/components/ui/tooltip/index.js";
	import { Select, SelectContent, SelectItem, SelectTrigger } from "$lib/components/ui/select/index.js";
	import { DEFAULT_PAGE_SIZE, PAGE_SIZES, pageRange, totalPages } from "$lib/list-query";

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
	// The range itself is numerals only; the words around it come from the catalog.
	const range = $derived(pageRange(page, pageSize));
	const summary = $derived(
		total === 0
			? $t("list.pagination.noRows")
			: $t("list.pagination.summary", {
					values: { from: range.from + 1, to: Math.min(range.from + pageSize, total), total },
				}),
	);
	const sizeItems = $derived(PAGE_SIZES.map((size) => ({ value: String(size), label: perPage(size) })));

	function perPage(size: number) {
		return $t("list.pagination.perPage", { values: { size } });
	}

	function go(next: number) {
		page = Math.min(Math.max(1, next), pages);
	}
</script>

<!-- `py-1` keeps the footer at the table's 40px rhythm (32px controls + 8px),
     so the footer, header and rows all measure the same height. -->
<div class="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-1">
	<p class="text-sm text-muted-foreground" data-testid="pagination-summary">{summary}</p>
	<div class="flex items-center gap-2">
		<!-- The trigger shows the bare number; the "N per page" wording lives in the
		     options, where it explains what the number means. -->
		<Select
			type="single"
			value={String(pageSize)}
			onValueChange={(next) => {
				pageSize = Number(next);
				page = 1;
			}}
			items={sizeItems}
		>
			<!-- `size="sm"`: the default trigger is 40px tall (`data-[size=default]:h-10`),
			     which would make the footer taller than the 40px table rows it follows. -->
			<SelectTrigger size="sm" class="w-14 px-2" aria-label={$t("list.pagination.rowsPerPage")}>
				<span class="text-sm tabular-nums">{pageSize}</span>
			</SelectTrigger>
			<SelectContent>
				{#each PAGE_SIZES as size (size)}
					<SelectItem value={String(size)} label={perPage(size)}>{perPage(size)}</SelectItem>
				{/each}
			</SelectContent>
		</Select>
		<span class="text-sm whitespace-nowrap text-muted-foreground tabular-nums" data-testid="pagination-page">
			{$t("list.pagination.pageOf", { values: { page, pages } })}
		</span>
		<!-- Prev/next are icon-only with the app tooltip; a disabled control
		     fires no pointer events, so the native `title` covers that case and
		     is dropped everywhere else to avoid two hints at once. -->
		<Tooltip.Root>
			<Tooltip.Trigger>
				{#snippet child({ props })}
					<Button
						{...props}
						variant="outline"
						size="icon-sm"
						onclick={() => go(page - 1)}
						disabled={disabled || page <= 1}
						aria-label={$t("list.pagination.previousPage")}
						title={disabled || page <= 1 ? $t("list.pagination.previousPage") : undefined}
					>
						<ChevronLeft class="h-4 w-4" />
					</Button>
				{/snippet}
			</Tooltip.Trigger>
			<Tooltip.Content>{$t("list.pagination.previousPage")}</Tooltip.Content>
		</Tooltip.Root>
		<Tooltip.Root>
			<Tooltip.Trigger>
				{#snippet child({ props })}
					<Button
						{...props}
						variant="outline"
						size="icon-sm"
						onclick={() => go(page + 1)}
						disabled={disabled || page >= pages}
						aria-label={$t("list.pagination.nextPage")}
						title={disabled || page >= pages ? $t("list.pagination.nextPage") : undefined}
					>
						<ChevronRight class="h-4 w-4" />
					</Button>
				{/snippet}
			</Tooltip.Trigger>
			<Tooltip.Content>{$t("list.pagination.nextPage")}</Tooltip.Content>
		</Tooltip.Root>
	</div>
</div>
