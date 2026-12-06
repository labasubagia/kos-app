// Shared plumbing for the paged list pages.
//
// List pages read a flat `v_*_list` view so filtering, sorting and paging all
// happen in Postgres. A response carries one page of rows plus the exact total
// for the pagination footer, which also means nothing is truncated at the
// 1000-row response cap any more (see `docs/04-tech-stack.md`, "List pages stay
// client-side").
import { supabase } from "$lib/supabase";
import {
	applyFilters,
	applySorts,
	optionalFilter,
	pageRange,
	DEFAULT_PAGE_SIZE,
	type ListBuilder,
	type ListFilter,
	type ListSortColumn,
} from "$lib/list-query";
import type { SortState } from "$lib/sorting";

export { optionalFilter, DEFAULT_PAGE_SIZE };
export type { ListFilter, ListSortColumn };

export interface PageArgs {
	filters?: ListFilter[];
	sorts?: SortState<string>[];
	page?: number;
	pageSize?: number;
}

/** One page of a list view, filtered/sorted in PostgREST with an exact count. */
export function paged(
	view: string,
	args: PageArgs,
	columns: Record<string, ListSortColumn>,
	defaults: SortState<string>[],
) {
	const base = supabase.from(view).select("*", { count: "exact" });
	const filtered = applyFilters(base as unknown as ListBuilder, args.filters ?? []);
	const ordered = applySorts(filtered, args.sorts ?? [], columns, defaults) as unknown as typeof base;
	const { from, to } = pageRange(args.page, args.pageSize ?? DEFAULT_PAGE_SIZE);
	return ordered.range(from, to);
}

/**
 * A filter value that is set but empty means "all", which PostgREST must not
 * receive as an equal-to-empty predicate.
 */
export const blankToNull = (value: string | null | undefined): string | null => (value ? value : null);
