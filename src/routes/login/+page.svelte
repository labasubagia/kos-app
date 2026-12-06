<script lang="ts">
	import { onMount } from "svelte";
	import { goto } from "$app/navigation";
	import { page } from "$app/state";
	import { resolve } from "$app/paths";
	import { signIn } from "$lib/data/auth";
	import { t } from "svelte-i18n";
	import { safeRedirect } from "$lib/redirect";
	import { refresh, tenant } from "$lib/stores/auth.svelte";
	import * as Card from "$lib/components/ui/card";
	import * as Input from "$lib/components/ui/input";
	import * as Label from "$lib/components/ui/label";
	import { Button } from "$lib/components/ui/button";
	import { toast } from "svelte-sonner";

	let email = $state("");
	let password = $state("");
	let loading = $state(false);
	// Carried into the signup link so a visitor who changes their mind keeps the page
	// they were trying to reach. Read in `onMount`: the app is prerendered, where
	// `url.searchParams` is not available.
	let redirectTarget = $state<string | null>(null);
	// `true` once Svelte runs in the browser. Until then the submit button is
	// disabled: before hydration the `onsubmit` handler does not exist, so the click
	// is a native form GET to `/login?` — a page reload that can never sign in, and
	// one e2e run used to fall into it and time out "neither dashboard nor toast".
	let hydrated = $state(false);
	onMount(() => {
		redirectTarget = page.url.searchParams.get("redirect");
		hydrated = true;
	});

	async function login() {
		if (!email || !password) {
			toast.error($t("auth.errors.credentialsRequired"));
			return;
		}
		loading = true;
		const { error } = await signIn(email, password);
		loading = false;
		if (error) {
			toast.error(error.message);
			return;
		}
		await refresh();
		// `requireAuth` sends unauthenticated visitors here with ?redirect=; returning
		// to the page they asked for is the whole point of that parameter. The value
		// is an absolute same-site path (base included), so it is not re-prefixed.
		await goto(
			$tenant ? safeRedirect(page.url.searchParams.get("redirect"), resolve("dashboard")) : resolve("create-tenant"),
		);
	}
</script>

<div class="flex min-h-screen items-center justify-center p-4">
	<Card.Root class="w-full max-w-sm">
		<Card.Header>
			<Card.Title>{$t("auth.signIn.title")}</Card.Title>
			<Card.Description>{$t("auth.signIn.description")}</Card.Description>
		</Card.Header>
		<Card.Content>
			<form
				data-hydrated={hydrated}
				onsubmit={(e) => {
					e.preventDefault();
					login();
				}}
				class="space-y-4"
			>
				<div class="space-y-2">
					<Label.Root for="email">{$t("auth.email")}</Label.Root>
					<Input.Root id="email" type="email" bind:value={email} autocomplete="email" required />
				</div>
				<div class="space-y-2">
					<Label.Root for="password">{$t("auth.password")}</Label.Root>
					<Input.Root id="password" type="password" bind:value={password} autocomplete="current-password" required />
				</div>
				<Button type="submit" class="w-full" disabled={loading || !hydrated}>
					{loading ? $t("auth.signIn.submitting") : $t("auth.signIn.submit")}
				</Button>
			</form>
		</Card.Content>
		<Card.Footer class="flex-col gap-2">
			<p class="text-muted-foreground text-xs">{$t("auth.signIn.newHere")}</p>
			<!-- An anchor, not a Button inside one: a button nested in a link is two
			     interactive controls in one, which is invalid and gives a screen reader
			     two targets for one action. Styled to the same weight as "Sign in". -->
			<a
				href={redirectTarget
					? `${resolve("signup")}?redirect=${encodeURIComponent(redirectTarget)}`
					: resolve("signup")}
				class="border-input hover:bg-muted inline-flex h-10 w-full items-center justify-center border px-3 text-sm font-medium transition-colors"
			>
				{$t("auth.signIn.createAccount")}
			</a>
		</Card.Footer>
	</Card.Root>
</div>
