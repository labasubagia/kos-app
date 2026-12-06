// `extend_contract`'s rules, pinned at the database level.
//
// `e2e/extend.spec.ts` proves the dialog moves a date forward on a bounded stay. It
// cannot reach the refusals — a closed contract, a date that does not move the end,
// and an open-ended stay asked to end before it began (the case that used to arrive
// as a raw 23514 from the `end_date > start_date` constraint).
//
// The file owns its tenant (`ownTenantClient`), so it asserts exact values instead of
// counts that a concurrent file could shift.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasOwnTenantCreds, ownTenantClient, type OwnTenant } from "../support/own-tenant";
import { isoDate } from "../support/dates";

const corr = () => `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
const RENT = 500_000;

/** A day offset from the business date, as `YYYY-MM-DD`. */
function dayFromToday(offset: number): string {
	const d = new Date(`${isoDate()}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + offset);
	return d.toISOString().slice(0, 10);
}

describe.skipIf(!hasOwnTenantCreds())("extend_contract", () => {
	let own: OwnTenant;
	let c: SupabaseClient;

	beforeAll(async () => {
		own = await ownTenantClient("extend-contract");
		c = own.client;
	}, 60_000);

	afterAll(async () => {
		await own?.dispose();
	}, 60_000);

	/** Check in a renter whose stay starts `startOffset` days ago. */
	async function seedContract(startOffset: number, endDate: string | null): Promise<string> {
		const n = corr();
		const loc = await c
			.from("locations")
			.insert({ tenant_id: own.tenantId, name: `Extend loc ${n}` })
			.select("id")
			.single();
		if (loc.error) throw loc.error;
		const bld = await c
			.from("buildings")
			.insert({ tenant_id: own.tenantId, location_id: loc.data.id, name: `Extend bld ${n}` })
			.select("id")
			.single();
		if (bld.error) throw bld.error;
		const room = await c
			.from("rooms")
			.insert({ tenant_id: own.tenantId, building_id: bld.data.id, name: `Extend room ${n}`, monthly_rent: RENT })
			.select("id")
			.single();
		if (room.error) throw room.error;
		const renter = await c
			.from("renters")
			.insert({ tenant_id: own.tenantId, name: `Extend renter ${n}`, phone: "0812" })
			.select("id")
			.single();
		if (renter.error) throw renter.error;

		const { data: contract, error } = await c.rpc("check_in_contract", {
			p_renter_id: renter.data.id,
			p_room_id: room.data.id,
			p_start_date: dayFromToday(startOffset),
			p_end_date: endDate,
			p_monthly_rent: RENT,
			p_deposit: 0,
			p_grace_days: 0,
			p_late_fee_per_period: 0,
		});
		if (error) throw error;
		return contract as string;
	}

	async function endDateOf(contractId: string): Promise<string | null> {
		const { data, error } = await c.from("contracts").select("end_date").eq("id", contractId).single();
		if (error) throw error;
		return (data?.end_date as string | null) ?? null;
	}

	it("moves a bounded stay's end date forward, and refuses anything else", async () => {
		const start = dayFromToday(-30);
		const firstEnd = dayFromToday(30);
		const contractId = await seedContract(-30, firstEnd);
		expect(await endDateOf(contractId)).toBe(firstEnd);

		const laterEnd = dayFromToday(60);
		const ok = await c.rpc("extend_contract", { p_contract_id: contractId, p_new_end_date: laterEnd });
		expect(ok.error).toBeNull();
		expect(await endDateOf(contractId)).toBe(laterEnd);

		// Same day is not "later": a no-op that reports success would let the dialog
		// claim an extension that did not happen.
		const same = await c.rpc("extend_contract", { p_contract_id: contractId, p_new_end_date: laterEnd });
		expect(same.error?.message).toMatch(/after current end date/);
		expect(await endDateOf(contractId)).toBe(laterEnd);

		const earlier = await c.rpc("extend_contract", { p_contract_id: contractId, p_new_end_date: dayFromToday(45) });
		expect(earlier.error?.message).toMatch(/after current end date/);
		expect(await endDateOf(contractId), "a refused extension writes nothing").toBe(laterEnd);
		// The start date is untouched by any of it.
		const { data: row } = await c.from("contracts").select("start_date").eq("id", contractId).single();
		expect(row?.start_date).toBe(start);
	});

	it("refuses an end date before an open-ended stay starts, in words", async () => {
		const start = dayFromToday(-30);
		const contractId = await seedContract(-30, null);
		expect(await endDateOf(contractId)).toBeNull();

		// `end_date is null` made the old comparison NULL, so this reached the
		// `end_date > start_date` constraint and came back as 23514.
		const before = await c.rpc("extend_contract", {
			p_contract_id: contractId,
			p_new_end_date: dayFromToday(-31),
		});
		expect(before.error?.message).toMatch(/must be after the start date/);
		expect(before.error?.message, "not a raw constraint violation").not.toMatch(/23514|check constraint/i);
		expect(await endDateOf(contractId)).toBeNull();

		// The stay's own first day is refused too: a zero-night stay is not a stay.
		const onStart = await c.rpc("extend_contract", { p_contract_id: contractId, p_new_end_date: start });
		expect(onStart.error?.message).toMatch(/must be after the start date/);
		expect(await endDateOf(contractId)).toBeNull();

		// Setting an end date on an open-ended stay still works.
		const ok = await c.rpc("extend_contract", { p_contract_id: contractId, p_new_end_date: dayFromToday(30) });
		expect(ok.error).toBeNull();
		expect(await endDateOf(contractId)).toBe(dayFromToday(30));
	});

	it("refuses a closed contract and an unknown one", async () => {
		const contractId = await seedContract(-60, null);
		const out = await c.rpc("check_out_contract", { p_contract_id: contractId, p_deductions: 0 });
		expect(out.error).toBeNull();

		const closed = await c.rpc("extend_contract", { p_contract_id: contractId, p_new_end_date: dayFromToday(30) });
		expect(closed.error?.message).toMatch(/contract is closed/);

		const missing = await c.rpc("extend_contract", {
			p_contract_id: "00000000-0000-4000-8000-000000000000",
			p_new_end_date: dayFromToday(30),
		});
		expect(missing.error?.message).toMatch(/contract not found/);
	});

	it("refuses a contract that belongs to another tenant", async () => {
		const contractId = await seedContract(-30, null);

		const other = await ownTenantClient("extend-contract-foreign");
		try {
			const foreign = await other.client.rpc("extend_contract", {
				p_contract_id: contractId,
				p_new_end_date: dayFromToday(30),
			});
			expect(foreign.error?.message).toMatch(/not a member of this tenant/);
			expect(await endDateOf(contractId), "the foreign call changed nothing").toBeNull();
		} finally {
			await other.dispose();
		}
	}, 60_000);
});
