export type SortDir = "asc" | "desc";

export interface SortState<T extends string> {
	key: T;
	dir: SortDir;
}

export function moveSort<T extends string>(sorts: SortState<T>[], index: number, delta: number): SortState<T>[] {
	const newIndex = index + delta;
	if (newIndex < 0 || newIndex >= sorts.length) return sorts;
	const next = [...sorts];
	[next[index], next[newIndex]] = [next[newIndex], next[index]];
	return next;
}

/**
 * Append a sort. `dir` is the direction the column is most useful in on its
 * first click: a plain name reads A→Z, an amount reads largest→smallest first.
 */
export function addSort<T extends string>(sorts: SortState<T>[], key: T, dir: SortDir = "asc"): SortState<T>[] {
	if (!sorts.some((s) => s.key === key)) {
		return [...sorts, { key, dir }];
	}
	return sorts;
}

export function removeSort<T extends string>(sorts: SortState<T>[], key: T): SortState<T>[] {
	return sorts.filter((s) => s.key !== key);
}

export function toggleSortDir<T extends string>(sorts: SortState<T>[], key: T): SortState<T>[] {
	return sorts.map((s) => (s.key === key ? { ...s, dir: s.dir === "asc" ? "desc" : "asc" } : s));
}

export function clearSorts<T extends string>(): SortState<T>[] {
	return [];
}

export function getSortDir<T extends string>(sorts: SortState<T>[], key: T): SortDir | null {
	return sorts.find((s) => s.key === key)?.dir ?? null;
}

export function makeComparator<T extends string, TItem>(
	sorts: SortState<T>[],
	valueFn: (item: TItem, key: T) => string | number,
): (a: TItem, b: TItem) => number {
	return (a, b) => {
		for (const s of sorts) {
			const av = valueFn(a, s.key);
			const bv = valueFn(b, s.key);
			if (av !== bv) {
				const cmp = av > bv ? 1 : -1;
				return s.dir === "asc" ? cmp : -cmp;
			}
		}
		return 0;
	};
}
