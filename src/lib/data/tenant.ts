// Workspace settings (the `tenants` row).
import { supabase } from "$lib/supabase";
import type { TenantUpdate } from "$lib/data/schema";

export interface TenantSettings {
	name: string;
	invoice_incoming_days: number;
	grace_days: number;
	late_fee_per_period: number;
}

// The due day is derived from contracts.start_date in Postgres, so it is not
// part of any write payload here.
export const updateTenant = (tenantId: string, payload: TenantUpdate) =>
	supabase.from("tenants").update(payload).eq("id", tenantId).select().single();

export const getTenantSettings = (tenantId: string) =>
	supabase
		.from("tenants")
		.select("name, invoice_incoming_days, grace_days, late_fee_per_period")
		.eq("id", tenantId)
		.single<TenantSettings>();
