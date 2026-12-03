<script lang="ts">
	import { onMount } from "svelte";
	import { goto } from "$app/navigation";
	import { page } from "$app/state";
	import { createTenant, signUp } from "$lib/data/auth";
	import { safeRedirect } from "$lib/redirect";
	import { resolve } from "$app/paths";
	import { refresh } from "$lib/stores/auth.svelte";
	import * as Card from "$lib/components/ui/card";
	import * as Input from "$lib/components/ui/input";
	import * as Label from "$lib/components/ui/label";
	import { Button } from "$lib/components/ui/button";
	import { toast } from "svelte-sonner";

	// One screen for the account and the boarding house (#181). Before this, a new
	// owner went signup → "Create your workspace" → empty dashboard, and the
	// product called her boarding house a "workspace" on the way through.
	let email = $state("");
	let password = $state("");
	let boardingHouse = $state("");
	let loading = $state(false);

	// `requireAuth` sends signed-out visitors here with ?redirect=. It is an
	// absolute same-site path (base included), so it is not re-prefixed.
	//
	// Read in `onMount`, never at the top level: this app is prerendered (static
	// adapter), and `url.searchParams` is unavailable while rendering on the server.
	let redirectTarget = $state<string | null>(null);
	// `true` once Svelte runs in the browser; see login/+page.svelte — before that a
	// submit is a native form GET and the account is never created.
	let hydrated = $state(false);
	onMount(() => {
		redirectTarget = page.url.searchParams.get("redirect");
		hydrated = true;
	});
	const signInHref = $derived(
		redirectTarget ? `${resolve("login")}?redirect=${encodeURIComponent(redirectTarget)}` : resolve("login"),
	);

	async function signup() {
		if (!email || password.length < 6) {
			toast.error("Valid email and password (≥6 chars) required");
			return;
		}
		if (!boardingHouse.trim()) {
			toast.error("Boarding house name required");
			return;
		}
		loading = true;
		const { data, error } = await signUp(email, password);
		if (error) {
			loading = false;
			toast.error(error.message);
			return;
		}
		// No session means the project confirms emails by link. The account exists
		// but cannot own a boarding house yet, so say so instead of failing later on
		// an empty dashboard.
		if (!data.session) {
			loading = false;
			toast.success("Confirm your email, then sign in to name your boarding house");
			await goto(signInHref);
			return;
		}
		const { error: tenantError } = await createTenant(boardingHouse.trim());
		if (tenantError) {
			loading = false;
			// The account is created and signed in at this point; the boarding house is
			// not. Say which one failed rather than reporting a failed signup.
			toast.error(`Account created, but the boarding house failed: ${tenantError.message}`);
			await goto(resolve("create-tenant"));
			return;
		}
		loading = false;
		await refresh();
		await goto(safeRedirect(redirectTarget, resolve("dashboard")));
	}
</script>

<svelte:head><title>Create account</title></svelte:head>

<div class="flex min-h-screen items-center justify-center p-4">
	<Card.Root class="w-full max-w-sm">
		<Card.Header>
			<Card.Title>Create your account</Card.Title>
			<Card.Description>Name your boarding house and start managing it</Card.Description>
		</Card.Header>
		<Card.Content>
			<form
				data-hydrated={hydrated}
				onsubmit={(e) => {
					e.preventDefault();
					signup();
				}}
				class="space-y-4"
			>
				<div class="space-y-2">
					<Label.Root for="boarding-house">Boarding house name</Label.Root>
					<Input.Root
						id="boarding-house"
						bind:value={boardingHouse}
						placeholder="e.g. Pondok Sejahtera"
						autocomplete="organization"
						required
					/>
				</div>
				<div class="space-y-2">
					<Label.Root for="email">Email</Label.Root>
					<Input.Root id="email" type="email" bind:value={email} autocomplete="email" required />
				</div>
				<div class="space-y-2">
					<Label.Root for="password">Password</Label.Root>
					<Input.Root id="password" type="password" bind:value={password} autocomplete="new-password" required />
				</div>
				<Button type="submit" class="w-full" disabled={loading || !hydrated}>
					{loading ? "Creating…" : "Create account"}
				</Button>
			</form>
		</Card.Content>
		<Card.Footer class="flex-col gap-2">
			<a href={signInHref} class="text-sm text-muted-foreground hover:underline">Already have an account? Sign in</a>
		</Card.Footer>
	</Card.Root>
</div>
