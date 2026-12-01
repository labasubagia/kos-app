// Central data-access layer. All Supabase I/O lives here; pages import from
// `$lib/db` instead of the client directly. Keeps join shapes single-source
// and makes data access swappable/testable in isolation.
import { supabase } from "$lib/supabase";
import { periodRange } from "$lib/logic/bills";
import type { ContractBill } from "$lib/logic/payments";
import type { RenterBill } from "$lib/logic/renters";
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

// ---- paged lists ----
// List pages read a flat `v_*_list` view, so filtering, sorting and paging all
// happen in Postgres. A response carries one page of rows plus the exact total
// for the pagination footer, which also means nothing is truncated at the
// 1000-row response cap any more (see docs/07-list-filter-sort-server-side.md).

export interface PageArgs {
	filters?: ListFilter[];
	sorts?: SortState<string>[];
	page?: number;
	pageSize?: number;
}

function paged(view: string, args: PageArgs, columns: Record<string, ListSortColumn>, defaults: SortState<string>[]) {
	const base = supabase.from(view).select("*", { count: "exact" });
	const filtered = applyFilters(base as unknown as ListBuilder, args.filters ?? []);
	const ordered = applySorts(filtered, args.sorts ?? [], columns, defaults) as unknown as typeof base;
	const { from, to } = pageRange(args.page, args.pageSize ?? DEFAULT_PAGE_SIZE);
	return ordered.range(from, to);
}

const LOCATION_SORTS: Record<string, ListSortColumn> = { name: { column: "name" } };

const BUILDING_SORTS: Record<string, ListSortColumn> = {
	location: { column: "location_name" },
	name: { column: "name" },
};

const ROOM_SORTS: Record<string, ListSortColumn> = {
	location: { column: "location_name" },
	building: { column: "building_name" },
	name: { column: "name" },
	rent: { column: "monthly_rent" },
	status: { column: "status" },
	type: { column: "type" },
	capacity: { column: "capacity" },
};

const RENTER_SORTS: Record<string, ListSortColumn> = {
	name: { column: "name" },
	phone: { column: "phone" },
	email: { column: "email", nullsFirst: true },
	nik: { column: "nik", nullsFirst: true },
	// Past-due balance, aggregated in v_renters_list.
	arrears: { column: "arrears_total" },
};

const CONTRACT_SORTS: Record<string, ListSortColumn> = {
	renter: { column: "renter_name" },
	location: { column: "location_name" },
	building: { column: "building_name" },
	room: { column: "room_name" },
	start: { column: "start_date" },
	end: { column: "end_date", nullsFirst: true },
	rent: { column: "monthly_rent" },
};

const BILL_SORTS: Record<string, ListSortColumn> = {
	period: { column: "period" },
	renter: { column: "renter_name" },
	location: { column: "location_name" },
	building: { column: "building_name" },
	room: { column: "room_name" },
	amount: { column: "amount" },
	paid: { column: "paid" },
	balance: { column: "balance" },
	status: { column: "status" },
	// Not in the menu: the unpaid-first ordering bills fall back to.
	status_weight: { column: "status_weight" },
	due_date: { column: "due_date" },
	// Not in the menu: upcoming/incoming/arrears ordering.
	due_stage_weight: { column: "due_stage_weight" },
};

const PAYMENT_SORTS: Record<string, ListSortColumn> = {
	date: { column: "date" },
	renter: { column: "renter_name" },
	location: { column: "location_name" },
	building: { column: "building_name" },
	room: { column: "room_name" },
	period: { column: "bill_period" },
	method: { column: "method" },
	amount: { column: "amount" },
};

const EXPENSE_SORTS: Record<string, ListSortColumn> = {
	date: { column: "date" },
	category: { column: "category", nullsFirst: true },
	location: { column: "location_name", nullsFirst: true },
	building: { column: "building_name", nullsFirst: true },
	amount: { column: "amount" },
};

// ---- bills ----
export const listBillsPage = (
	args: PageArgs & {
		period?: string;
		renter?: string;
		location?: string;
		building?: string;
		room?: string;
		status?: string;
	} = {},
) =>
	paged(
		"v_bills_list",
		{
			...args,
			filters: [
				...optionalFilter("period", "eq", args.period),
				...optionalFilter("renter_name", "eq", args.renter),
				...optionalFilter("location_name", "eq", args.location),
				...optionalFilter("building_name", "eq", args.building),
				...optionalFilter("room_name", "eq", args.room),
				...optionalFilter("status", "eq", args.status),
			],
		},
		BILL_SORTS,
		[
			{ key: "status_weight", dir: "asc" },
			{ key: "due_date", dir: "asc" },
		],
	);

