// Shared state for the paged list pages.
//
// Every list page does the same three things: fetch one page for the current
// filter/sort/page, ignore a response that a newer request has superseded, and
// step back a page when the last row of the last page is deleted. Those rules
// used to be copied into eight pages as a `listSeq` counter plus a clamp block,
// which meant eight places to get the race guard wrong.
//
// This module owns them. Pages keep only their domain state (columns, filters,
// dialog) and the query they build:
//
//   const list = createListPage<Location>({
//     onError: (message) => toast.error("Failed to load locations", { description: message }),
//   });
//
//   $effect(() => {
//     void list.load(({ page, pageSize }) => listLocationsPage({ page, pageSize, name: search() }));
//   });
//
// `rows`, `total`, `page`, `pageSize` and `loading` are `$state` fields, so the
// template reads `list.rows` and `TablePagination` binds `bind:page={list.page}`.
import { clampPage, DEFAULT_PAGE_SIZE } from "$lib/list-query";

/** What a list fetch resolves to: one page, the exact total, and maybe an error. */
export interface ListResponse<T> {
	data: T[] | null;
	count: number | null;
	error: { message: string } | null;
}

export interface ListPageOptions {
	/** Shown through the page's own toast; the helper never decides how to report. */
	onError: (message: string) => void;
	pageSize?: number;
}

export interface PageRequest {
	page: number;
	pageSize: number;
}

export class ListPage<T> {
	rows = $state<T[]>([]);
	total = $state(0);
	page = $state(1);
	pageSize = $state(DEFAULT_PAGE_SIZE);
	/** True until the first response (or a superseded one) has settled. */
	loading = $state(true);

	/** Bumped per request: only the newest response may touch `rows`/`total`. */
	#seq = 0;

	constructor(private readonly options: ListPageOptions) {
		this.pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
	}

	/**
	 * Fetch one page and apply it when it is still the newest request.
	 *
	 * The page index is read from this instance, so a page clamped here is
	 * reflected in the query and the pagination footer at once.
	 */
	async load(fetchPage: (request: PageRequest) => PromiseLike<ListResponse<T>>): Promise<void> {
		const seq = ++this.#seq;
		try {
			const { data, count, error } = await fetchPage({ page: this.page, pageSize: this.pageSize });
			if (seq !== this.#seq) return;
			if (error) {
				this.options.onError(error.message);
				return;
			}
			this.rows = (data ?? []) as T[];
			this.total = count ?? 0;
			// Deleting the last row of the last page leaves that page empty; move to
			// the last page that still has rows instead of showing nothing.
			if (this.rows.length === 0 && this.total > 0 && this.page > 1) {
				this.page = clampPage(this.page, this.total, this.pageSize);
			}
		} finally {
			// A superseded request must not clear the flag for the newer one.
			if (seq === this.#seq) this.loading = false;
		}
	}

	/** A filter or sort change starts again from the first page. */
	resetPage(): void {
		this.page = 1;
	}
}

export function createListPage<T>(options: ListPageOptions): ListPage<T> {
	return new ListPage<T>(options);
}
