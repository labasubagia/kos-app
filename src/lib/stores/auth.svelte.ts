import { goto } from "$app/navigation";
import { resolve } from "$app/paths";
import { get, writable } from "svelte/store";
import { supabase } from "$lib/supabase";
import type { User } from "@supabase/supabase-js";

const browser = typeof window !== "undefined";

export interface TenantCtx {
	tenantId: string;
	tenantName: string;
	role: "owner" | "admin";
}

export type AuthStatus = "loading" | "unauthenticated" | "no-tenant" | "ready";

export const user = writable<User | null>(null);
export const tenant = writable<TenantCtx | null>(null);
export const status = writable<AuthStatus>("loading");
// The business day in the workspace's zone, straight from the database
// (`business_today()` = Asia/Jakarta). It is loaded once after auth, before the
// app shell renders, so no page derives a civil date from the browser clock
// (#224). A null value is a failed load, not "today": the layout shows a retry.
export const businessToday = writable<string | null>(null);

async function loadBusinessToday(): Promise<void> {
	const { data, error } = await supabase.rpc("business_today");
	businessToday.set(!error && typeof data === "string" ? data : null);
}

async function loadTenant(uid: string): Promise<void> {
	// Deliberately only columns that exist in every deployed schema: this load
	// decides whether the app is usable, so a column added by a not-yet-applied
	// migration must not be able to send everyone to /create-tenant.
	const { data } = await supabase
		.from("memberships")
		.select("tenant_id, role, tenants!inner(name)")
		.eq("user_id", uid)
		.maybeSingle();

	if (data) {
		const t = data as unknown as {
			tenant_id: string;
			role: "owner" | "admin";
			tenants: { name: string };
		};
		tenant.set({ tenantId: t.tenant_id, tenantName: t.tenants.name, role: t.role });
		// Before `ready`, so a page never mounts with a browser-derived month.
		await loadBusinessToday();
		status.set("ready");
	} else {
		tenant.set(null);
		businessToday.set(null);
		status.set("no-tenant");
	}
}

export async function refresh(): Promise<void> {
	status.set("loading");
	const { data } = await supabase.auth.getUser();
	user.set(data.user);
	if (!data.user) {
		tenant.set(null);
		businessToday.set(null);
		status.set("unauthenticated");
		return;
	}
	await loadTenant(data.user.id);
}

export async function init(): Promise<void> {
	if (!browser) return;
	supabase.auth.onAuthStateChange((_event, session) => {
		if (session?.user) {
			user.set(session.user);
			void loadTenant(session.user.id);
		} else {
			user.set(null);
			tenant.set(null);
			businessToday.set(null);
			status.set("unauthenticated");
		}
	});
	await refresh();
}

export async function signOut(): Promise<void> {
	await supabase.auth.signOut();
	user.set(null);
	tenant.set(null);
	businessToday.set(null);
	status.set("unauthenticated");
	await goto(resolve("login"));
}

export async function requireAuth(target: string): Promise<boolean> {
	if (!browser) return false;
	if (get(status) === "loading") {
		await refresh();
	}
	if (get(status) === "unauthenticated") {
		// The signed-out landing is the screen that creates the account and the
		// boarding house in one submit (#181); it links to sign-in for anyone who
		// already has one.
		await goto(resolve("signup") + "?redirect=" + encodeURIComponent(target));
		return false;
	}
	if (get(status) === "no-tenant") {
		await goto(resolve("create-tenant") + "?redirect=" + encodeURIComponent(target));
		return false;
	}
	return true;
}
if (browser) void init();
