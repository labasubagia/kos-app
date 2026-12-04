// Unit coverage for the paged list query mapping: the params that end up on the
// PostgREST URL are what make server-side filtering, sorting and paging correct,
// and they can be checked against a fake builder with no database.
import { describe, expect, it } from "vitest";
import {
	applyFilters,
	applySorts,
	clampPage,
	likePattern,
	pageRange,
	pageSummary,
	searchFilter,
	totalPages,
	type ListBuilder,
} from "$lib/list-query";

type Call = [method: string, ...args: unknown[]];

/** Records the chain the list helpers build instead of hitting PostgREST. */
class FakeBuilder implements ListBuilder {
	calls: Call[] = [];
	eq(column: string, value: string) {
		this.calls.push(["eq", column, value]);
		return this;
	}
	gte(column: string, value: string) {
		this.calls.push(["gte", column, value]);
		return this;
	}
	lt(column: string, value: string) {
		this.calls.push(["lt", column, value]);
		return this;
	}
	lte(column: string, value: string) {
		this.calls.push(["lte", column, value]);
		return this;
	}
	ilike(column: string, pattern: string) {
		this.calls.push(["ilike", column, pattern]);
		return this;
	}
	or(expression: string) {
		this.calls.push(["or", expression]);
		return this;
	}
	order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }) {
		this.calls.push(["order", column, options]);
		return this;
	}
}

describe("likePattern", () => {
	it("wraps a plain value in wildcards", () => {
		expect(likePattern("budi")).toBe("%budi%");
	});

	it("escapes LIKE wildcards so they stay literal", () => {
		expect(likePattern("50%_a\\b")).toBe("%50\\%\\_a\\\\b%");
	});

	it("quotes values PostgREST would split on", () => {
		expect(likePattern("a,b")).toBe('"%a,b%"');
		expect(likePattern("(b)")).toBe('"%(b)%"');
	});
});

describe("applyFilters", () => {
	it("skips empty values so an 'All ...' choice adds no predicate", () => {
		const builder = applyFilters(new FakeBuilder(), [
			{ column: "location_name", op: "eq", value: "" },
			{ column: "name", op: "ilike", value: "A-1" },
		]);
		expect(builder.calls).toEqual([["ilike", "name", "%A-1%"]]);
	});

	it("applies equality and date range predicates in order", () => {
		const builder = applyFilters(new FakeBuilder(), [
			{ column: "period", op: "eq", value: "2026-02" },
			{ column: "date", op: "gte", value: "2026-02-01" },
			{ column: "date", op: "lt", value: "2026-03-01" },
		]);
		expect(builder.calls).toEqual([
			["eq", "period", "2026-02"],
			["gte", "date", "2026-02-01"],
			["lt", "date", "2026-03-01"],
		]);
	});

	it("passes an or-expression through untouched", () => {
		const builder = applyFilters(new FakeBuilder(), [
			{ column: "end_date", op: "or", value: "end_date.gte.2026-01-01,end_date.is.null" },
		]);
		expect(builder.calls).toEqual([["or", "end_date.gte.2026-01-01,end_date.is.null"]]);
	});
});

describe("searchFilter", () => {
	it("adds no predicate for an empty search", () => {
		expect(searchFilter(["name", "notes"], "")).toEqual([]);
		expect(searchFilter(["name", "notes"], null)).toEqual([]);
	});

	it("ORs every text column and escapes the value", () => {
		expect(searchFilter(["renter_name", "notes"], "a,b")).toEqual([
			{ column: "renter_name", op: "or", value: 'renter_name.ilike."%a,b%",notes.ilike."%a,b%"' },
		]);
	});

	it("adds no predicate when there is no column to search", () => {
		expect(searchFilter([], "budi")).toEqual([]);
	});
});

describe("applySorts", () => {
	const columns = {
		name: { column: "name" },
		paid: { column: "paid" },
		end: { column: "end_date", nullsFirst: true },
	};

	it("keeps the user's priority order and asc/desc", () => {
		const builder = applySorts(
			new FakeBuilder(),
			[
				{ key: "name", dir: "desc" },
				{ key: "paid", dir: "asc" },
			],
			columns,
		);
		expect(builder.calls).toEqual([
			["order", "name", { ascending: false, nullsFirst: false }],
			["order", "paid", { ascending: true, nullsFirst: false }],
			["order", "id", { ascending: true }],
		]);
	});

	it("falls back to the default ordering when no sort is chosen", () => {
		const builder = applySorts(new FakeBuilder(), [], columns, [
			{ key: "paid", dir: "desc" },
			{ key: "name", dir: "asc" },
		]);
		expect(builder.calls).toEqual([
			["order", "paid", { ascending: false, nullsFirst: false }],
			["order", "name", { ascending: true, nullsFirst: false }],
			["order", "id", { ascending: true }],
		]);
	});

	it("keeps NULLs first where the column asks for it", () => {
		const builder = applySorts(new FakeBuilder(), [{ key: "end", dir: "asc" }], columns);
		expect(builder.calls[0]).toEqual(["order", "end_date", { ascending: true, nullsFirst: true }]);
	});

	it("skips a sort key without a column mapping", () => {
		const builder = applySorts(new FakeBuilder(), [{ key: "unknown", dir: "asc" }], columns, [
			{ key: "name", dir: "asc" },
		]);
		expect(builder.calls[0]).toEqual(["order", "name", { ascending: true, nullsFirst: false }]);
	});

	it("does not append id twice when a sort already orders by it", () => {
		const builder = applySorts(new FakeBuilder(), [{ key: "id", dir: "desc" }], { id: { column: "id" } });
		expect(builder.calls).toEqual([["order", "id", { ascending: false, nullsFirst: false }]]);
	});
});

describe("paging helpers", () => {
	it("maps a 1-based page to an inclusive range", () => {
		expect(pageRange(1, 25)).toEqual({ from: 0, to: 24 });
		expect(pageRange(3, 50)).toEqual({ from: 100, to: 149 });
	});

	it("guards against a zero or negative page", () => {
		expect(pageRange(0, 25)).toEqual({ from: 0, to: 24 });
		expect(pageRange(-4, 25)).toEqual({ from: 0, to: 24 });
	});

	it("counts pages, with at least one page for an empty table", () => {
		expect(totalPages(0, 25)).toBe(1);
		expect(totalPages(25, 25)).toBe(1);
		expect(totalPages(26, 25)).toBe(2);
	});

	it("clamps the page when a filter shrinks the total", () => {
		expect(clampPage(5, 30, 25)).toBe(2);
		expect(clampPage(0, 30, 25)).toBe(1);
	});

	it("summarises the visible rows", () => {
		expect(pageSummary(1, 25, 134)).toBe("1–25 of 134");
		expect(pageSummary(6, 25, 134)).toBe("126–134 of 134");
		expect(pageSummary(1, 25, 0)).toBe("No rows");
	});
});
