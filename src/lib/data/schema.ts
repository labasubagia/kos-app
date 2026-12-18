// Types for the Postgres schema, derived from `supabase/migrations/`.
//
// Supabase can generate this file from a live database
// (`supabase gen types typescript --linked > src/lib/data/schema.ts`), but the
// reviewed migrations in this repository are the source of truth (AGENTS.md),
// so the shapes are maintained here by hand and a migration that changes a
// column has to change its type in the same PR.
//
// Row   — what a SELECT returns.
// Insert — what a write may send: primary keys and generated columns are
//          optional/absent (server-assigned), NOT NULL columns are required.
// Update — every writable column optional.
//
// Postgres remains authoritative: these types catch field drift at compile
// time, they do not validate values. Constraints, checks and RLS decide what is
// actually accepted.

// ---- enums -------------------------------------------------------------------
export type RoleType = "owner" | "admin";
export type RoomType = "regular" | "vip";
export type RoomStatus = "available" | "upcoming" | "occupied" | "maintenance";
export type BillStatus = "unpaid" | "partial" | "paid";
export type PaymentMethod = "cash" | "transfer";
export type ExpenseCategory = "water" | "electricity" | "maintenance" | "other";

// ---- tenants -----------------------------------------------------------------
export interface TenantRow {
	id: string;
	name: string;
	created_at: string;
	invoice_incoming_days: number;
	grace_days: number;
	late_fee_per_period: number;
}
export interface TenantInsert {
	name: string;
	invoice_incoming_days?: number;
	grace_days?: number;
	late_fee_per_period?: number;
}
export type TenantUpdate = Partial<TenantInsert>;

// ---- memberships -------------------------------------------------------------
export interface MembershipRow {
	user_id: string;
	tenant_id: string;
	role: RoleType;
	created_at: string;
}
export interface MembershipInsert {
	user_id: string;
	tenant_id: string;
	role?: RoleType;
}
export type MembershipUpdate = Partial<MembershipInsert>;

// ---- locations ---------------------------------------------------------------
export interface LocationRow {
	id: string;
	tenant_id: string;
	name: string;
}
export interface LocationInsert {
	id?: string;
	tenant_id: string;
	name: string;
}
export type LocationUpdate = Partial<Omit<LocationInsert, "id" | "tenant_id">>;

// ---- buildings ---------------------------------------------------------------
export interface BuildingRow {
	id: string;
	tenant_id: string;
	location_id: string;
	name: string;
}
export interface BuildingInsert {
	id?: string;
	tenant_id: string;
	location_id: string;
	name: string;
}
export type BuildingUpdate = Partial<Omit<BuildingInsert, "id" | "tenant_id">>;

// ---- rooms -------------------------------------------------------------------
export interface RoomRow {
	id: string;
	tenant_id: string;
	building_id: string;
	name: string;
	type: RoomType;
	capacity: number;
	monthly_rent: number;
	status: RoomStatus;
}
export interface RoomInsert {
	id?: string;
	tenant_id: string;
	building_id: string;
	name: string;
	type?: RoomType;
	capacity?: number;
	monthly_rent: number;
	status?: RoomStatus;
}
export type RoomUpdate = Partial<Omit<RoomInsert, "id" | "tenant_id">>;

// ---- renters -----------------------------------------------------------------
export interface RenterRow {
	id: string;
	tenant_id: string;
	name: string;
	phone: string;
	email: string | null;
	nik: string | null;
	notes: string | null;
}
export interface RenterInsert {
	id?: string;
	tenant_id: string;
	name: string;
	phone: string;
	email?: string | null;
	nik?: string | null;
	notes?: string | null;
}
export type RenterUpdate = Partial<Omit<RenterInsert, "id" | "tenant_id">>;