// A capped arrears list for the bills page. Arrears span every period, so the
// month filter does not apply; the renter/location/building/room filters do. The
// cap keeps the month table reachable when a tenant is far behind.
export const ARREARS_LIMIT = 50;

export interface ArrearsArgs {
	renter?: string;
	location?: string;
	building?: string;
	room?: string;
}

// A filter value that is set but empty means "all", which PostgREST must not
// receive as an equal-to-empty predicate.
const blankToNull = (value: string | undefined) => (value ? value : null);

export const listArrears = (args: ArrearsArgs = {}) =>
	paged(
		"v_bills_list",
		{
			page: 1,
			pageSize: ARREARS_LIMIT,
			filters: [
				{ column: "due_stage", op: "eq", value: "arrears" },
				...optionalFilter("renter_name", "eq", args.renter),
				...optionalFilter("location_name", "eq", args.location),
				...optionalFilter("building_name", "eq", args.building),
				...optionalFilter("room_name", "eq", args.room),
			],
		},
		BILL_SORTS,
		[
			{ key: "due_date", dir: "asc" },
			{ key: "renter", dir: "asc" },
		],
	);

// Exact count and outstanding total behind the arrears table header, aggregated
// in Postgres so the cap above cannot shorten the figures.
export const getArrearsSummary = (args: ArrearsArgs = {}) =>
	supabase.rpc("arrears_summary", {
		p_renter: blankToNull(args.renter),
		p_location: blankToNull(args.location),
		p_building: blankToNull(args.building),
		p_room: blankToNull(args.room),
	});

// Every period that has bills, newest first, for the payments period filter.
export const listBillPeriodOptions = () =>
	supabase.from("bills").select("period").order("period", { ascending: false });

// The unscoped `generate_bills` RPC is cron/service-role only. UI calls go
// through the tenant-scoped entry points, which derive tenant_id in Postgres.
// p_tenant_id names the active workspace; the RPC still checks membership.
export const generateBills = (input?: { p_period?: string; p_contract_id?: string | null; p_tenant_id?: string }) => {
	const period = input?.p_period ? { p_period: input.p_period } : {};
	if (input?.p_contract_id) {
		return supabase.rpc("generate_bills_for_contract", { ...period, p_contract_id: input.p_contract_id });
	}
	const workspace = input?.p_tenant_id ? { p_tenant_id: input.p_tenant_id } : {};
	return supabase.rpc("generate_bills_for_tenant", { ...period, ...workspace });
};

// Active contracts with the flat names and rent the bill/payment dialogs show
// in their info card. Reads the list view so no nested embeds are needed.
export const listActiveContractDetails = () =>
	supabase
		.from("v_contracts_list")
		.select(
			"id, renter_name, room_name, building_name, location_name, monthly_rent, deposit, due_day, start_date, end_date",
		)
		.eq("active", true)
		.order("renter_name");

// Contract ids that already have a bill for the period, so the add-bill dialog
// can say so before the RPC silently does nothing.
export const listBilledContractIds = async (period: string) => {
	const { data, error } = await supabase.from("bills").select("contract_id").eq("period", period);
	if (error) return { data: null, error };
	return { data: (data ?? []).map((row) => row.contract_id as string), error: null };
};

export const deleteBill = (id: string) => supabase.from("bills").delete().eq("id", id);

// ---- payments ----
// `month` (YYYY-MM) limits rows to that month's payment dates; omit it for all.
export const listPaymentsPage = (
	args: PageArgs & {
		month?: string;
		renter?: string;
		location?: string;
		building?: string;
		room?: string;
		period?: string;
		method?: string;
	} = {},
) => {
	const monthRange = args.month ? periodRange(args.month) : null;
	return paged(
		"v_payments_list",
		{
			...args,
			filters: [
				...optionalFilter("renter_name", "eq", args.renter),
				...optionalFilter("location_name", "eq", args.location),
				...optionalFilter("building_name", "eq", args.building),
				...optionalFilter("room_name", "eq", args.room),
				...optionalFilter("bill_period", "eq", args.period),
				...optionalFilter("method", "eq", args.method),
				...optionalFilter("date", "gte", monthRange?.start),
				...optionalFilter("date", "lt", monthRange?.endExclusive),
			],
		},
		PAYMENT_SORTS,
		[{ key: "date", dir: "desc" }],
	);
};

// Open bill balances of every active contract, straight from the list view so
// the balance comes from Postgres (amount − payments) and never overstates a
// partially paid bill. No contract details are embedded, so nothing inflates.
// PostgREST caps one response at 1000 rows, so this pages through instead of
// letting a big tenant lose balances (and contracts) silently.
const OPEN_BILLS_PAGE = 1000;

