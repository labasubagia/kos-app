// Authentication and workspace bootstrap.
//
// The login/signup/create-tenant pages go through this module instead of
// importing `$lib/supabase` directly, so the client is created in exactly one
// place and the data boundary holds for anonymous routes too.
import { supabase } from "$lib/supabase";

export const signIn = (email: string, password: string) => supabase.auth.signInWithPassword({ email, password });

export const signUp = (email: string, password: string) => supabase.auth.signUp({ email, password });

/** Bootstrap RPC: creates the tenant and the caller's `owner` membership. */
export const createTenant = (name: string) => supabase.rpc("create_tenant_as_owner", { tenant_name: name });

export const currentUser = () => supabase.auth.getUser();
