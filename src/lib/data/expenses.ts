// Expenses.
import { supabase } from "$lib/supabase";
import { optionalFilter, paged, type ListSortColumn, type PageArgs } from "$lib/data/list";
import { searchFilter } from "$lib/list-query";
import { periodRange } from "$lib/logic/bills";
import type { ExpenseInsert, ExpenseUpdate } from "$lib/data/schema";

const EXPENSE_SORTS: Record<string, ListSortColumn> = {
	date: { column: "date" },
	category: { column: "category", nullsFirst: true },
	location: { column: "location_name", nullsFirst: true },
	building: { column: "building_name", nullsFirst: true },
	amount: { column: "amount" },
};

// `month` (YYYY-MM) limits rows to that month; omit it for all expenses.
export const listExpensesPage = (
	args: PageArgs & { month?: string; category?: string; location?: string; buildingId?: string; search?: string } = {},
) => {
	const monthRange = args.month ? periodRange(args.month) : null;
	return paged(
		"v_expenses_list",
		{
			...args,
			filters: [
				...searchFilter(["notes", "category", "location_name", "building_name"], args.search),
				...optionalFilter("category", "eq", args.category),
				...optionalFilter("location_name", "eq", args.location),
				...optionalFilter("building_id", "eq", args.buildingId),
				...optionalFilter("date", "gte", monthRange?.start),
				...optionalFilter("date", "lt", monthRange?.endExclusive),
			],
		},
		EXPENSE_SORTS,
		[
			{ key: "date", dir: "desc" },
			{ key: "location", dir: "asc" },
			{ key: "building", dir: "asc" },
		],
	);
};

export const createExpense = (payload: ExpenseInsert) => supabase.from("expenses").insert(payload);
export const updateExpense = (id: string, payload: ExpenseUpdate) =>
	supabase.from("expenses").update(payload).eq("id", id);
// One line in the money log per delete, so the spending on the Finance page never
// drops without a reason (#393).
export const removeExpense = (id: string) => supabase.rpc("delete_expense", { p_expense_id: id });
