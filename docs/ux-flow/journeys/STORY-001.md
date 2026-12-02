# STORY-001 — Owner creates a workspace on her first visit

Evidence: `src/routes/+layout.svelte`, `login/+page.svelte`, `signup/+page.svelte`, `create-tenant/+page.svelte`, `(app)/+page.svelte`, `src/lib/stores/auth.svelte.ts`. All findings `code` unless marked.

## Friction Scorecard

| Metric | Value |
|--------|-------|
| Steps (actual / ideal) | 6 screens-and-submits / 4 |
| Needless decisions | 1 (which of "Sign in" vs "Create account" applies — the first screen offers no guidance) |
| Re-entry | 1 (email typed again nowhere, but the workspace name had to be invented once with no suggestion or skip) |
| Needless confirmations | 0 |
| Dead ends | 1 (empty dashboard after step 6) |
| Hesitations | 3 |

Hesitations, in order:
1. **Landing.** The app root shows "Redirecting…" and immediately bounces to `/login` (`(app)/+page.svelte` navigates to `dashboard` or `create-tenant`, but a signed-out visitor passes `requireAuth` first). A first-time visitor sees a login form for an app they have not joined, with no marketing copy, no "what is this", no product name beyond the sidebar that is not rendered yet.
2. **"Create account" placement.** It exists, but only as a link under the form; the primary button is "Sign in". A new user's first decision is "am I supposed to sign in?".
3. **"Workspace" as a word.** The create-tenant screen says "Create your workspace" and the field placeholder is `e.g. Pondok Sejahtera`. The PRD persona is a boarding-house owner; "workspace" is SaaS jargon that this persona has never met. Same word in the sidebar ("owner workspace") and Settings ("Manage your workspace settings").

## Take-away Pass

Per screen:

- **`/` (redirect)**: nothing to remove — it renders only "Redirecting…". It is a flash, not a screen.
- **`/login`**: the "Email"/"Password" pair is the minimum. The "Create account" link is load-bearing (it is the only way forward for a new user) yet is styled as an afterthought. Nothing removable; something should be *promoted*.
- **`/signup`**: one email, one password. Nothing removable. No password-confirmation field (good), but also no rules shown before submit, so the Supabase error is the first feedback.
- **`/create-tenant`**: exactly one field, one button. Correct shape, wrong leverage: **it asks for the thing it could infer.** For one owner, one boarding house, the workspace name is usually the same as the app's only tenant, and the field is `required`.
- **Empty `/dashboard`**: no onboarding affordance. The screen shows zeros and a sidebar. Ideally the first visit offers "Add your first location", because the next real step (STORY-007) is 2 sidebar clicks and 3 forms away.

## The Simpler Version

1. Land on a single screen with a real headline ("Manage your boarding house") and one form: email, password, boarding-house name. Button: "Start".
2. On submit: create the auth user, the tenant and the owner membership in one Edge Function call, then land on the dashboard.
3. On the dashboard, replace the zero-filled cards with one primary action: "Add your first location" (which opens the STORY-007 flow inline).

Concrete changes:
- **Merge `/create-tenant` into `/signup`** (one screen, three fields) — removes a whole page and the "workspace" concept for the first-time user.
- **Make the signup screen the landing page for signed-out visitors** at `/`, keeping `/login` reachable for returning users via a link — removes the "Redirecting…" flash and the "which form am I?" decision.
- **Put the create-account link at the same visual weight as "Sign in"** on `/login` (two buttons, not one button and a link).
- **Rename "workspace" to "boarding house"** in the first-run copy (leave the internal term alone).
- **Give the empty dashboard one primary action** instead of four zero cards.

## Clarity Issues

- "Redirecting…" is the first string a new user ever sees.
- "Workspace" (`create-tenant`, sidebar footer, Settings) is a term from the vendor's world, not the owner's.
- No password rules before submit; the Supabase error string is shown raw.
- No hint anywhere that a password reset does not exist (STORY-004), so a user who mistypes their email at signup has no recovery path.

Verdict: **convoluted** (6 vs 4 steps, 2+ heuristics failing on the first-run screens: step economy, shortest path to value, one concept one name).
