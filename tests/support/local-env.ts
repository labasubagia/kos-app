// Credentials for the local e2e stack — the published Supabase local demo pair,
// not secrets: they sign nothing outside the container started by `compose.yaml`,
// and `compose.yaml` carries the same values with `# ggignore`.
//
// Precedence is `process.env` first (CI derives real values from `supabase
// status`), then these defaults. `.env` is deliberately *not* consulted: the
// policy is one environment, so a checkout with a hosted `.env` must not silently
// point the suite at staging. The app container gets the same URL/anon key from
// `compose.yaml`; a host `npm run dev` needs them exported to talk to the stack.
export const LOCAL_SUPABASE_URL = "http://127.0.0.1:54321";

// ggignore: the public Supabase local demo anon key (role `anon`, exp 2032).
export const LOCAL_SUPABASE_ANON_KEY =
	"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0"; // ggignore

// ggignore: the matching demo `service_role` key — same secret, local only.
export const LOCAL_SERVICE_ROLE_KEY =
	"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU"; // ggignore

/** Created by `supabase/local/seed.sql` when the stack comes up. */
export const LOCAL_E2E_EMAIL = "e2e-local@test.dev";
export const LOCAL_E2E_PASS = "e2e-local-pass";
