// Data-access barrel.
//
// Every Supabase call lives in `src/lib/data/<domain>.ts`; pages and components
// import from `$lib/db`, so a page never depends on the table names, the view
// shapes or the client itself — and a domain can be changed (or mocked) in one
// file. Postgres is still the authority: RLS and constraints decide what a write
// is allowed to do, nothing in this layer does.
//
export * from "$lib/data/auth";
export * from "$lib/data/balance";
export * from "$lib/data/bills";
export * from "$lib/data/contracts";
export * from "$lib/data/expenses";
export * from "$lib/data/finance";
export * from "$lib/data/list";
export * from "$lib/data/locations";
export * from "$lib/data/members";
export * from "$lib/data/money";
export * from "$lib/data/overview";
export * from "$lib/data/payments";
export * from "$lib/data/renters";
export * from "$lib/data/rooms";
export * from "$lib/data/schema";
export * from "$lib/data/tenant";
export * from "$lib/data/timeline";
