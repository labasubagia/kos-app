// Shared Supabase test support for the vitest DB-flow test (tests/) and the
// Playwright e2e suites (e2e/). Pure TS — no vitest/playwright imports.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isoPeriod } from "./dates.ts";
import {
	LOCAL_E2E_EMAIL,
	LOCAL_E2E_PASS,
	LOCAL_SERVICE_ROLE_KEY,
	LOCAL_SUPABASE_ANON_KEY,
	LOCAL_SUPABASE_URL,
} from "./local-env.ts";

// `process.env` wins (CI derives real values from `supabase status`); otherwise
// the local stack's defaults. `.env` is not consulted on purpose — a checkout
// with a hosted `.env` must not silently point e2e at staging.
const pick = (k: string, fallback: string): string => process.env[k] ?? fallback;

export const E2E_EMAIL = pick("E2E_EMAIL", LOCAL_E2E_EMAIL);
export const E2E_PASS = pick("E2E_PASS", LOCAL_E2E_PASS);
export const SUPABASE_URL = pick("PUBLIC_SUPABASE_URL", LOCAL_SUPABASE_URL);
export const SUPABASE_ANON_KEY = pick("PUBLIC_SUPABASE_ANON_KEY", LOCAL_SUPABASE_ANON_KEY);
export const SERVICE_ROLE_KEY = pick("SERVICE_ROLE_KEY", LOCAL_SERVICE_ROLE_KEY);

export function hasCreds(): boolean {
	return !!(E2E_EMAIL && E2E_PASS && SUPABASE_URL && SUPABASE_ANON_KEY);
}

/** Hard-fail in CI when creds are missing; local runs skip instead. */
export function requireCreds(): void {
	if (hasCreds()) return;
	if (process.env.CI) {
		throw new Error("Supabase credentials not set (E2E_EMAIL/E2E_PASS/PUBLIC_SUPABASE_URL/PUBLIC_SUPABASE_ANON_KEY)");
	}
}

/** Authenticated client; throws with the sign-in error. */
export async function dbClient(): Promise<SupabaseClient> {
	const c = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
	const { error } = await c.auth.signInWithPassword({ email: E2E_EMAIL, password: E2E_PASS });
	if (error) throw new Error(`sign in: ${error.message}`);
	return c;
}

/** Generate the current month's bills via RPC (idempotent). */
export async function generateBillsApi(c: SupabaseClient): Promise<void> {
	const period = isoPeriod();
	const { error } = await c.rpc("generate_bills_for_tenant", { p_period: period });
	if (error) throw new Error(`generate_bills_for_tenant: ${error.message}`);
}
