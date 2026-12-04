// Unit coverage for the paged-list state machine (issues #194/#211).
//
// Every list page used to copy the same three rules: fetch one page, ignore a
// response a newer request has superseded, and step back a page when the last
// row of the last page is deleted. `ListPage` now owns them, so they are pinned
// here with deferred promises instead of a browser and a held HTTP response.
// `e2e/stale-response.spec.ts` keeps only the wiring: the pages really do call
// `load()` per fetch and hand it the newest response.
import { describe, expect, it } from "vitest";
import { DEFAULT_PAGE_SIZE } from "$lib/list-query";
import { createListPage, type ListResponse } from "$lib/list-page.svelte";

interface Row {
	id: string;
}

/** A response the test resolves by hand, so the order stays under control. */
function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((r) => (resolve = r));
	return { promise, resolve };
}

const rows = (ids: string[]): ListResponse<Row> => ({
	data: ids.map((id) => ({ id })),
	count: ids.length,
	error: null,
});

describe("ListPage", () => {
	it("applies the newest response and ignores a superseded one", async () => {
		const list = createListPage<Row>({ onError: () => {} });
		const slow = deferred<ListResponse<Row>>();
		const fast = deferred<ListResponse<Row>>();

		// The first request is issued first and answered last: the create-then-refetch
		// race in the browser, minus the network.
		const first = list.load(() => slow.promise);
		const second = list.load(() => fast.promise);

		fast.resolve(rows(["new"]));
		await second;
		expect(list.rows.map((r) => r.id)).toEqual(["new"]);
		expect(list.total).toBe(1);
		expect(list.loading).toBe(false);

		slow.resolve(rows(["stale"]));
		await first;
		expect(list.rows.map((r) => r.id)).toEqual(["new"]);
		expect(list.total).toBe(1);
		// The superseded response must not flip the flag for the newer one.
		expect(list.loading).toBe(false);
	});

	it("reports a failed fetch through onError and keeps the rows on screen", async () => {
		const errors: string[] = [];
		const list = createListPage<Row>({ onError: (message) => errors.push(message) });

		await list.load(async () => rows(["kept"]));
		await list.load(async () => ({ data: null, count: null, error: { message: "network down" } }));

		expect(errors).toEqual(["network down"]);
		expect(list.rows.map((r) => r.id)).toEqual(["kept"]);
		expect(list.loading).toBe(false);
	});

	it("clears loading even when the fetch throws", async () => {
		const list = createListPage<Row>({ onError: () => {} });
		await expect(
			list.load(async () => {
				throw new Error("boom");
			}),
		).rejects.toThrow("boom");
		expect(list.loading).toBe(false);
	});

	it("steps back to the last page that still has rows", async () => {
		const list = createListPage<Row>({ onError: () => {} });
		list.pageSize = 10;
		list.page = 3;
		// 20 rows means two pages: the third page is now empty after a delete.
		await list.load(async () => ({ data: [], count: 20, error: null }));

		expect(list.page).toBe(2);
		expect(list.total).toBe(20);
		expect(list.loading).toBe(false);
	});

	it("keeps the page when the emptied list is the only page", async () => {
		const list = createListPage<Row>({ onError: () => {} });
		list.page = 1;
		await list.load(async () => ({ data: [], count: 0, error: null }));

		expect(list.page).toBe(1);
		expect(list.total).toBe(0);
	});

	it("reads the page and page size from the instance for each fetch", async () => {
		const requests: { page: number; pageSize: number }[] = [];
		const list = createListPage<Row>({ onError: () => {} });
		list.page = 2;
		list.pageSize = 50;

		await list.load(async (request) => {
			requests.push(request);
			return rows(["a"]);
		});

		expect(requests).toEqual([{ page: 2, pageSize: 50 }]);
	});

	it("resetPage starts a filter or sort change from the first page", () => {
		const list = createListPage<Row>({ onError: () => {} });
		list.page = 4;
		list.resetPage();
		expect(list.page).toBe(1);
	});

	it("defaults to the shared page size", () => {
		const list = createListPage<Row>({ onError: () => {} });
		expect(list.pageSize).toBe(DEFAULT_PAGE_SIZE);
		expect(list.page).toBe(1);
		expect(list.loading).toBe(true);
	});
});
