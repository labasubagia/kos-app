// The due-date rule and the bill stage live in Postgres (see
// supabase/migrations/20260101000016_due_date_billing.sql). These fixtures are
// the contract from issue #120: a rent is due on the check-in day, clamped to
// the billed month's last day, and the anchor never changes.
import { beforeAll, describe, expect, it } from "vitest";
import { type SupabaseClient } from "@supabase/supabase-js";
import { dbClient, hasCreds, requireCreds } from "../support/db";

requireCreds();

describe.skipIf(!hasCreds)("due-date rule in Postgres", () => {
	let c: SupabaseClient;

	beforeAll(async () => {
		c = await dbClient();
	}, 30_000);

	async function dueDateFor(period: string, start: string): Promise<string> {
		const { data, error } = await c.rpc("due_date_for", { p_period: period, p_start_date: start });
		expect(error).toBeNull();
		return String(data);
	}

	async function stage(status: string, due: string, incomingDays: number, today: string): Promise<string> {
		const { data, error } = await c.rpc("bill_stage", {
			p_status: status,
			p_due_date: due,
			p_incoming_days: incomingDays,
			p_today: today,
		});
		expect(error).toBeNull();
		return String(data);
	}

	describe("due_date_for", () => {
		it("keeps the check-in day when the month is long enough", async () => {
			expect(await dueDateFor("2026-03", "2026-01-31")).toBe("2026-03-31");
			expect(await dueDateFor("2026-03", "2026-02-28")).toBe("2026-03-28");
			expect(await dueDateFor("2026-05", "2026-04-30")).toBe("2026-05-30");
		});

		it("clamps a 31st anchor to the short month", async () => {
			expect(await dueDateFor("2026-02", "2026-01-31")).toBe("2026-02-28");
			expect(await dueDateFor("2026-04", "2026-01-31")).toBe("2026-04-30");
			expect(await dueDateFor("2026-06", "2026-01-31")).toBe("2026-06-30");
		});

		it("clamps a 30th anchor only in February", async () => {
			expect(await dueDateFor("2027-02", "2026-04-30")).toBe("2027-02-28");
			expect(await dueDateFor("2027-03", "2026-04-30")).toBe("2027-03-30");
		});

		it("clamps a 29 February anchor only in a non-leap February", async () => {
			expect(await dueDateFor("2028-03", "2028-02-29")).toBe("2028-03-29");
			expect(await dueDateFor("2029-01", "2028-02-29")).toBe("2029-01-29");
			expect(await dueDateFor("2029-02", "2028-02-29")).toBe("2029-02-28");
			// The anchor is not rewritten by the clamp: March is the 29th again.
			expect(await dueDateFor("2029-03", "2028-02-29")).toBe("2029-03-29");
		});

		it("never returns a day in the next month", async () => {
			for (const period of ["2026-02", "2026-04", "2026-09", "2027-02"]) {
				const due = await dueDateFor(period, "2026-01-31");
				expect(due.slice(0, 7)).toBe(period);
			}
		});

		it("rejects a malformed period", async () => {
			const { error } = await c.rpc("due_date_for", { p_period: "2026-13", p_start_date: "2026-01-31" });
			expect(error).not.toBeNull();
		});
	});

	it("still accepts the retired p_due_day argument for older clients", async () => {
		// A bundle built before the due-date change sends p_due_day; PostgREST would
		// answer PGRST202 if no function matched those argument names. The function
		// is reached and fails later, on the room lookup, which is what we assert.
		const { error } = await c.rpc("check_in_contract", {
			p_renter_id: "00000000-0000-0000-0000-000000000001",
			p_room_id: "00000000-0000-0000-0000-000000000002",
			p_start_date: "2026-12-01",
			p_end_date: null,
			p_monthly_rent: 1,
			p_deposit: 0,
			p_due_day: 5,
			p_grace_days: 0,
			p_late_fee_per_period: 0,
		});
		expect(error?.message).toContain("room not found");
	});

	describe("bill_stage", () => {
		const due = "2026-03-28";

		it("is upcoming outside the incoming window", async () => {
			expect(await stage("unpaid", due, 7, "2026-03-01")).toBe("upcoming");
			expect(await stage("unpaid", due, 7, "2026-03-20")).toBe("upcoming");
		});

		it("is incoming for exactly N days before the due date", async () => {
			expect(await stage("unpaid", due, 7, "2026-03-21")).toBe("incoming");
			expect(await stage("unpaid", due, 7, "2026-03-27")).toBe("incoming");
		});

		it("is arrears on the due date and after", async () => {
			expect(await stage("unpaid", due, 7, "2026-03-28")).toBe("arrears");
			expect(await stage("unpaid", due, 7, "2026-04-15")).toBe("arrears");
			expect(await stage("partial", due, 7, "2026-03-29")).toBe("arrears");
		});

		it("treats a zero window as upcoming until the due date", async () => {
			expect(await stage("unpaid", due, 0, "2026-03-27")).toBe("upcoming");
			expect(await stage("unpaid", due, 0, "2026-03-28")).toBe("arrears");
		});

		it("never calls a paid bill late", async () => {
			expect(await stage("paid", "2026-01-05", 7, "2026-06-30")).toBe("paid");
		});
	});
});
