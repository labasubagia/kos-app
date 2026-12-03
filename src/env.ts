import { defineEnvVars } from "@sveltejs/kit/env";

export const variables = defineEnvVars({
	PUBLIC_SUPABASE_URL: { public: true },
	PUBLIC_SUPABASE_ANON_KEY: { public: true },
	// Optional: only set when SSR cannot reach the public URL — the compose `app`
	// container uses `http://gateway:8000`. Unset on a host dev server.
	PUBLIC_SUPABASE_INTERNAL_URL: {
		public: true,
		schema: (value) => value || undefined,
		description: "Server-side reachable Supabase URL when it differs from PUBLIC_SUPABASE_URL.",
	},
});