// ---- contracts ---------------------------------------------------------------
/** `due_day` is generated from `start_date` (Postgres), so it is never written. */
export interface ContractRow {
	id: string;
	tenant_id: string;
	renter_id: string;
	room_id: string;
	start_date: string;
	end_date: string | null;
	monthly_rent: number;
	deposit: number;
	due_day: number;
	grace_days: number;
	late_fee_per_period: number;
	active: boolean;
	/** The day the stay really ended. Null while it runs (#390). */
	checked_out_on: string | null;
}
export interface ContractInsert {
	id?: string;
	tenant_id: string;
	renter_id: string;
	room_id: string;
	start_date: string;
	end_date?: string | null;
	monthly_rent: number;
	deposit?: number;
	grace_days?: number;
	late_fee_per_period?: number;
	active?: boolean;
}
export type ContractUpdate = Partial<Omit<ContractInsert, "id" | "tenant_id" | "renter_id" | "room_id">>;

// ---- bills -------------------------------------------------------------------
export interface BillRow {
	id: string;
	tenant_id: string;
	contract_id: string;
	period: string;
	amount: number;
	due_date: string;
	status: BillStatus;
}
export interface BillInsert {
	id?: string;
	tenant_id: string;
	contract_id: string;
	period: string;
	amount: number;
	due_date: string;
	status?: BillStatus;
}
export type BillUpdate = Partial<Omit<BillInsert, "id" | "tenant_id" | "contract_id">>;

// ---- payments ----------------------------------------------------------------
export interface PaymentRow {
	id: string;
	tenant_id: string;
	bill_id: string;
	date: string;
	amount: number;
	method: PaymentMethod;
	notes: string | null;
}
export interface PaymentInsert {
	id?: string;
	tenant_id: string;
	bill_id: string;
	date?: string;
	amount: number;
	method?: PaymentMethod;
	notes?: string | null;
}
export type PaymentUpdate = Partial<Omit<PaymentInsert, "id" | "tenant_id" | "bill_id">>;

// ---- expenses ----------------------------------------------------------------
/** `category`, `location_id` and `building_id` are nullable by design. */
export interface ExpenseRow {
	id: string;
	tenant_id: string;
	location_id: string | null;
	building_id: string | null;
	category: ExpenseCategory | null;
	amount: number;
	date: string;
	notes: string | null;
}
export interface ExpenseInsert {
	id?: string;
	tenant_id: string;
	location_id?: string | null;
	building_id?: string | null;
	category?: ExpenseCategory | null;
	amount: number;
	date?: string;
	notes?: string | null;
}
export type ExpenseUpdate = Partial<Omit<ExpenseInsert, "id" | "tenant_id">>;

// ---- balance_adjustments ------------------------------------------------------
/** A manual cash balance change, for example the opening balance of a workspace. */
export interface BalanceAdjustmentRow {
	id: string;
	tenant_id: string;
	date: string;
	/** Signed effect on the workspace cash; never zero. */
	amount: number;
	reason: string;
	actor: string;
	created_at: string;
	updated_at: string;
}

// ---- money_events -------------------------------------------------------------
/** The ways money moves and leaves a line (#393, #439). */
export type MoneyEventKind =
	| "checked_out"
	| "deduction"
	| "bill_deleted"
	| "expense_deleted"
	| "adjustment_added"
	| "adjustment_updated"
	| "adjustment_deleted";

/**
 * The append-only money log. No app role inserts, updates or deletes a row: the
 * check-out, the two delete RPCs and the balance adjustment RPCs write it.
 * `renter_name`, `room_name` and `period` are snapshots, so a line still reads
 * after its contract or bill is gone.
 */
export interface MoneyEventRow {
	id: string;
	tenant_id: string;
	kind: MoneyEventKind;
	contract_id: string | null;
	bill_id: string | null;
	renter_name: string | null;
	room_name: string | null;
	period: string | null;
	/** Signed effect on the workspace cash: a refund, a deleted charge and a removed
	 * balance adjustment negative; a deleted expense and an added balance positive. */
	amount: number;
	note: string | null;
	actor: string | null;
	/** The day the money moved, not the day of the click. */
	at: string;
	recorded_at: string;
}
