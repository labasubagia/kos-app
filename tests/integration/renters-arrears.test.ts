// Renter arrears aggregation in Postgres (issue #125).
//
// v_renters_list carries the arrears / current-period figures the renters list
// sorts, filters and colours by, and renter_detail serves the same numbers to the
// detail dialog. The test seeds its own renter, contracts and bills, so the
// figures are exact: a wrong due-date comparison, a doubled bill, a missed
// contract or a total that disagrees with its own bill list turns red here.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type SupabaseClient } from "@supabase/supabase-js";
import { dbClient, hasCreds, requireCreds } from "../support/db";

requireCreds();

/** Unique suffix per fixture: fixtures must not collide tenant-wide. */
const corr = () => `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;

/** Shift a YYYY-MM period by `months` (negative goes back). */
function monthOffset(months: number): string {
	const d = new Date();
	const shifted = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
	return shifted.toISOString().slice(0, 7);
}

const today = () => new Date().toISOString().slice(0, 10);

/** Last calendar day of a YYYY-MM period. */
function monthEnd(period: string): string {
	const [y, m] = period.split("-").map(Number);
	const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
	return `${period}-${String(lastDay).padStart(2, "0")}`;
}

/** Due date of a period per docs/02-business-rules.md: due day, clamped. */
function expectedDueDate(period: string, dueDay: number): string {
	const [y, m] = period.split("-").map(Number);
	const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
	return `${period}-${String(Math.min(dueDay, lastDay)).padStart(2, "0")}`;
}

interface RenterBill {
	id: string;
	period: string;
	due_date: string;
	amount: number;
	paid: number;
	balance: number;
	status: string;
	due_stage: string;
}

interface RenterRow {
	id: string;
	name: string;
	contract_id: string | null;
	room_name: string | null;
	arrears_total: number;
	arrears_count: number;
	current_total: number;
	last_due_date: string | null;
	last_payment_date: string | null;
	arrears_status: string;
}

describe.skipIf(!hasCreds)("renter arrears aggregation", () => {
	let c: SupabaseClient;
	let tid: string;
	const created: { kind: "bills" | "contracts" | "rooms" | "renters" | "buildings" | "locations"; id: string }[] = [];

	beforeAll(async () => {
		c = await dbClient();
		const { data: member } = await c.from("memberships").select("tenant_id").limit(1).single();
		if (!member) throw new Error("no membership for test account");
		tid = member.tenant_id as string;
	}, 30_000);

	afterAll(async () => {
		for (const x of created.filter((a) => a.kind === "bills")) {
			await c.from("payments").delete().eq("bill_id", x.id);
		}
		for (const x of created.toReversed()) {
			await c.from(x.kind).delete().eq("id", x.id);
		}
	}, 30_000);

	/** location → building → room → renter, returning what a contract needs. */
	async function seedRenterRoom(rent: number): Promise<{ renterId: string; roomId: string; renterName: string }> {
		const loc = await c
			.from("locations")
			.insert({ tenant_id: tid, name: `Loc_${corr()}` })
			.select()
			.single();
		if (loc.error) throw loc.error;
		created.push({ kind: "locations", id: loc.data.id });
		const bld = await c
			.from("buildings")
			.insert({ tenant_id: tid, location_id: loc.data.id, name: `Bld_${corr()}` })
			.select()
			.single();
		if (bld.error) throw bld.error;
		created.push({ kind: "buildings", id: bld.data.id });
		const rm = await c
			.from("rooms")
			.insert({ tenant_id: tid, building_id: bld.data.id, name: `Rm_${corr()}`, monthly_rent: rent })
			.select()
			.single();
		if (rm.error) throw rm.error;
		created.push({ kind: "rooms", id: rm.data.id });
		const renterName = `Rnt_${corr()}`;
		const rnt = await c
			.from("renters")
			.insert({ tenant_id: tid, name: renterName, phone: "081200000001" })
			.select()
			.single();
		if (rnt.error) throw rnt.error;
		created.push({ kind: "renters", id: rnt.data.id });
		return { renterId: rnt.data.id, roomId: rm.data.id, renterName };
	}

	async function viewRow(renterId: string): Promise<RenterRow> {
		const { data, error } = await c
			.from("v_renters_list")
			.select(
				"id, name, contract_id, room_name, arrears_total, arrears_count, current_total, last_due_date, last_payment_date, arrears_status",
			)
			.eq("id", renterId);
		expect(error).toBeNull();
		expect(data?.length).toBe(1);
		return data![0] as RenterRow;
	}

	it("aggregates past-due bills per renter and keeps the current period apart", async () => {
		const rent = 500_000;
		const overdue = monthOffset(-2);
		const { renterId, roomId, renterName } = await seedRenterRoom(rent);
		const startDate = `${overdue}-01`;
		// The stay window ends with the billed month: other suites call
		// generate_bills for the current month across every active contract, and a
		// contract outside its window is skipped, so these figures stay exact while
		// the test files run in parallel.
		const endDate = monthEnd(overdue);

		const { data: contractId, error: checkInError } = await c.rpc("check_in_contract", {
			p_renter_id: renterId,
			p_room_id: roomId,
			p_start_date: startDate,
			p_end_date: endDate,
			p_monthly_rent: rent,
			p_deposit: 0,
			p_grace_days: 0,
			p_late_fee_per_period: 0,
		});
		expect(checkInError).toBeNull();
		created.push({ kind: "contracts", id: contractId as string });

		const generated = await c.rpc("generate_bills_for_contract", { p_period: overdue, p_contract_id: contractId });
		expect(generated.error).toBeNull();
		expect(generated.data).toBe(1);
		const { data: bills } = await c
			.from("bills")
			.select("id, period, amount")
			.eq("contract_id", contractId as string);
		expect(bills?.length).toBe(1);
		for (const bill of bills ?? []) created.push({ kind: "bills", id: bill.id });

		// Pay part of it: the arrears figure must be the remaining balance, and the
		// payment date must surface as the last payment.
		const paid = 200_000;
		const { error: payError } = await c.rpc("record_payment", {
			p_contract_id: contractId,
			p_amount: paid,
			p_method: "cash",
			p_date: today(),
			p_bill_id: bills![0].id,
		});
		expect(payError).toBeNull();

		const row = await viewRow(renterId);
		expect(row.name).toBe(renterName);
		expect(row.contract_id).toBe(contractId);
		expect(Number(row.arrears_total)).toBe(rent - paid);
		expect(row.arrears_count).toBe(1);
		// Nothing is billed for the current month, so there is no current-period
		// balance and nothing is counted twice.
		expect(Number(row.current_total)).toBe(0);
		expect(row.last_due_date).toBe(expectedDueDate(overdue, 1));
		expect(row.last_payment_date).toBe(today());
		expect(row.arrears_status).toBe("arrears");

		// The dialog's own read must agree with the list row it was opened from.
		const { data, error } = await c.rpc("renter_detail", { p_renter_id: renterId }).maybeSingle();
		expect(error).toBeNull();
		const detail = data as (RenterRow & { bills: RenterBill[]; current_period: string }) | null;
		expect(detail?.current_period).toMatch(/^\d{4}-\d{2}$/);
		expect(Number(detail?.arrears_total)).toBe(Number(row.arrears_total));
		expect(detail?.arrears_count).toBe(row.arrears_count);
		expect(Number(detail?.current_total)).toBe(Number(row.current_total));
		expect(detail?.bills.length).toBe(1);
		expect(detail?.bills[0].due_stage).toBe("arrears");
		expect(detail?.bills[0].balance).toBe(rent - paid);
	}, 60_000);

	it("reports zero and clear for a renter without bills", async () => {
		const { renterId } = await seedRenterRoom(400_000);
		const row = await viewRow(renterId);
		expect(Number(row.arrears_total)).toBe(0);
		expect(row.arrears_count).toBe(0);
		expect(Number(row.current_total)).toBe(0);
		expect(row.last_due_date).toBeNull();
		expect(row.last_payment_date).toBeNull();
		expect(row.arrears_status).toBe("clear");
		expect(row.contract_id).toBeNull();
	});

	it("counts a former renter's unpaid bills after the contract closes", async () => {
		const rent = 300_000;
		const period = monthOffset(-3);
		const { renterId, roomId } = await seedRenterRoom(rent);
		const { data: contractId, error } = await c.rpc("check_in_contract", {
			p_renter_id: renterId,
			p_room_id: roomId,
			p_start_date: `${period}-01`,
			p_end_date: monthEnd(period),
			p_monthly_rent: rent,
			p_deposit: 0,
			p_grace_days: 0,
			p_late_fee_per_period: 0,
		});
		expect(error).toBeNull();
		created.push({ kind: "contracts", id: contractId as string });

		const billed = await c.rpc("generate_bills_for_contract", { p_period: period, p_contract_id: contractId });
		expect(billed.error).toBeNull();
		const { data: bills } = await c
			.from("bills")
			.select("id")
			.eq("contract_id", contractId as string);
		for (const bill of bills ?? []) created.push({ kind: "bills", id: bill.id });

		// Check out with nothing paid: the contract closes, the debt does not.
		const out = await c.rpc("check_out_contract", { p_contract_id: contractId, p_deductions: 0 });
		expect(out.error).toBeNull();

		const row = await viewRow(renterId);
		expect(row.contract_id).toBeNull();
		expect(Number(row.arrears_total)).toBe(rent);
		expect(row.arrears_count).toBe(1);
		expect(row.arrears_status).toBe("arrears");
	}, 60_000);
});