/** An open bill row as the payment picker needs it: addressable and dated. */
export interface ContractBillRow extends ContractBill {
	id: string;
	due_date: string;
}

export async function listOpenBillBalances() {
	const rows: (ContractBillRow & { contract_id: string })[] = [];
	for (let from = 0; ; from += OPEN_BILLS_PAGE) {
		const { data, error } = await supabase
			.from("v_bills_list")
			.select("id, contract_id, period, due_date, balance, due_stage")
			.neq("status", "paid")
			.order("id")
			.range(from, from + OPEN_BILLS_PAGE - 1);
		if (error) return { data: null, error };
		rows.push(...((data ?? []) as unknown as (ContractBillRow & { contract_id: string })[]));
		if ((data ?? []).length < OPEN_BILLS_PAGE) return { data: rows, error: null };
	}
}

// Active contracts with their flat names, rent and open bills, for the bill and
// payment dialogs. The caller turns the bills into arrears/current with
// `contractOutstanding()`, so an amount is never read outside this shape.
export async function listContractsWithOpenBills() {
	const [contracts, bills] = await Promise.all([listActiveContractDetails(), listOpenBillBalances()]);
	const error = contracts.error ?? bills.error;
	if (error) return { data: null, error };

	const byContract = new Map<string, ContractBill[]>();
	for (const bill of bills.data ?? []) {
		const rows = byContract.get(bill.contract_id) ?? [];
		rows.push(bill);
		byContract.set(bill.contract_id, rows);
	}

	const data = (contracts.data ?? []).map((contract) => ({
		...contract,
		bills: byContract.get(contract.id) ?? [],
	}));
	return { data, error: null };
}

export const recordPayment = (input: {
	p_contract_id: string;
	p_amount: number;
	p_method: string;
	p_date?: string;
	p_notes?: string | null;
	/** Omit (or null) to apply FIFO; a bill id pays that period only. */
	p_bill_id?: string | null;
}) => supabase.rpc("record_payment", input);

// ---- dashboard ----
export const listRooms = () => supabase.from("rooms").select("id, name, status, buildings(name, locations(name))");

// Sum payments in a YYYY-MM period; omit the period for all time.
export const sumPaymentsForPeriod = (period?: string) => {
	const base = supabase.from("payments").select("amount");
	if (!period) return base;
	const { start, endExclusive } = periodRange(period);
	return base.gte("date", start).lt("date", endExclusive);
};

// Unpaid/partial bills up to `upToPeriod` (YYYY-MM) with the due stage computed
// in Postgres; omit the period for all of them.
export const listOpenBills = (upToPeriod?: string) => {
	const base = supabase
		.from("v_bills_list")
		.select(
			"id, contract_id, period, due_date, amount, paid, balance, status, due_stage, renter_name, room_name, building_name, location_name",
		)
		.neq("status", "paid");
	return upToPeriod ? base.lte("period", upToPeriod) : base;
};

// Every contract with its stay window, so occupancy/contracts can be evaluated
// for a past or future month instead of only the live state.
export const listContractsForOverview = () =>
	supabase.from("contracts").select("id, room_id, start_date, end_date, active, rooms(name), renters(name)");

// Sum expenses in a YYYY-MM period; omit the period for all time.
export const sumExpensesForPeriod = (period?: string) => {
	const base = supabase.from("expenses").select("amount");
	if (!period) return base;
	const { start, endExclusive } = periodRange(period);
	return base.gte("date", start).lt("date", endExclusive);
};

export interface CashflowBefore {
	income_before: number;
	expenses_before: number;
}

// Income and expenses booked before a YYYY-MM period, aggregated in Postgres:
// the dashboard shows the balance carried into the month, and loading every
// historical row to add it up is not an option.
export const getCashflowBefore = (period: string) =>
	supabase.rpc("cashflow_before", { p_period: period }).maybeSingle<CashflowBefore>();

export interface MonthlyCashflowRow {
	month: string;
	income: number;
	expenses: number;
}

// Income and expenses grouped by month over an inclusive month range, aggregated
// in Postgres for the Finance page. Months without activity are omitted; the
// page zero-fills them with `fillMonthlyGaps` from $lib/logic/finance.
export const getMonthlyCashflow = (from: string, to: string) =>
	supabase.rpc("monthly_cashflow", { p_from: from, p_to: to }).returns<MonthlyCashflowRow[]>();

