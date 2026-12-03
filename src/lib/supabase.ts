import { createClient } from "@supabase/supabase-js";
import { PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_ANON_KEY, PUBLIC_SUPABASE_INTERNAL_URL } from "$app/env/public";

if (!PUBLIC_SUPABASE_URL || !PUBLIC_SUPABASE_ANON_KEY) {
	throw new Error("Missing Supabase env vars: PUBLIC_SUPABASE_URL / PUBLIC_SUPABASE_ANON_KEY");
}

/**
 * The URL the browser and the server use to reach Supabase.
 *
 * They are not always the same address: in `compose.yaml` the app runs in a
 * container, where the browser's `127.0.0.1:54321` is the app container itself
 * (nothing listening), while the gateway is reachable as `gateway:8000`. SSR with
 * the public URL therefore failed every query and the shell never rendered —
 * `ECONNREFUSED` on 127.0.0.1:54321, 200 on gateway:8000.
 *
 * `PUBLIC_SUPABASE_INTERNAL_URL` is optional: on a host-run `npm run dev` it is
 * unset (or equals the public URL) and nothing changes.
 */
export function resolveSupabaseUrl(
	isServer: boolean,
	publicUrl: string | undefined,
	internalUrl: string | undefined,
): string {
	if (isServer && internalUrl) return internalUrl;
	return publicUrl ?? "";
}

export const supabase = createClient(
	resolveSupabaseUrl(typeof window === "undefined", PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_INTERNAL_URL),
	PUBLIC_SUPABASE_ANON_KEY,
);
