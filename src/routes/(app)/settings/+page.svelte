<script lang="ts">
	import { tenant, refresh } from "$lib/stores/auth.svelte";
	import { getTenantSettings, updateTenant } from "$lib/db";
	import * as Card from "$lib/components/ui/card";
	import * as Input from "$lib/components/ui/input";
	import * as Label from "$lib/components/ui/label";
	import * as Separator from "$lib/components/ui/separator";
	import { Button } from "$lib/components/ui/button";
	import { toast } from "svelte-sonner";
	import { resolve } from "$app/paths";
	import { Save, Loader2 } from "@lucide/svelte";
	import ThemeSwitcher from "$lib/components/theme-switcher.svelte";

	const MAX_NAME_LENGTH = 255;
	// Mirrors the tenants.invoice_incoming_days check constraint.
	const MAX_INCOMING_DAYS = 90;
	const DEFAULT_INCOMING_DAYS = 7;
	const MAX_GRACE_DAYS = 365;

	let formName = $state("");
	let incomingDays = $state<number | null>(DEFAULT_INCOMING_DAYS);
	let graceDays = $state<number | null>(0);
	let lateFee = $state<number | null>(0);
	// What the database currently holds, so a save only sends what changed.
	let savedName = $state("");
	let savedIncomingDays = $state(DEFAULT_INCOMING_DAYS);
	let savedGraceDays = $state(0);
	let savedLateFee = $state(0);
	// False while the incoming-window column is missing (migration not applied
	// yet). The rest of the page keeps working and only the name is written.
	let incomingAvailable = $state(true);
	let saving = $state(false);

	const isOwner = $derived($tenant?.role === "owner");

	async function loadSettings(tenantId: string, tenantName: string) {
		formName = tenantName;
		savedName = tenantName;
		incomingDays = DEFAULT_INCOMING_DAYS;
		savedIncomingDays = DEFAULT_INCOMING_DAYS;
		graceDays = 0;
		lateFee = 0;
		savedGraceDays = 0;
		savedLateFee = 0;
		incomingAvailable = true;

		const { data, error } = await getTenantSettings(tenantId);
		if (error) {
			// The boarding house itself still loads from the membership; a missing
			// settings column must not break the page.
			incomingAvailable = false;
			return;
		}
		const row = data as {
			name: string;
			invoice_incoming_days: number;
			grace_days: number;
			late_fee_per_period: number;
		};
		formName = row.name;
		savedName = row.name;
		incomingDays = row.invoice_incoming_days;
		savedIncomingDays = row.invoice_incoming_days;
		graceDays = row.grace_days;
		lateFee = row.late_fee_per_period;
		savedGraceDays = row.grace_days;
		savedLateFee = row.late_fee_per_period;
	}

	// The tenant context arrives asynchronously (auth init), so load once it is
	// known instead of only on mount.
	let loadedFor = "";
	$effect(() => {
		const id = $tenant?.tenantId;
		const name = $tenant?.tenantName;
		if (!id || !name || id === loadedFor) return;
		loadedFor = id;
		void loadSettings(id, name);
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
		const days = incomingDays;
		// An empty field binds as null; Number(null) is 0, which would silently
		// mean "no incoming window" instead of "not filled in".
		if (incomingAvailable && (days === null || !Number.isInteger(days) || days < 0 || days > MAX_INCOMING_DAYS)) {
			toast.error(`Incoming window must be a whole number between 0 and ${MAX_INCOMING_DAYS}`);
			return;
		}
		if (graceDays === null || !Number.isInteger(graceDays) || graceDays < 0 || graceDays > MAX_GRACE_DAYS) {
			toast.error(`Grace days must be a whole number between 0 and ${MAX_GRACE_DAYS}`);
			return;
		}
		if (lateFee === null || !Number.isFinite(lateFee) || lateFee < 0) {
			toast.error("Late fee must be zero or more");
			return;
		}

		const payload: {
			name?: string;
			invoice_incoming_days?: number;
			grace_days?: number;
			late_fee_per_period?: number;
		} = {};
		if (name !== savedName) payload.name = name;
		if (incomingAvailable && days !== savedIncomingDays) payload.invoice_incoming_days = days as number;
		if (graceDays !== savedGraceDays) payload.grace_days = graceDays;
		if (lateFee !== savedLateFee) payload.late_fee_per_period = lateFee;
		if (Object.keys(payload).length === 0) {
			toast.info("No changes");
			return;
		}
		if (!$tenant?.tenantId) return;

		saving = true;
		try {
			const { error } = await updateTenant($tenant.tenantId, payload);
			if (error) {
				toast.error(error.message);
				return;
			}
			toast.success("Boarding house updated");
			await refresh();
			await loadSettings($tenant.tenantId, payload.name ?? savedName);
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
		<p class="text-sm text-muted-foreground">Manage your boarding house settings</p>
	</div>

	<Card.Root>
		<Card.Header>
			<Card.Title>Boarding house</Card.Title>
			<Card.Description>Boarding house name and billing rules</Card.Description>
		</Card.Header>
		<Card.Content class="space-y-4">
			<div class="grid gap-2">
				<Label.Root for="name">Boarding house name</Label.Root>
				<Input.Root
					id="name"
					bind:value={formName}
					placeholder="Enter boarding house name"
					disabled={saving || !isOwner}
					maxlength={MAX_NAME_LENGTH}
				/>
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
					disabled={saving || !isOwner || !incomingAvailable}
				/>
				{#if incomingAvailable}
					<p class="text-xs text-muted-foreground">
						A bill shows as <span class="font-medium">incoming</span> this many days before its due date. It becomes an arrear
						on the due date itself.
					</p>
				{:else}
					<p class="text-xs text-muted-foreground">
						Not available for this boarding house yet — it appears after the next database update.
					</p>
				{/if}
			</div>

			<Separator.Root />

			<div class="grid grid-cols-2 gap-4">
				<div class="grid gap-2">
					<Label.Root for="grace-days">Grace days</Label.Root>
					<Input.Root
						id="grace-days"
						type="number"
						min="0"
						max={MAX_GRACE_DAYS}
						bind:value={graceDays}
						disabled={saving || !isOwner}
					/>
					<p class="text-xs text-muted-foreground">Days after the due date before a late fee applies.</p>
				</div>
				<div class="grid gap-2">
					<Label.Root for="late-fee">Late fee per period (IDR)</Label.Root>
					<Input.Root
						id="late-fee"
						type="number"
						min="0"
						step="any"
						bind:value={lateFee}
						disabled={saving || !isOwner}
					/>
					<p class="text-xs text-muted-foreground">
						Added to a bill when the previous period is past its grace window.
					</p>
				</div>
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
				<p class="text-sm text-muted-foreground">Only the owner can change boarding house settings.</p>
			{/if}
		</Card.Content>
	</Card.Root>

	{#if isOwner}
		<Card.Root>
			<Card.Header>
				<Card.Title>Members</Card.Title>
				<Card.Description>Invite or remove the admins who share this boarding house</Card.Description>
			</Card.Header>
			<Card.Content>
				<a href={resolve("members")} class="text-sm font-medium text-primary underline-offset-4 hover:underline"
					>Manage members</a
				>
			</Card.Content>
		</Card.Root>
	{/if}

	<!-- Best available to every member and not gated on the owner: the choice is a
	     per-device display preference, stored in localStorage by mode-watcher, so it
	     names this browser rather than the boarding house. -->
	<Card.Root>
		<Card.Header>
			<Card.Title>Appearance</Card.Title>
			<Card.Description>Theme for this browser, on every page of the app</Card.Description>
		</Card.Header>
		<Card.Content class="space-y-3">
			<ThemeSwitcher variant="buttons" />
			<p class="text-xs text-muted-foreground">
				System follows this device's light or dark setting and changes with it.
			</p>
		</Card.Content>
	</Card.Root>
</div>
