// Money that leaves the workspace leaves a line behind (#393).
//
// Two actions took money out and recorded nothing: a check-out that withheld part of
// the deposit, and a bill delete that took its payments with it. `money_events` is the
// append-only record of both, and the two RPCs are its only writers.
//
// The file owns its tenant (`ownTenantClient`), so it reads its own lines and no other.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasOwnTenantCreds, ownTenantClient, type OwnTenant } from "../support/own-tenant";
import { serviceClient } from "../support/service";
import { isoDate, isoPeriod, shiftPeriod } from "../support/dates";

const RENT = 800_000;
const DEPOSIT = 900_000;
const corr = () => `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;

type EventRow = {
	id: string;
	kind: string;
	renter_name: string | null;
	room_name: string | null;
	period: string | null;
	amount: number;
	note: string | null;
	at: string;
};

describe.skipIf(!hasOwnTenantCreds())("money_events", () => {
	let own: OwnTenant;
	let c: SupabaseClient;

	beforeAll(async () => {
		own = await ownTenantClient("money-log");
		c = own.client;
	}, 60_000);

	afterAll(async () => {
		await own?.dispose();
	}, 60_000);

	/** A location, a building, a room, a renter and a stay that started last month. */
	async function seedStay(opts: { startDate?: string } = {}) {
		const n = corr();
		const loc = await c
			.from("locations")
			.insert({ tenant_id: own.tenantId, name: `Log loc ${n}` })
			.select("id")
			.single();
		if (loc.error) throw loc.error;
		const bld = await c
			.from("buildings")
			.insert({ tenant_id: own.tenantId, location_id: loc.data.id, name: `Log bld ${n}` })
			.select("id")
			.single();
		if (bld.error) throw bld.error;
		const room = await c
			.from("rooms")
			.insert({ tenant_id: own.tenantId, building_id: bld.data.id, name: `Log room ${n}`, monthly_rent: RENT })
			.select("id")
			.single();
		if (room.error) throw room.error;
		const renter = await c
			.from("renters")
			.insert({ tenant_id: own.tenantId, name: `Log renter ${n}`, phone: "081200000004" })
			.select("id")
			.single();
		if (renter.error) throw renter.error;

		const { data, error } = await c.rpc("check_in_contract", {
			p_renter_id: renter.data.id,
			p_room_id: room.data.id,
			p_start_date: opts.startDate ?? `${shiftPeriod(isoPeriod(), -1)}-10`,
			p_end_date: null,
			p_monthly_rent: RENT,
			p_deposit: DEPOSIT,
			p_grace_days: 0,
			p_late_fee_per_period: 0,
		});
		if (error) throw new Error(`check_in_contract: ${error.message}`);
		// The check-in writes the bill of its own month (#382). This file is about the
		// money that moves, so the fixture starts from no bill; the check-in bill has its
		// case in `generate-bills-rules.test.ts`.
		await c
			.from("bills")
			.delete()
			.eq("contract_id", data as string);
		return {
			contractId: data as string,
			roomId: room.data.id as string,
			roomName: `Log room ${n}`,
			renterName: `Log renter ${n}`,
		};
	}

	/** Lines of this workspace, optionally of one kind and one renter: every fixture
	 * carries a unique renter name, so a case reads only its own lines. */
	async function events(kind?: string, renter?: string): Promise<EventRow[]> {
		let query = c.from("money_events").select("id, kind, renter_name, room_name, period, amount, note, at").order("at");
		if (kind) query = query.eq("kind", kind);
		if (renter) query = query.eq("renter_name", renter);
		const { data, error } = await query;
		if (error) throw error;
		return (data ?? []) as EventRow[];
	}

	it("keeps the settlement of a check-out that withholds part of the deposit", async () => {
		const stay = await seedStay();
		const leaving = isoDate();

		const { data: refund, error } = await c.rpc("check_out_contract", {
			p_contract_id: stay.contractId,
			p_deductions: 200_000,
			p_leaving_day: leaving,
			p_note: "Broken window latch",
		});
		expect(error).toBeNull();
		expect(Number(refund)).toBe(DEPOSIT - 200_000);

		const [checkedOut] = await events("checked_out", stay.renterName);
		expect(checkedOut.renter_name).toBe(stay.renterName);
		expect(checkedOut.room_name).toBe(stay.roomName);
		expect(Number(checkedOut.amount)).toBe(-(DEPOSIT - 200_000));
		expect(checkedOut.at).toBe(leaving);
		// The line carries the whole settlement, so a reader needs no second query.
		expect(checkedOut.note).toContain("Broken window latch");
		expect(checkedOut.note).toContain(String(DEPOSIT));
		expect(checkedOut.note).toContain("200000");

		const [deduction] = await events("deduction", stay.renterName);
		expect(deduction.renter_name).toBe(stay.renterName);
		expect(Number(deduction.amount)).toBe(-200_000);
		expect(deduction.note).toBe("Broken window latch");
	});

	it("writes no deduction line when nothing was withheld", async () => {
		const stay = await seedStay();
		const { error } = await c.rpc("check_out_contract", { p_contract_id: stay.contractId, p_deductions: 0 });
		expect(error).toBeNull();

		const deductions = await events("deduction", stay.renterName);
		expect(deductions, "a check-out without a deduction writes no deduction line").toHaveLength(0);
	});

	it("refuses a second check-out and writes nothing more", async () => {
		const stay = await seedStay();
		await c.rpc("check_out_contract", { p_contract_id: stay.contractId, p_deductions: 0 });
		const before = await events(undefined, stay.renterName);

		const { error } = await c.rpc("check_out_contract", { p_contract_id: stay.contractId, p_deductions: 0 });
		expect(error?.message).toContain("contract already closed");
		expect(await events(undefined, stay.renterName), "a refused check-out adds no line").toHaveLength(before.length);
	});

	it("records a deleted bill that held no money, and survives the bill", async () => {
		const stay = await seedStay();
		const period = shiftPeriod(isoPeriod(), -1);
		const { error: genError } = await c.rpc("generate_bills_for_contract", {
			p_period: period,
			p_contract_id: stay.contractId,
		});
		expect(genError).toBeNull();
		const bill = await c.from("bills").select("id, amount").eq("contract_id", stay.contractId).single();

		const { error } = await c.rpc("delete_bill", { p_bill_id: bill.data?.id });
		expect(error).toBeNull();

		const [line] = await events("bill_deleted", stay.renterName);
		expect(line.renter_name).toBe(stay.renterName);
		expect(line.room_name).toBe(stay.roomName);
		expect(line.period).toBe(period);
		expect(Number(line.amount)).toBe(-Number(bill.data?.amount));

		const gone = await c.from("bills").select("id").eq("id", bill.data?.id).maybeSingle();
		expect(gone.data, "the bill is gone").toBeNull();
		// The bill id is dropped from the line, and the snapshot keeps the rest.
		const kept = await c.from("money_events").select("bill_id, renter_name").eq("id", line.id).single();
		expect(kept.data?.bill_id).toBeNull();
		expect(kept.data?.renter_name).toBe(stay.renterName);
	});

	it("refuses to delete a bill that holds a payment, and keeps the money", async () => {
		const stay = await seedStay();
		await c.rpc("generate_bills_for_contract", {
			p_period: shiftPeriod(isoPeriod(), -1),
			p_contract_id: stay.contractId,
		});
		const bill = await c.from("bills").select("id, amount").eq("contract_id", stay.contractId).single();
		const { error: payError } = await c.rpc("record_payment", {
			p_contract_id: stay.contractId,
			p_amount: Number(bill.data?.amount),
			p_method: "cash",
			p_date: isoDate(),
		});
		expect(payError).toBeNull();

		const { error } = await c.rpc("delete_bill", { p_bill_id: bill.data?.id });
		expect(error?.message).toContain("reverse the payment before the delete");
		expect(error?.message).toContain(String(bill.data?.amount).slice(0, 4));

		const kept = await c.from("bills").select("id").eq("id", bill.data?.id).maybeSingle();
		expect(kept.data?.id, "the paid bill stays").toBe(bill.data?.id);
		const paid = await c.from("payments").select("id").eq("bill_id", bill.data?.id);
		expect(paid.data, "its payment stays").toHaveLength(1);
		expect(await events("bill_deleted", stay.renterName), "a refused delete writes no line").toHaveLength(0);
	});

	it("records a deleted expense as money the workspace did not spend", async () => {
		const n = corr();
		const expense = await c
			.from("expenses")
			.insert({ tenant_id: own.tenantId, amount: 250_000, date: isoDate(), notes: `Log expense ${n}` })
			.select("id")
			.single();
		if (expense.error) throw expense.error;

		const { error } = await c.rpc("delete_expense", { p_expense_id: expense.data.id });
		expect(error).toBeNull();

		const [line] = await events("expense_deleted");
		expect(line.renter_name, "an expense has no renter").toBeNull();
		expect(Number(line.amount)).toBe(250_000);
		expect(line.period).toBe(isoPeriod());
		expect(line.note).toContain("Expense deleted");
	});

	it("is append-only, even for the service role", async () => {
		const stay = await seedStay();
		await c.rpc("check_out_contract", { p_contract_id: stay.contractId, p_deductions: 0 });
		const [line] = await events("checked_out", stay.renterName);

		// The service role bypasses RLS, so this reaches the trigger: a line cannot be
		// changed even by the highest role in the project.
		const admin = serviceClient();
		const updated = await admin.from("money_events").update({ amount: 1 }).eq("id", line.id);
		expect(updated.error?.message).toContain("append-only");

		const deleted = await admin.from("money_events").delete().eq("id", line.id);
		expect(deleted.error?.message).toContain("append-only");

		const kept = await c.from("money_events").select("id, amount").eq("id", line.id).single();
		expect(Number(kept.data?.amount)).toBe(Number(line.amount));
	});

	it("shows a member only the lines of its own workspace", async () => {
		const stay = await seedStay();
		await c.rpc("check_out_contract", { p_contract_id: stay.contractId, p_deductions: 0 });

		const other = await ownTenantClient("money-log-other");
		try {
			const { data, error } = await other.client.from("money_events").select("id");
			expect(error).toBeNull();
			expect(data, "another workspace reads no line").toHaveLength(0);
		} finally {
			await other.dispose();
		}
	});

	it("refuses a bill of another workspace", async () => {
		const stay = await seedStay();
		await c.rpc("generate_bills_for_contract", {
			p_period: shiftPeriod(isoPeriod(), -1),
			p_contract_id: stay.contractId,
		});
		const bill = await c.from("bills").select("id").eq("contract_id", stay.contractId).single();

		const other = await ownTenantClient("money-log-bill");
		try {
			const { error } = await other.client.rpc("delete_bill", { p_bill_id: bill.data?.id });
			expect(error?.message).toContain("not a member of this tenant");
		} finally {
			await other.dispose();
		}
	});
});
