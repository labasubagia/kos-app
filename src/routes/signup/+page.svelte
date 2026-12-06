<script lang="ts">
	import { onMount } from "svelte";
	import { goto } from "$app/navigation";
	import { page } from "$app/state";
	import { createTenant, signUp } from "$lib/data/auth";
	import { t } from "svelte-i18n";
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
			toast.error($t("auth.errors.invalidCredentials"));
			return;
		}
		if (!boardingHouse.trim()) {
			toast.error($t("auth.errors.boardingHouseRequired"));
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
			toast.success($t("auth.errors.confirmEmail"));
			await goto(signInHref);
			return;
		}
		const { error: tenantError } = await createTenant(boardingHouse.trim());
		if (tenantError) {
			loading = false;
			// The account is created and signed in at this point; the boarding house is
			// not. Say which one failed rather than reporting a failed signup.
			toast.error($t("auth.errors.tenantFailed", { values: { message: tenantError.message } }));
			await goto(resolve("create-tenant"));
			return;
		}
		loading = false;
		await refresh();
		await goto(safeRedirect(redirectTarget, resolve("dashboard")));
	}
</script>

<svelte:head><title>{$t("auth.signUp.pageTitle")}</title></svelte:head>

<div class="flex min-h-screen items-center justify-center p-4">
	<Card.Root class="w-full max-w-sm">
		<Card.Header>
			<Card.Title>{$t("auth.signUp.title")}</Card.Title>
			<Card.Description>{$t("auth.signUp.description")}</Card.Description>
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
					<Label.Root for="boarding-house">{$t("auth.boardingHouse")}</Label.Root>
					<Input.Root
						id="boarding-house"
						bind:value={boardingHouse}
						placeholder={$t("auth.boardingHousePlaceholder")}
						autocomplete="organization"
						required
					/>
				</div>
				<div class="space-y-2">
					<Label.Root for="email">{$t("auth.email")}</Label.Root>
					<Input.Root id="email" type="email" bind:value={email} autocomplete="email" required />
				</div>
				<div class="space-y-2">
					<Label.Root for="password">{$t("auth.password")}</Label.Root>
					<Input.Root id="password" type="password" bind:value={password} autocomplete="new-password" required />
				</div>
				<Button type="submit" class="w-full" disabled={loading || !hydrated}>
					{loading ? $t("auth.signUp.submitting") : $t("auth.signUp.submit")}
				</Button>
			</form>
		</Card.Content>
		<Card.Footer class="flex-col gap-2">
			<a href={signInHref} class="text-sm text-muted-foreground hover:underline">{$t("auth.signUp.haveAccount")}</a>
		</Card.Footer>
	</Card.Root>
</div>
