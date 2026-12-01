<script lang="ts">
	import * as Dialog from "$lib/components/ui/dialog";
	import * as Tabs from "$lib/components/ui/tabs";
	import * as Table from "$lib/components/ui/table";
	import { Badge } from "$lib/components/ui/badge/index.js";
	import { Button } from "$lib/components/ui/button/index.js";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import { toast } from "svelte-sonner";
	import { Pencil } from "@lucide/svelte";
	import { getRenterDetail, type RenterDetail } from "$lib/db";
	import { formatIDR, periodLabel } from "$lib/logic/bills";
	import { splitRenterBills } from "$lib/logic/renters";

	/** The list row: enough to title the dialog before the details arrive. */
	interface RenterRow {
		id: string;
		name: string;
		phone: string;
		email: string | null;
		nik: string | null;
		notes: string | null;
	}

	let {
		renter = null,
		onClose,
		onEdit
	}: {
		renter: RenterRow | null;
		onClose: () => void;
		/** Opens the edit form; provided so the Info tab can offer it too. */
		onEdit?: (renter: RenterRow) => void;
	} = $props();

	let tab = $state("summary");
	let detail = $state<RenterDetail | null>(null);
	let loading = $state(false);

	// One read per opened dialog, and only the newest may write: switching
	// renters quickly can finish the first request last.
	let seq = 0;
	$effect(() => {
		const id = renter?.id ?? null;
		if (!id) {
			detail = null;
			loading = false;
			return;
		}
		const mine = ++seq;
		tab = "summary";
		detail = null;
		loading = true;
		void (async () => {
			const { data, error } = await getRenterDetail(id);
			if (mine !== seq) return;
			loading = false;
			if (error) {
				toast.error("Failed to load renter details", { description: error.message });
				return;
			}
			detail = data;
		})();
	});

	const split = $derived(splitRenterBills(detail?.bills ?? [], detail?.current_period ?? ""));
	// A past-due bill of this month lives in the Arrears tab, so the Current tab
	// must say where it went instead of looking empty.
	const currentIsLate = $derived(
		detail
			? detail.bills.some(
					(b) => b.period === detail?.current_period && b.due_stage === "arrears" && Number(b.balance) > 0
				)
			: false
	);

	const shown = (value: string | number | null | undefined) =>
		value === null || value === undefined || value === "" ? "—" : String(value);

	const contractFields = $derived(
		detail?.contract_id
			? [
					{ label: "Room", value: detail.room_name },
					{ label: "Building", value: detail.building_name },
					{ label: "Location", value: detail.location_name },
					{
						label: "Monthly rent",
						value: detail.monthly_rent === null ? null : formatIDR(detail.monthly_rent)
					},
					{ label: "Deposit", value: detail.deposit === null ? null : formatIDR(detail.deposit) },
					{ label: "Due day", value: detail.due_day === null ? null : `Day ${detail.due_day}` },
					{ label: "Start", value: detail.start_date },
					{ label: "End", value: detail.end_date ?? "Open-ended" }
				]
			: []
	);

	const infoFields = $derived([
		{ label: "Name", value: detail?.name ?? renter?.name },
		{ label: "Phone", value: detail?.phone ?? renter?.phone },
		{ label: "Email", value: detail?.email ?? renter?.email },
		{ label: "NIK", value: detail?.nik ?? renter?.nik },
		{ label: "Notes", value: detail?.notes ?? renter?.notes, full: true },
		{ label: "Renter ID", value: detail?.id ?? renter?.id, mono: true, full: true }
	]);

	// A bill's badge: the warning window is the one stage a reader must not miss,
	// so it is the only coloured one; everything else is plain status text.
	const stageBadge = (bill: { status: string; due_stage: string }) =>
		bill.due_stage === "incoming" ? "incoming" : bill.status;
</script>

<Dialog.Root
	open={renter !== null}
	onOpenChange={(open) => {
		if (!open) onClose();
	}}
