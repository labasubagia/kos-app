<script lang="ts">
	import { onMount } from "svelte";
	import { tenant, refresh } from "$lib/stores/auth.svelte";
	import { updateTenant } from "$lib/db";
	import * as Card from "$lib/components/ui/card";
	import * as Input from "$lib/components/ui/input";
	import * as Label from "$lib/components/ui/label";
	import * as Separator from "$lib/components/ui/separator";
	import { Button } from "$lib/components/ui/button";
	import { toast } from "svelte-sonner";
	import { Save, Loader2 } from "@lucide/svelte";

	const MAX_NAME_LENGTH = 255;
	// Mirrors the tenants.invoice_incoming_days check constraint.
	const MAX_INCOMING_DAYS = 90;

	let formName = $state("");
	let incomingDays = $state(7);
	let saving = $state(false);

	const isOwner = $derived($tenant?.role === "owner");

	function loadSettings() {
		formName = $tenant?.tenantName ?? "";
		incomingDays = $tenant?.invoiceIncomingDays ?? 7;
	}

	onMount(() => {
		if ($tenant?.tenantId) {
			loadSettings();
		}
	});

	async function save() {
		const name = formName.trim();
		if (!name) {
			toast.error("Name required");
			return;
		}
		if (name.length > MAX_NAME_LENGTH) {
			toast.error(`Name too long (max ${MAX_NAME_LENGTH} characters)`);
			return;
		}
		const days = Number(incomingDays);
		if (!Number.isInteger(days) || days < 0 || days > MAX_INCOMING_DAYS) {
			toast.error(`Incoming window must be a whole number between 0 and ${MAX_INCOMING_DAYS}`);
			return;
		}
		if (name === $tenant?.tenantName && days === ($tenant?.invoiceIncomingDays ?? 7)) {
			toast.info("No changes");
			return;
		}
		if (!$tenant?.tenantId) return;

		saving = true;
		try {
			const { error } = await updateTenant($tenant.tenantId, {
				name,
				invoice_incoming_days: days,
			});
			if (error) {
				toast.error(error.message);
				return;
			}
			toast.success("Workspace updated");
			await refresh();
			loadSettings();
		} finally {
			saving = false;
		}
	}
</script>

<svelte:head>
	<title>Settings</title>
</svelte:head>

<div class="mx-auto max-w-2xl space-y-6">
	<div>
		<h1 class="text-3xl font-bold tracking-tight">Settings</h1>
		<p class="text-sm text-muted-foreground">Manage your workspace settings</p>
	</div>

	<Card.Root>
		<Card.Header>
			<Card.Title>Workspace</Card.Title>
			<Card.Description>Workspace name and billing rules</Card.Description>
		</Card.Header>
		<Card.Content class="space-y-4">
			<div class="grid gap-2">
				<Label.Root for="name">Workspace name</Label.Root>
				<Input.Root id="name" bind:value={formName} placeholder="Enter workspace name" disabled={saving || !isOwner} maxlength={MAX_NAME_LENGTH} />
			</div>

			<Separator.Root />

			<div class="grid gap-2">
				<Label.Root for="incoming-days">Incoming window (days)</Label.Root>
				<Input.Root
					id="incoming-days"
					type="number"
					min="0"
					max={MAX_INCOMING_DAYS}
					bind:value={incomingDays}
					disabled={saving || !isOwner}
				/>
				<p class="text-xs text-muted-foreground">
					A bill shows as <span class="font-medium">incoming</span> this many days before its due date. It becomes an
					arrear on the due date itself.
				</p>
			</div>

			{#if isOwner}
				<Button onclick={save} disabled={saving}>
					{#if saving}
						<Loader2 class="mr-2 h-4 w-4 animate-spin" />
						Saving…
					{:else}
						<Save class="mr-2 h-4 w-4" />
						Save changes
					{/if}
				</Button>
			{:else}
				<p class="text-sm text-muted-foreground">Only the owner can change workspace settings.</p>
			{/if}
		</Card.Content>
	</Card.Root>

	{#if isOwner}
		<Card.Root>
			<Card.Header>
				<Card.Title>Danger zone</Card.Title>
				<Card.Description>Irreversible actions</Card.Description>
			</Card.Header>
			<Card.Content>
				<p class="text-sm text-muted-foreground">Additional workspace management options coming soon.</p>
			</Card.Content>
		</Card.Root>
	{/if}
</div>
