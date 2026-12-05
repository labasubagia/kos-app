<script lang="ts">
	import { goto } from "$app/navigation";
	import { page } from "$app/state";
	import { createTenant as createTenantRpc } from "$lib/data/auth";
	import { safeRedirect } from "$lib/redirect";
	import { resolve } from "$app/paths";
	import { refresh } from "$lib/stores/auth.svelte";
	import { t } from "svelte-i18n";
	import * as Card from "$lib/components/ui/card";
	import * as Input from "$lib/components/ui/input";
	import * as Label from "$lib/components/ui/label";
	import { Button } from "$lib/components/ui/button";
	import { toast } from "svelte-sonner";

	let name = $state("");
	let loading = $state(false);

	async function createTenant() {
		if (!name.trim()) {
			toast.error($t("auth.errors.boardingHouseRequired"));
			return;
		}
		loading = true;
		const { error } = await createTenantRpc(name.trim());
		loading = false;
		if (error) {
			toast.error(error.message);
			return;
		}
		await refresh();
		// Same absolute-path rule as the login page: the saved target already
		// includes the deploy base.
		await goto(safeRedirect(page.url.searchParams.get("redirect"), resolve("dashboard")));
	}
</script>

<div class="flex min-h-screen items-center justify-center p-4">
	<Card.Root class="w-full max-w-sm">
		<Card.Header>
			<Card.Title>{$t("auth.createTenant.title")}</Card.Title>
			<Card.Description>{$t("auth.createTenant.description")}</Card.Description>
		</Card.Header>
		<Card.Content>
			<form
				onsubmit={(e) => {
					e.preventDefault();
					createTenant();
				}}
				class="space-y-4"
			>
				<div class="space-y-2">
					<Label.Root for="name">{$t("auth.boardingHouse")}</Label.Root>
					<Input.Root id="name" bind:value={name} placeholder={$t("auth.boardingHousePlaceholder")} required />
				</div>
				<Button type="submit" class="w-full" disabled={loading}>
					{loading ? $t("auth.createTenant.submitting") : $t("auth.createTenant.submit")}
				</Button>
			</form>
		</Card.Content>
	</Card.Root>
</div>
