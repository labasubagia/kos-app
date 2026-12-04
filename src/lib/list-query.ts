// Helpers for the paged list queries. Every list page builds one PostgREST
// query per view: filters and sorts are applied here so the response holds only
// the current page, and `count: "exact"` tells the page how many rows exist in
// total. Keeping this out of the pages means the query params are testable
// without a database (see tests/unit/list-query.test.ts).
import type { SortState } from "$lib/sorting";

/**
 * A single filter on a flat list view column. `or` passes a raw PostgREST
 * or-expression (used for the contract date-range overlap) and ignores `column`.
 */
export interface ListFilter {
	column: string;
	op: "eq" | "gte" | "lt" | "lte" | "ilike" | "or";
	value: string;
}

/** Maps a sort-menu key to a view column. */
export interface ListSortColumn {
	column: string;
	/**
	 * Keep NULLs first, which is where the old browser comparator put them
	 * (it coalesced null to ""). Postgres defaults to NULLS LAST for ascending.
	 */
	nullsFirst?: boolean;
}

/** The subset of the PostgREST builder the list queries use. */
export interface ListBuilder {
	eq(column: string, value: string): ListBuilder;
	gte(column: string, value: string): ListBuilder;
	lt(column: string, value: string): ListBuilder;
	lte(column: string, value: string): ListBuilder;
	ilike(column: string, pattern: string): ListBuilder;
	or(expression: string): ListBuilder;
	order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }): ListBuilder;
}

/** A filter list entry for an optional value: empty means "no predicate". */
export function optionalFilter(column: string, op: ListFilter["op"], value: string | null | undefined): ListFilter[] {
	return value ? [{ column, op, value }] : [];
}

export const PAGE_SIZES = [5, 10, 20, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 10;

/**
 * Turn a substring filter value into a LIKE pattern. `%` and `_` are escaped so
 * a user typing them does not widen the search, and values containing a comma,
 * quote or parens are quoted because PostgREST splits unquoted filter values.
 */
export function likePattern(value: string): string {
	const escaped = value.replace(/([\\%_])/g, "\\$1");
	const pattern = `%${escaped}%`;
	if (!/[,"()]/.test(value)) return pattern;
	return `"${pattern.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * One OR predicate over the text columns of a list view.
 *
 * PostgREST reads the OR expression as `or=(col.ilike."%x%",...)`, and
 * `likePattern()` escapes the value so a typed comma, quote or `%` cannot
 * change the expression. Empty means "no predicate", like the dropdowns.
 */
export function searchFilter(columns: string[], value: string | null | undefined): ListFilter[] {
	if (!value || columns.length === 0) return [];
	return [
		{
			column: columns[0],
			op: "or",
			value: columns.map((column) => `${column}.ilike.${likePattern(value)}`).join(","),
		},
	];
}

/** Skip empty filter values so "all ..." selections add no predicate. */
export function applyFilters<B extends ListBuilder>(query: B, filters: ListFilter[]): B {
	let out = query;
	for (const filter of filters) {
		if (filter.value === "") continue;
		if (filter.op === "or") {
			out = (out as unknown as { or(expression: string): B }).or(filter.value);
			continue;
		}
		const builder = out as unknown as Record<string, (column: string, value: string) => B>;
		out =
			filter.op === "ilike"
				? builder.ilike(filter.column, likePattern(filter.value))
				: builder[filter.op](filter.column, filter.value);
	}
	return out;
}

/**
 * Apply the chosen sorts in priority order, falling back to `defaults` when the
 * user has not picked one, and always ending on `id` so that two rows with the
 * same sort value cannot make a page boundary repeat or drop a row.
 * Sort keys without a column mapping (e.g. an option removed from a page) are
 * skipped instead of failing the query.
 */
export function applySorts<B extends ListBuilder>(
	query: B,
	sorts: SortState<string>[],
	columns: Record<string, ListSortColumn>,
	defaults: SortState<string>[] = [],
): B {
	let out = query as unknown as ListBuilder;
	const chosen = (sorts.length > 0 ? sorts : defaults).filter((sort) => columns[sort.key]);
	// A stale key (an option no longer offered) must not leave the page unordered.
	const applied = chosen.length > 0 ? chosen : defaults.filter((sort) => columns[sort.key]);
	for (const sort of applied) {
		const column = columns[sort.key];
		if (!column) continue;
		out = out.order(column.column, { ascending: sort.dir === "asc", nullsFirst: column.nullsFirst ?? false });
	}
	const orderedById = applied.some((sort) => columns[sort.key]?.column === "id");
	return (orderedById ? out : out.order("id", { ascending: true })) as B;
}

/** Inclusive `range(from, to)` for a 1-based page number. */
export function pageRange(page = 1, pageSize = DEFAULT_PAGE_SIZE): { from: number; to: number } {
	const safePage = Number.isFinite(page) && page >= 1 ? Math.trunc(page) : 1;
	const safeSize = pageSize >= 1 ? Math.trunc(pageSize) : DEFAULT_PAGE_SIZE;
	const from = (safePage - 1) * safeSize;
	return { from, to: from + safeSize - 1 };
}

export function totalPages(total: number, pageSize: number): number {
	return Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
}

/** Keep the page inside the result set after a filter shrinks the total. */
export function clampPage(page: number, total: number, pageSize: number): number {
	return Math.min(Math.max(1, page), totalPages(total, pageSize));
}

/** "1–25 of 134" for the pagination control. */
export function pageSummary(page: number, pageSize: number, total: number): string {
	if (total === 0) return "No rows";
	const { from } = pageRange(page, pageSize);
	const first = from + 1;
	const last = Math.min(from + pageSize, total);
	return `${first}–${last} of ${total}`;
}