>
	<Dialog.Content class="sm:max-w-2xl">
		<Dialog.Header>
			<Dialog.Title>{renter?.name ?? "Renter"}</Dialog.Title>
			<Dialog.Description>Renter details</Dialog.Description>
		</Dialog.Header>

		<Tabs.Root bind:value={tab}>
			<Tabs.List class="w-full">
				<Tabs.Trigger value="summary">Summary</Tabs.Trigger>
				<Tabs.Trigger value="info">Info</Tabs.Trigger>
				<Tabs.Trigger value="arrears">
					Arrears
					{#if detail && detail.arrears_count > 0}
						<Badge variant="destructive" class="h-4 px-1 text-[10px] tabular-nums"
							>{detail.arrears_count}</Badge
						>
					{/if}
				</Tabs.Trigger>
				<Tabs.Trigger value="current">Current period</Tabs.Trigger>
			</Tabs.List>

			<Tabs.Content value="summary" class="pt-2">
				{#if loading}
					<div class="space-y-3" aria-busy="true">
						<div class="grid gap-x-6 gap-y-3 sm:grid-cols-2">
							{#each [1, 2, 3, 4] as _}
								<div class="space-y-1">
									<Skeleton class="h-3 w-16" />
									<Skeleton class="h-4 w-24" />
								</div>
							{/each}
						</div>
						<div class="grid grid-cols-3 gap-2">
							{#each [1, 2, 3] as _}
								<Skeleton class="h-14 w-full" />
							{/each}
						</div>
					</div>
				{:else if !detail}
					<p class="py-6 text-center text-sm text-muted-foreground">This renter could not be loaded.</p>
				{:else}
					<div class="space-y-3">
						{#if contractFields.length > 0}
							<div class="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
								{#each contractFields as field (field.label)}
									<div>
										<div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
											{field.label}
										</div>
										<div class="break-words tabular-nums">{shown(field.value)}</div>
									</div>
								{/each}
							</div>
						{:else}
							<p class="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
								No active contract. Past bills still count towards arrears.
							</p>
						{/if}

						<div class="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
							<div class="rounded-lg border px-3 py-2">
								<p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">Arrears</p>
								<p
									class="font-semibold tabular-nums"
									class:text-destructive={detail.arrears_total > 0}
									data-testid="detail-arrears-total">{formatIDR(detail.arrears_total)}</p
								>
							</div>
							<div class="rounded-lg border px-3 py-2">
								<p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
									Current period
								</p>
								<p class="font-semibold tabular-nums">{formatIDR(detail.current_total)}</p>
							</div>
							<div class="rounded-lg border px-3 py-2">
								<p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
									Last payment
								</p>
								<p class="font-semibold tabular-nums">{shown(detail.last_payment_date)}</p>
							</div>
						</div>
					</div>
				{/if}
			</Tabs.Content>

			<Tabs.Content value="info" class="pt-2">
				<div class="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
					{#each infoFields as field (field.label)}
						<div class={field.full ? "sm:col-span-2" : ""}>
							<div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
								{field.label}
							</div>
							<div class="break-words" class:font-mono={field.mono}>{shown(field.value)}</div>
						</div>
					{/each}
				</div>
				{#if onEdit && renter}
					<div class="mt-3">
						<Button variant="outline" size="sm" onclick={() => onEdit(renter)}>
							<Pencil class="h-4 w-4" /> Edit renter
						</Button>
					</div>
				{/if}
			</Tabs.Content>

			<Tabs.Content value="arrears" class="pt-2">
				{#if loading}
					<div class="space-y-2" aria-busy="true">
						{#each [1, 2, 3] as _}
							<Skeleton class="h-6 w-full" />
						{/each}
					</div>
				{:else if split.arrears.length === 0}
					<div
						class="flex h-20 items-center justify-center text-sm text-muted-foreground"
						data-testid="detail-arrears-empty">No arrears</div
					>
				{:else}
					<Table.Root data-testid="detail-arrears-table">
						<Table.Header>
							<Table.Row>
								<Table.Head class="h-9">Period</Table.Head>
								<Table.Head class="h-9">Due</Table.Head>
								<Table.Head class="h-9 text-right">Amount</Table.Head>
								<Table.Head class="h-9 text-right">Paid</Table.Head>
								<Table.Head class="h-9 text-right">Balance</Table.Head>
							</Table.Row>
						</Table.Header>
						<Table.Body>
							{#each split.arrears as bill (bill.id)}
								<Table.Row>
									<Table.Cell class="font-mono tabular-nums">{bill.period}</Table.Cell>
									<Table.Cell class="tabular-nums">{bill.due_date}</Table.Cell>
									<Table.Cell class="text-right tabular-nums">{formatIDR(bill.amount)}</Table.Cell>
									<Table.Cell class="text-right tabular-nums text-muted-foreground"
										>{formatIDR(bill.paid)}</Table.Cell
									>
									<Table.Cell class="text-right font-medium tabular-nums"
										>{formatIDR(bill.balance)}</Table.Cell
									>
								</Table.Row>
							{/each}
						</Table.Body>
					</Table.Root>
					<!-- The total is the server's arrears figure, so it cannot drift from
					     the table column the dialog was opened from. -->
					<div class="flex items-center justify-between border-t px-3 py-1.5 text-sm">
						<span class="text-muted-foreground">
							{split.arrears.length} {split.arrears.length === 1 ? "bill" : "bills"}
						</span>
						<span class="font-semibold tabular-nums text-destructive">{formatIDR(detail?.arrears_total ?? 0)}</span>
					</div>
				{/if}
			</Tabs.Content>

			<Tabs.Content value="current" class="pt-2">
				{#if loading}
					<div class="space-y-2" aria-busy="true">
						{#each [1, 2] as _}
							<Skeleton class="h-6 w-full" />
						{/each}
					</div>
				{:else if !detail}
					<p class="py-6 text-center text-sm text-muted-foreground">This renter could not be loaded.</p>
				{:else if split.current.length === 0}
					<div class="flex h-20 flex-col items-center justify-center gap-1 text-sm text-muted-foreground">
						<p data-testid="detail-current-empty">No bill for {periodLabel(detail.current_period)}</p>
						{#if currentIsLate}
							<p class="text-xs">This month's bill is past due — see Arrears.</p>
						{/if}
					</div>
				{:else}
					<div class="flex items-center justify-between pb-1">
						<p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
							{periodLabel(detail.current_period)}
						</p>
						<p class="text-sm">
							Balance <span class="font-semibold tabular-nums">{formatIDR(detail.current_total)}</span>
						</p>
					</div>
					<Table.Root data-testid="detail-current-table">
						<Table.Header>
							<Table.Row>
								<Table.Head class="h-9">Period</Table.Head>
								<Table.Head class="h-9">Due</Table.Head>
								<Table.Head class="h-9 text-right">Amount</Table.Head>
								<Table.Head class="h-9 text-right">Paid</Table.Head>
								<Table.Head class="h-9 text-right">Balance</Table.Head>
								<Table.Head class="h-9">Status</Table.Head>
							</Table.Row>
						</Table.Header>
						<Table.Body>
							{#each split.current as bill (bill.id)}
								<Table.Row>
									<Table.Cell class="font-mono tabular-nums">{bill.period}</Table.Cell>
									<Table.Cell class="tabular-nums">{bill.due_date}</Table.Cell>
									<Table.Cell class="text-right tabular-nums">{formatIDR(bill.amount)}</Table.Cell>
									<Table.Cell class="text-right tabular-nums text-muted-foreground"
										>{formatIDR(bill.paid)}</Table.Cell
									>
									<Table.Cell class="text-right font-medium tabular-nums"
										>{formatIDR(bill.balance)}</Table.Cell
									>
									<Table.Cell>
										<Badge
											variant={bill.due_stage === "incoming" ? "secondary" : "outline"}
											class="capitalize">{stageBadge(bill)}</Badge
										>
									</Table.Cell>
								</Table.Row>
							{/each}
						</Table.Body>
					</Table.Root>
				{/if}
			</Tabs.Content>
		</Tabs.Root>

		<Dialog.Footer>
			<Button variant="outline" onclick={onClose}>Close</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