// ---- rooms ----
export const listRoomsPage = (args: PageArgs & { name?: string; location?: string; buildingId?: string } = {}) =>
	paged(
		"v_rooms_list",
		{
			...args,
			filters: [
				...optionalFilter("name", "ilike", args.name),
				...optionalFilter("location_name", "eq", args.location),
				...optionalFilter("building_id", "eq", args.buildingId),
			],
		},
		ROOM_SORTS,
		[{ key: "name", dir: "asc" }],
	);

// Flat room/building/location options for the filter menus (bounded per tenant).
export const listPlacementOptions = () =>
	supabase.from("v_rooms_list").select("id, name, building_id, building_name, location_name").order("name");

export const listBuildingsWithLocations = () =>
	supabase.from("buildings").select("id, name, locations!inner(name)").order("name");

export const createRoom = (payload: Record<string, unknown>) => supabase.from("rooms").insert(payload);
export const updateRoom = (id: string, payload: Record<string, unknown>) =>
	supabase.from("rooms").update(payload).eq("id", id);
export const removeRoom = (id: string) => supabase.from("rooms").delete().eq("id", id);

// ---- contracts ----
export const listContractsPage = (
	args: PageArgs & {
		renter?: string;
		location?: string;
		building?: string;
		room?: string;
		/** Keep contracts whose stay window overlaps from..to (YYYY-MM-DD). */
		from?: string;
		to?: string;
	} = {},
) =>
	paged(
		"v_contracts_list",
		{
			...args,
			filters: [
				...optionalFilter("renter_name", "eq", args.renter),
				...optionalFilter("location_name", "eq", args.location),
				...optionalFilter("building_name", "eq", args.building),
				...optionalFilter("room_name", "eq", args.room),
				...(args.from
					? [{ column: "end_date", op: "or" as const, value: `end_date.gte.${args.from},end_date.is.null` }]
					: []),
				...optionalFilter("start_date", "lte", args.to),
			],
		},
		CONTRACT_SORTS,
		[{ key: "start", dir: "desc" }],
	);

export const listAvailableRooms = () =>
	supabase
		.from("rooms")
		.select("id, name, status, monthly_rent, building_id, buildings(locations(name), name)")
		.eq("status", "available")
		.order("name");

export const listRenters = () => supabase.from("renters").select("id, name").order("name");

// Renters who can be checked in: everyone without an active contract (a former
// renter whose contract was closed may move back in).
export const listRentersWithoutActiveContract = async () => {
	const [renters, active] = await Promise.all([
		supabase.from("renters").select("id, name").order("name"),
		supabase.from("contracts").select("renter_id").eq("active", true),
	]);
	if (renters.error) return { data: null, error: renters.error };
	if (active.error) return { data: null, error: active.error };
	const busy = new Set((active.data ?? []).map((row) => row.renter_id as string));
	return { data: (renters.data ?? []).filter((r) => !busy.has(r.id)), error: null };
};

export const checkInContract = (input: {
	p_renter_id: string;
	p_room_id: string;
	p_start_date: string;
	p_end_date?: string | null;
	p_monthly_rent: number;
	p_deposit: number;
	p_grace_days: number;
	p_late_fee_per_period: number;
}) => supabase.rpc("check_in_contract", input);

export const extendContract = (input: { p_contract_id: string; p_new_end_date: string }) =>
	supabase.rpc("extend_contract", input);

export const checkOutContract = (input: { p_contract_id: string; p_deductions: number }) =>
	supabase.rpc("check_out_contract", input);

// ---- members ----
export const listMembers = (tenantId: string) => supabase.rpc("tenant_members", { p_tenant: tenantId });
export const inviteMember = (email: string) => supabase.rpc("invite_member", { p_email: email });
export const removeMember = (userId: string, tenantId: string) =>
	supabase.from("memberships").delete().eq("user_id", userId).eq("tenant_id", tenantId);

// ---- locations ----
export const listLocationsPage = (args: PageArgs & { name?: string } = {}) =>
	paged("v_locations_list", { ...args, filters: [...optionalFilter("name", "ilike", args.name)] }, LOCATION_SORTS, [
		{ key: "name", dir: "asc" },
	]);

export const createLocation = (payload: Record<string, unknown>) => supabase.from("locations").insert(payload);
export const updateLocation = (id: string, payload: Record<string, unknown>) =>
	supabase.from("locations").update(payload).eq("id", id);
export const removeLocation = (id: string) => supabase.from("locations").delete().eq("id", id);

// ---- buildings ----
export const listBuildingsPage = (args: PageArgs & { name?: string; locationId?: string } = {}) =>
	paged(
		"v_buildings_list",
		{
			...args,
			filters: [...optionalFilter("name", "ilike", args.name), ...optionalFilter("location_id", "eq", args.locationId)],
		},
		BUILDING_SORTS,
		[{ key: "name", dir: "asc" }],
	);

