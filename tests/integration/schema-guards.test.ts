// Schema guard inventory against a live Supabase (local Docker stack in CI).
//
// Issue #143: the migrations are a patch history, so a later migration can drop
// a guard without anyone noticing — RLS off on a table, a permissive policy, a
// SECURITY DEFINER function without a membership check, an id-only foreign key.
// `public.schema_guard_report()` (migration 20260101000027) compares the applied
// schema with the reviewed inventory and returns one row per deviation; this
// test fails on the first row and prints all of them.
//
// Needs the service-role key: the report is service_role-only on purpose (it
// reads catalogs and must not be part of the app's API surface). Skipped locally
// when the key is absent, like the other DB-flow suites.
import { describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { E2E_EMAIL, E2E_PASS, SUPABASE_ANON_KEY, SUPABASE_URL, hasCreds } from "../support/db";
import { hasServiceCreds, serviceClient } from "../support/service";

interface GuardDeviation {
	kind: string;
	object: string;
	detail: string;
}

const SKIP = !(hasServiceCreds() && hasCreds());

describe.skipIf(SKIP)("schema guard inventory", () => {
	it("the applied schema matches the reviewed guards", async () => {
		const { data, error } = await serviceClient().rpc("schema_guard_report");
		expect(error, `schema_guard_report: ${error?.message}`).toBeNull();

		const deviations = (data ?? []) as GuardDeviation[];
		const report = deviations
			.map((d) => `  ${d.kind}: ${d.object} — ${d.detail}`)
			.toSorted()
			.join("\n");
		expect(deviations.length, `schema drift:\n${report}`).toBe(0);
	}, 30_000);

	it("the report is not callable by an app role", async () => {
		// If a migration granted EXECUTE to authenticated, the first test would still
		// pass while the report leaked catalog data to every signed-in user.
		const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
		const { error: anonErr } = await client.rpc("schema_guard_report");
		expect(anonErr, "anon must not execute schema_guard_report").not.toBeNull();

		const { error: signInErr } = await client.auth.signInWithPassword({
			email: E2E_EMAIL,
			password: E2E_PASS,
		});
		expect(signInErr, `sign in for the authenticated check: ${signInErr?.message}`).toBeNull();
		const { error: authedErr } = await client.rpc("schema_guard_report");
		expect(authedErr, "authenticated must not execute schema_guard_report").not.toBeNull();
	}, 30_000);
});
