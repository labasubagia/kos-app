// End-to-end business flow exercised against a live Supabase (local Docker
// stack or a disposable test project), without a browser. Covers the DB
// RPCs that drive check-in → bill → pay → check-out and the invariant
// transitions. Skips locally when credentials are absent; fails in CI.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type SupabaseClient } from "@supabase/supabase-js";
import { dbClient, hasCreds, requireCreds } from "../support/db";
import { isoDate, isoPeriod, shiftPeriod } from "../support/dates";
requireCreds();

const today = () => isoDate();
/** Unique suffix per fixture: two tests must not collide on a tenant-wide name. */
const corr = () => `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;

/** Due date of a period per docs/02-business-rules.md: check-in day, clamped. */
function expectedDueDate(period: string, startDate: string): string {
	const [y, m] = period.split("-").map(Number);
	const lastDay = new Date(y, m, 0).getDate();
	const day = Math.min(Number(startDate.slice(8, 10)), lastDay);
	return `${period}-${String(day).padStart(2, "0")}`;
}

type Kind = "bills" | "contracts" | "rooms" | "renters" | "buildings" | "locations";

/** Read a string field from an RPC result after `in`-narrowing the shape. */
function fieldString(v: unknown, key: string): string {
	if (!v || typeof v !== "object" || !(key in v)) {
		throw new Error(`missing ${key} in RPC result`);
	}
	const val = (v as Record<string, unknown>)[key];
	if (typeof val !== "string") throw new Error(`${key} is not a string`);
	return val;
}

async function paidOn(c: SupabaseClient, billId: string): Promise<number> {
	const { data, error } = await c.from("payments").select("amount").eq("bill_id", billId);
	if (error) throw error;
	return (data ?? []).reduce((sum, row) => sum + Number(row.amount), 0);
}

async function billStatus(c: SupabaseClient, billId: string): Promise<string> {
	const { data, error } = await c.from("bills").select("status").eq("id", billId).single();
	if (error) throw error;
	return fieldString(data, "status");
}

describe.skipIf(!hasCreds)("billing flow against live Supabase", () => {
	let c: SupabaseClient;
	let tid: string;
	const created: { kind: Kind; id: string }[] = [];

	beforeAll(async () => {
		c = await dbClient();
		const { data: member } = await c.from("memberships").select("tenant_id").limit(1).single();
		if (!member) throw new Error("no membership for test account");
		tid = member.tenant_id as string;
	}, 30_000);

	async function seedRenterRoom(rent: number): Promise<{ renterId: string; roomId: string }> {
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
		const rnt = await c
			.from("renters")
			.insert({ tenant_id: tid, name: `Rnt_${corr()}`, phone: "081200000001" })
			.select()
			.single();
		if (rnt.error) throw rnt.error;
		created.push({ kind: "renters", id: rnt.data.id });
		return { renterId: rnt.data.id, roomId: rm.data.id };
	}

	it("check-in → bill → exact pay marks paid; overpayment rejected atomically; check-out frees room", async () => {
		const { renterId, roomId } = await seedRenterRoom(850000);
		// Two months back on the 15th, and the previous period is the one billed, so the
		// bill is already due on any day this file runs. A start 30 days back puts the
		// current month's bill on the check-out day itself, where the rule of #381 no
		// longer counts it as arrears.
		const startDate = `${shiftPeriod(isoPeriod(), -2)}-15`;

		const { data: contract, error: ci } = await c.rpc("check_in_contract", {
			p_renter_id: renterId,
			p_room_id: roomId,
			p_start_date: startDate,
			p_end_date: null,
			p_monthly_rent: 850000,
			p_deposit: 500000,
			p_grace_days: 3,
			p_late_fee_per_period: 25000,
		});
		expect(ci).toBeNull();
		expect(typeof contract).toBe("string");
		const contractId = contract as string;
		created.push({ kind: "contracts", id: contractId });

		// The check-in writes the bill of its own month (#382). This flow is about one bill,
		// one exact payment and one refused overpayment, so the fixture starts from no bill.
		const { error: dropCheckInBill } = await c.from("bills").delete().eq("contract_id", contractId);
		expect(dropCheckInBill).toBeNull();

		// due_day is derived from the check-in day and cannot be written.
		const { data: contractRow } = await c.from("contracts").select("due_day, start_date").eq("id", contractId).single();
		expect(contractRow?.start_date).toBe(startDate);
		expect(contractRow?.due_day).toBe(Number(startDate.slice(8, 10)));

		const { data: room, error: re } = await c.from("v_rooms_list").select("status").eq("id", roomId).single();
		expect(re).toBeNull();
		expect(fieldString(room, "status")).toBe("occupied");

		const { error: genError } = await c.rpc("generate_bills_for_contract", {
			p_contract_id: contractId,
			p_period: shiftPeriod(isoPeriod(), -1),
		});
		expect(genError).toBeNull();

		const { data: bills } = await c
			.from("bills")
			.select("id, amount, status, period, due_date")
			.eq("contract_id", contractId);
		expect(bills?.length).toBeGreaterThan(0);
		const bill = bills![0];
		expect(bill.status).toBe("unpaid");
		// The bill is due on the check-in day, clamped to the period's last day.
		expect(bill.due_date).toBe(expectedDueDate(bill.period, startDate));
		created.push({ kind: "bills", id: bill.id });

		// v_bills_list exposes the due stage, which the paged lists sort and filter
		// on. The stage follows the Asia/Jakarta business day and the tenant's own
		// window, so read both instead of assuming the runner's UTC clock and 7.
		const { data: viewRow } = await c
			.from("v_bills_list")
			.select("due_stage, due_stage_weight")
			.eq("id", bill.id)
			.single();
		const { data: businessToday } = await c.rpc("business_today");
		const { data: tenantRow } = await c.from("tenants").select("invoice_incoming_days").eq("id", tid).single();
		const window = Number(tenantRow?.invoice_incoming_days ?? 7);
		const daysToDue = (new Date(bill.due_date).getTime() - new Date(String(businessToday)).getTime()) / 864e5;
		const expectedStage = daysToDue <= 0 ? "arrears" : daysToDue <= window ? "incoming" : "upcoming";
		expect(viewRow?.due_stage).toBe(expectedStage);
		expect(viewRow?.due_stage_weight).toBe(["arrears", "incoming", "upcoming"].indexOf(expectedStage));

		const pay = await c.rpc("record_payment", {
			p_contract_id: contractId,
			p_amount: bill.amount,
			p_method: "cash",
			p_date: today(),
		});
		expect(pay.error).toBeNull();
		// The RPC returns the row it wrote, so the dialog can print an exact receipt.
		const { data: paidRow } = await c.from("payments").select("id").eq("bill_id", bill.id).single();
		expect(pay.data).toEqual([paidRow?.id]);
		const { data: paidBill } = await c.from("bills").select("status").eq("id", bill.id).single();
		expect(fieldString(paidBill, "status")).toBe("paid");

		const over = await c.rpc("record_payment", {
			p_contract_id: contractId,
			p_amount: bill.amount + 1,
			p_method: "cash",
			p_date: today(),
		});
		expect(over.error).not.toBeNull();
		const { data: afterOver } = await c.from("bills").select("status").eq("id", bill.id).single();
		expect(fieldString(afterOver, "status")).toBe("paid");

		const co = await c.rpc("check_out_contract", { p_contract_id: contractId, p_deductions: 0 });
		expect(co.error).toBeNull();
		expect(Number(co.data)).toBeGreaterThanOrEqual(0);
		const { data: roomAfter } = await c.from("v_rooms_list").select("status").eq("id", roomId).single();
		expect(fieldString(roomAfter, "status")).toBe("available");
	}, 60_000);

	it("check-out on the check-in day is refused with a reason, and nothing moves (#301)", async () => {
		const { renterId, roomId } = await seedRenterRoom(700000);

		const { data: contract, error: ci } = await c.rpc("check_in_contract", {
			p_renter_id: renterId,
			p_room_id: roomId,
			p_start_date: today(),
			p_end_date: null,
			p_monthly_rent: 700000,
			p_deposit: 300000,
			p_grace_days: 0,
			p_late_fee_per_period: 0,
		});
		expect(ci).toBeNull();
		const contractId = contract as string;
		created.push({ kind: "contracts", id: contractId });

		// Refused in words, not by the constraint: the message is what the dialog shows.
		const co = await c.rpc("check_out_contract", { p_contract_id: contractId, p_deductions: 0 });
		expect(co.error?.message).toMatch(/cannot end on the day it starts/);

		// Refused means nothing moved.
		const { data: after } = await c.from("contracts").select("active, end_date").eq("id", contractId).single();
		expect(after?.active).toBe(true);
		expect(after?.end_date).toBeNull();
		const { data: room } = await c.from("v_rooms_list").select("status").eq("id", roomId).single();
		expect(fieldString(room, "status")).toBe("occupied");
	});

	it("check-out before the stay starts names the real reason", async () => {
		const { renterId, roomId } = await seedRenterRoom(700000);
		const future = isoDate(new Date(Date.now() + 7 * 864e5));

		const { data: contract } = await c.rpc("check_in_contract", {
			p_renter_id: renterId,
			p_room_id: roomId,
			p_start_date: future,
			p_end_date: null,
			p_monthly_rent: 700000,
			p_deposit: 0,
			p_grace_days: 0,
			p_late_fee_per_period: 0,
		});
		created.push({ kind: "contracts", id: contract as string });

		const co = await c.rpc("check_out_contract", { p_contract_id: contract as string, p_deductions: 0 });
		expect(co.error?.message).toMatch(/has not started yet/);
	});

	it("a period payment lands on the oldest open bill, and a later bill waits", async () => {
		const { renterId, roomId } = await seedRenterRoom(900000);
		// The business month, so the periods below match what generate_bills and
		// bill_stage see (the runner's clock may still be in the previous month).
		const { data: businessToday } = await c.rpc("business_today");
		const thisPeriod = String(businessToday).slice(0, 7);
		const prevPeriod = shiftPeriod(thisPeriod, -1);

		const { data: contract, error: ci } = await c.rpc("check_in_contract", {
			p_renter_id: renterId,
			p_room_id: roomId,
			p_start_date: `${prevPeriod}-01`,
			p_end_date: null,
			p_monthly_rent: 900000,
			p_deposit: 0,
			p_grace_days: 3,
			p_late_fee_per_period: 0,
		});
		expect(ci).toBeNull();
		const contractId = contract as string;
		created.push({ kind: "contracts", id: contractId });

		for (const period of [prevPeriod, thisPeriod]) {
			const { error } = await c.rpc("generate_bills_for_contract", { p_period: period, p_contract_id: contractId });
			expect(error).toBeNull();
		}

		const { data: bills, error: billError } = await c
			.from("bills")
			.select("id, period, amount, status")
			.eq("contract_id", contractId)
			.order("period");
		if (billError) throw billError;
		expect(bills?.map((b) => b.period)).toEqual([prevPeriod, thisPeriod]);
		const [prevBill, thisBill] = bills!;
		created.push({ kind: "bills", id: prevBill.id }, { kind: "bills", id: thisBill.id });

		// The oldest open bill owns the money (#413): this month waits for it.
		const skipped = await c.rpc("record_payment", {
			p_contract_id: contractId,
			p_amount: 100000,
			p_method: "cash",
			p_date: today(),
			p_bill_id: thisBill.id,
		});
		expect(skipped.error?.message).toMatch(/settle the oldest period first/);
		expect(skipped.error?.message).toContain(prevPeriod);
		expect(await paidOn(c, thisBill.id), "a refused payment writes nothing").toBe(0);

		// A bill of another contract (or an unknown id) is refused, not silently applied.
		const foreign = await c.rpc("record_payment", {
			p_contract_id: contractId,
			p_amount: 100000,
			p_method: "cash",
			p_date: today(),
			p_bill_id: "00000000-0000-0000-0000-000000000000",
		});
		expect(foreign.error?.message).toMatch(/bill not found/);

		// The oldest bill takes a partial amount.
		const partial = await c.rpc("record_payment", {
			p_contract_id: contractId,
			p_amount: 100000,
			p_method: "cash",
			p_date: today(),
			p_bill_id: prevBill.id,
		});
		expect(partial.error).toBeNull();
		expect(await paidOn(c, prevBill.id)).toBe(100000);
		expect(await billStatus(c, prevBill.id)).toBe("partial");
		expect(await paidOn(c, thisBill.id)).toBe(0);

		// The single-bill guard rejects an amount above that bill's balance, atomically.
		const over = await c.rpc("record_payment", {
			p_contract_id: contractId,
			p_amount: Number(prevBill.amount) - 100000 + 1,
			p_method: "cash",
			p_date: today(),
			p_bill_id: prevBill.id,
		});
		expect(over.error?.message).toMatch(/overpayment/);
		expect(await paidOn(c, prevBill.id)).toBe(100000);

		// The remainder clears the oldest bill and leaves this month open.
		const rest = await c.rpc("record_payment", {
			p_contract_id: contractId,
			p_amount: Number(prevBill.amount) - 100000,
			p_method: "cash",
			p_date: today(),
			p_bill_id: prevBill.id,
		});
		expect(rest.error).toBeNull();
		expect(await billStatus(c, prevBill.id)).toBe("paid");
		expect(await billStatus(c, thisBill.id)).toBe("unpaid");

		// This month is the oldest open bill now, so it takes the money.
		const current = await c.rpc("record_payment", {
			p_contract_id: contractId,
			p_amount: Number(thisBill.amount),
			p_method: "cash",
			p_date: today(),
			p_bill_id: thisBill.id,
		});
		expect(current.error).toBeNull();
		expect(await billStatus(c, thisBill.id)).toBe("paid");
	}, 60_000);

	it("a FIFO run that touches two bills returns both ids, oldest bill first", async () => {
		const { renterId, roomId } = await seedRenterRoom(700000);
		const { data: businessToday } = await c.rpc("business_today");
		const thisPeriod = String(businessToday).slice(0, 7);
		const prevPeriod = shiftPeriod(thisPeriod, -1);

		const { data: contract, error: ci } = await c.rpc("check_in_contract", {
			p_renter_id: renterId,
			p_room_id: roomId,
			p_start_date: `${prevPeriod}-01`,
			p_end_date: null,
			p_monthly_rent: 700000,
			p_deposit: 0,
			p_grace_days: 0,
			p_late_fee_per_period: 0,
		});
		expect(ci).toBeNull();
		const contractId = contract as string;
		created.push({ kind: "contracts", id: contractId });

		for (const period of [prevPeriod, thisPeriod]) {
			const { error } = await c.rpc("generate_bills_for_contract", { p_period: period, p_contract_id: contractId });
			expect(error).toBeNull();
		}

		const { data: bills, error: billError } = await c
			.from("bills")
			.select("id, period, amount")
			.eq("contract_id", contractId)
			.order("period");
		if (billError) throw billError;
		expect(bills).toHaveLength(2);
		for (const b of bills!) created.push({ kind: "bills", id: b.id });
		const total = (bills ?? []).reduce((sum, b) => sum + Number(b.amount), 0);

		const pay = await c.rpc("record_payment", {
			p_contract_id: contractId,
			p_amount: total,
			p_method: "cash",
			p_date: today(),
		});
		expect(pay.error).toBeNull();
		const ids = (pay.data ?? []) as string[];
		expect(ids).toHaveLength(2);

		// Both rows exist, one on each bill, and the ids name them in allocation order.
		const billIds = (bills ?? []).map((b) => b.id);
		const { data: rows } = await c.from("payments").select("id, bill_id").in("bill_id", billIds);
		const idByBill = new Map((rows ?? []).map((p) => [p.bill_id, p.id]));
		expect(ids).toEqual(billIds.map((id) => idByBill.get(id)));

		const { data: after } = await c.from("bills").select("status").in("id", billIds);
		expect((after ?? []).every((b) => b.status === "paid")).toBe(true);
	}, 60_000);

	afterAll(async () => {
		for (const x of created.filter((a) => a.kind === "bills")) {
			await c.from("payments").delete().eq("bill_id", x.id);
		}
		for (const x of created.toReversed()) {
			await c.from(x.kind).delete().eq("id", x.id);
		}
	}, 30_000);
});