export const listLocationOptions = () => supabase.from("locations").select("id, name").order("name");

export const createBuilding = (payload: Record<string, unknown>) => supabase.from("buildings").insert(payload);
export const updateBuilding = (id: string, payload: Record<string, unknown>) =>
	supabase.from("buildings").update(payload).eq("id", id);
export const removeBuilding = (id: string) => supabase.from("buildings").delete().eq("id", id);

// ---- expenses ----
// `month` (YYYY-MM) limits rows to that month; omit it for all expenses.
export const listExpensesPage = (
	args: PageArgs & { month?: string; category?: string; location?: string; buildingId?: string } = {},
) => {
	const monthRange = args.month ? periodRange(args.month) : null;
	return paged(
		"v_expenses_list",
		{
			...args,
			filters: [
				...optionalFilter("category", "eq", args.category),
				...optionalFilter("location_name", "eq", args.location),
				...optionalFilter("building_id", "eq", args.buildingId),
				...optionalFilter("date", "gte", monthRange?.start),
				...optionalFilter("date", "lt", monthRange?.endExclusive),
			],
		},
		EXPENSE_SORTS,
		[{ key: "date", dir: "desc" }],
	);
};

export const listBuildingOptions = () =>
	supabase.from("buildings").select("id, name, locations!inner(name)").order("name");

export const createExpense = (payload: Record<string, unknown>) => supabase.from("expenses").insert(payload);
export const updateExpense = (id: string, payload: Record<string, unknown>) =>
	supabase.from("expenses").update(payload).eq("id", id);
export const removeExpense = (id: string) => supabase.from("expenses").delete().eq("id", id);

// ---- renters ----
// Reads the flat view so the arrears balance, sort and filter are Postgres's
// (docs/03-data-model.md → v_renters_list). `arrears` filters on "arrears" or
// "clear"; an empty value means every renter.
export const listRentersPage = (
	args: PageArgs & { name?: string; email?: string; nik?: string; notes?: string; arrears?: string } = {},
) =>
	paged(
		"v_renters_list",
		{
			...args,
			filters: [
				...optionalFilter("name", "ilike", args.name),
				...optionalFilter("email", "eq", args.email),
				...optionalFilter("nik", "eq", args.nik),
				...optionalFilter("notes", "ilike", args.notes),
				...optionalFilter("arrears_status", "eq", args.arrears),
			],
		},
		RENTER_SORTS,
		[{ key: "name", dir: "asc" }],
	);

/** One bill of a renter, as the detail dialog lists it. */
export type { RenterBill } from "$lib/logic/renters";

/** `renter_detail(p_renter_id)` — one renter, its contract summary and all bills. */
export interface RenterDetail {
	id: string;
	name: string;
	phone: string;
	email: string | null;
	nik: string | null;
	notes: string | null;
	contract_id: string | null;
	room_name: string | null;
	building_name: string | null;
	location_name: string | null;
	monthly_rent: number | null;
	deposit: number | null;
	start_date: string | null;
	end_date: string | null;
	due_day: number | null;
	arrears_total: number;
	arrears_count: number;
	current_total: number;
	/** The server's current business month (YYYY-MM); the current tab groups on it. */
	current_period: string;
	last_due_date: string | null;
	last_payment_date: string | null;
	bills: RenterBill[];
}

// One request per opened detail dialog: the summary and every bill arrive
// together, so a tab switch never waits on the network.
export const getRenterDetail = (renterId: string) =>
	supabase.rpc("renter_detail", { p_renter_id: renterId }).maybeSingle<RenterDetail>();

// Distinct email/NIK values for the renter filter menus (bounded per tenant).
export const listRenterFilterOptions = () => supabase.from("renters").select("name, email, nik").order("name");

export const createRenter = (payload: Record<string, unknown>) =>
	supabase.from("renters").insert(payload).select().single();
export const updateRenter = (id: string, payload: Record<string, unknown>) =>
	supabase.from("renters").update(payload).eq("id", id).select().single();
export const removeRenter = (id: string) => supabase.from("renters").delete().eq("id", id);
// ---- tenant ----
// The due day is derived from contracts.start_date in Postgres, so it is not
// part of any write payload here.
export const updateTenant = (tenantId: string, payload: { name?: string; invoice_incoming_days?: number }) =>
	supabase.from("tenants").update(payload).eq("id", tenantId).select().single();

export const getTenantSettings = (tenantId: string) =>
	supabase.from("tenants").select("name, invoice_incoming_days").eq("id", tenantId).single();
