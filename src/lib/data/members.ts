// Member management: owner-only RPCs and the membership row they manage.
import { supabase } from "$lib/supabase";
import type { RoleType } from "$lib/data/schema";

export interface Member {
	user_id: string;
	email: string;
	role: RoleType;
}

export const listMembers = (tenantId: string) =>
	supabase.rpc("tenant_members", { p_tenant: tenantId }).returns<Member[]>();

export const inviteMember = (email: string) => supabase.rpc("invite_member", { p_email: email });

// The database rejects removing the last owner of a tenant
// (memberships_guard_last_owner), so the UI error is a real guardrail, not the
// only one.
export const removeMember = (userId: string, tenantId: string) =>
	supabase.from("memberships").delete().eq("user_id", userId).eq("tenant_id", tenantId);
