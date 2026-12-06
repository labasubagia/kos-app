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
	import { t } from "svelte-i18n";
	import ThemeSwitcher from "$lib/components/theme-switcher.svelte";
	import LanguageSwitcher from "$lib/components/language-switcher.svelte";
	import { MAX_GRACE_DAYS, MAX_INCOMING_DAYS, MAX_NAME_LENGTH } from "$lib/logic/limits";

	// MAX_INCOMING_DAYS mirrors the tenants.invoice_incoming_days check constraint.
	const DEFAULT_INCOMING_DAYS = 7;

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
			toast.error($t("common.nameRequired"));
			return;
		}
		if (name.length > MAX_NAME_LENGTH) {
			toast.error($t("settings.errors.nameTooLong", { values: { max: MAX_NAME_LENGTH } }));
			return;
		}
		const days = incomingDays;
		// An empty field binds as null; Number(null) is 0, which would silently
		// mean "no incoming window" instead of "not filled in".
		if (incomingAvailable && (days === null || !Number.isInteger(days) || days < 0 || days > MAX_INCOMING_DAYS)) {
			toast.error($t("settings.errors.incomingWindow", { values: { max: MAX_INCOMING_DAYS } }));
			return;
		}
		if (graceDays === null || !Number.isInteger(graceDays) || graceDays < 0 || graceDays > MAX_GRACE_DAYS) {
			toast.error($t("settings.errors.graceDays", { values: { max: MAX_GRACE_DAYS } }));
			return;
		}
		if (lateFee === null || !Number.isFinite(lateFee) || lateFee < 0) {
			toast.error($t("settings.errors.lateFee"));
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
			toast.info($t("common.noChanges"));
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
			toast.success($t("settings.errors.updated"));
			await refresh();
			await loadSettings($tenant.tenantId, payload.name ?? savedName);
		} finally {
			saving = false;
		}
	}
</script>

<svelte:head>
	<title>{$t("settings.title")}</title>
</svelte:head>

<div class="mx-auto max-w-2xl space-y-6">
	<div>
		<h1 class="text-3xl font-bold tracking-tight">{$t("settings.title")}</h1>
		<p class="text-sm text-muted-foreground">{$t("settings.subtitle")}</p>
	</div>

	<Card.Root>
		<Card.Header>
			<Card.Title>{$t("settings.boardingHouse.title")}</Card.Title>
			<Card.Description>{$t("settings.boardingHouse.description")}</Card.Description>
		</Card.Header>
		<Card.Content class="space-y-4">
			<div class="grid gap-2">
				<Label.Root for="name">{$t("settings.boardingHouse.name")}</Label.Root>
				<Input.Root
					id="name"
					bind:value={formName}
					placeholder={$t("settings.boardingHouse.namePlaceholder")}
					disabled={saving || !isOwner}
					maxlength={MAX_NAME_LENGTH}
				/>
			</div>

			<Separator.Root />

			<div class="grid gap-2">
				<Label.Root for="incoming-days">{$t("settings.incoming.label")}</Label.Root>
				<Input.Root
					id="incoming-days"
					type="number"
					min="0"
					max={MAX_INCOMING_DAYS}
					bind:value={incomingDays}
					disabled={saving || !isOwner || !incomingAvailable}
				/>
				{#if incomingAvailable}
					<p class="text-xs text-muted-foreground">{$t("settings.incoming.note")}</p>
				{:else}
					<p class="text-xs text-muted-foreground">{$t("settings.incoming.unavailable")}</p>
				{/if}
			</div>

			<Separator.Root />

			<div class="grid grid-cols-2 gap-4">
				<div class="grid content-start gap-2">
					<Label.Root for="grace-days">{$t("settings.grace.label")}</Label.Root>
					<Input.Root
						id="grace-days"
						type="number"
						min="0"
						max={MAX_GRACE_DAYS}
						bind:value={graceDays}
						disabled={saving || !isOwner}
					/>
					<p class="text-xs text-muted-foreground">{$t("settings.grace.note")}</p>
				</div>
				<div class="grid content-start gap-2">
					<Label.Root for="late-fee">{$t("settings.lateFee.label")}</Label.Root>
					<Input.Root
						id="late-fee"
						type="number"
						min="0"
						step="any"
						bind:value={lateFee}
						disabled={saving || !isOwner}
					/>
					<p class="text-xs text-muted-foreground">{$t("settings.lateFee.note")}</p>
				</div>
			</div>

			{#if isOwner}
				<Button onclick={save} disabled={saving}>
					{#if saving}
						<Loader2 class="mr-2 h-4 w-4 animate-spin" />
						{$t("common.saving")}
					{:else}
						<Save class="mr-2 h-4 w-4" />
						{$t("common.saveChanges")}
					{/if}
				</Button>
			{:else}
				<p class="text-sm text-muted-foreground">{$t("settings.ownerOnly")}</p>
			{/if}
		</Card.Content>
	</Card.Root>

	{#if isOwner}
		<Card.Root>
			<Card.Header>
				<Card.Title>{$t("settings.members.title")}</Card.Title>
				<Card.Description>{$t("settings.members.description")}</Card.Description>
			</Card.Header>
			<Card.Content>
				<a href={resolve("members")} class="text-sm font-medium text-primary underline-offset-4 hover:underline"
					>{$t("settings.members.manage")}</a
				>
			</Card.Content>
		</Card.Root>
	{/if}

	<!-- Available to every member, not just the owner: both choices are per-device
	     display preferences, stored in localStorage by mode-watcher and the i18n
	     module, so they describe this browser rather than the boarding house. -->
	<Card.Root>
		<Card.Header>
			<Card.Title>{$t("settings.appearance.title")}</Card.Title>
			<Card.Description>{$t("settings.appearance.description")}</Card.Description>
		</Card.Header>
		<Card.Content class="space-y-3">
			<div class="grid gap-2">
				<p class="text-sm font-medium">{$t("language.label")}</p>
				<LanguageSwitcher variant="buttons" />
				<p class="text-xs text-muted-foreground">{$t("language.description")}</p>
			</div>
			<div class="grid gap-2">
				<p class="text-sm font-medium">{$t("theme.label")}</p>
				<ThemeSwitcher variant="buttons" />
				<p class="text-xs text-muted-foreground">{$t("settings.appearance.systemNote")}</p>
			</div>
		</Card.Content>
	</Card.Root>
</div>
