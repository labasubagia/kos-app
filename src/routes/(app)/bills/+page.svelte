<script lang="ts">
	import { onMount } from "svelte";
	import { deleteBill, generateBills, listActiveContractOptions, listBillsForMonth } from "$lib/db";
	import * as Table from "$lib/components/ui/table";
import { Skeleton } from "$lib/components/ui/skeleton";
	import * as Select from "$lib/components/ui/select";
	import { Button } from "$lib/components/ui/button";
	import { Badge } from "$lib/components/ui/badge";
	import * as Dialog from "$lib/components/ui/dialog";
	import { Trash2 } from "@lucide/svelte";
	import { toast } from "svelte-sonner";
	import { balanceOf, formatIDR, isWithinStayWindow, periodKey, periodLabel, sortBills, totalPaid } from "$lib/logic/bills";
	import MonthFilter from "$lib/components/month-filter.svelte";

	type Bill = {
		id: string;
		period: string;
		amount: number;
		due_date: string;
		status: "unpaid" | "partial" | "paid";
		payments: { amount: number }[] | null;
		contracts: {
			start_date: string;
			end_date: string | null;
			active: boolean;
			rooms: { name: string };
			renters: { name: string };
		};
	};

	// PostgREST returns to-one embeds as objects (not arrays); accept both shapes.
	type Embed = { name: string } | { name: string }[] | null;
	type ContractOption = {
		id: string;
		start_date: string;
		end_date: string | null;
		renters: Embed;
		rooms: Embed;
	};

	function embedName(value: Embed): string {
		const row = Array.isArray(value) ? value[0] : value;
		return row?.name ?? "";
	}

	const contractLabel = (c: ContractOption) =>
		`${embedName(c.renters) || "Unknown renter"} — ${embedName(c.rooms) || "Unknown room"}`;

	const statusVariant = { unpaid: "destructive", partial: "secondary", paid: "default" } as const;

	let bills = $state<Bill[]>([]);
	let loading = $state(true);
	let generating = $state(false);
	let constBill = $state<Bill | null>(null);
	// Sentinel for "every contract"; an empty bits-ui select value cannot be reselected.
	const ALL_CONTRACTS = "all";
	let genContract = $state<string>(ALL_CONTRACTS);
	let genContracts = $state<{ id: string; label: string }[]>([]);
	let deleting = $state(false);
	// Selected billing period (YYYY-MM); bills exist per month, so no "all" option here.
	let selectedMonth = $state(periodKey(new Date()));

	async function changeMonth() {
		await load();
	}

	// Only the newest response may touch these lists: switching months quickly (or
	// a slow mount fetch) must not overwrite fresher data.
	let billsSeq = 0;

	async function load() {
		const seq = ++billsSeq;
		loading = true;
		try {
			const [{ data }, { data: cs }] = await Promise.all([
				listBillsForMonth(selectedMonth),
				listActiveContractOptions(),
			]);
			if (seq !== billsSeq) return;
			bills = (data ?? []) as Bill[];
			const opts = (cs ?? []) as ContractOption[];
			genContracts = opts.map((c) => ({ id: c.id, label: contractLabel(c) }));
		} finally {
			// The newest load owns the flag, so a superseded response cannot clear it.
			if (seq === billsSeq) loading = false;
		}
	}

	onMount(load);

	const sortedBills = $derived(sortBills(bills));

	const selectedContract = $derived(genContract === ALL_CONTRACTS ? null : genContract);

	async function generate(period: string) {
		const { data: cs } = await listActiveContractOptions();
		const all = (cs ?? []) as ContractOption[];
		const candidates = selectedContract ? all.filter((c) => c.id === selectedContract) : all;
		if (!candidates.some((c) => isWithinStayWindow(period, c.start_date, c.end_date))) {
			toast.error(selectedContract ? `Selected contract does not cover ${period}` : `No active contract covers ${period}`);
			return;
		}
		generating = true;
		const { data, error } = await generateBills({ p_period: period, p_contract_id: selectedContract });
		generating = false;
		if (error) {
			toast.error(error.message);
			return;
		}
		if (data === 0) {
			toast.message("No bills created — month outside contract stay or already billed.");
		} else {
			toast.success(`Generated ${data} bill${data === 1 ? "" : "s"}`);
		}
		await load();
	}

	async function removeBill() {
		if (!constBill) return;
		deleting = true;
		const { error } = await deleteBill(constBill.id);
		deleting = false;
		if (error) {
			toast.error(error.message);
			return;
		}
		toast.success(`Deleted bill for ${constBill.period}`);
		constBill = null;
		await load();
	}
</script>

<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">Bills</h1>
			<p class="text-sm text-muted-foreground">Monthly bills per contract</p>
		</div>
		<div class="flex flex-wrap items-center gap-2 sm:justify-end">
			<MonthFilter bind:value={selectedMonth} allowAll={false} onchange={changeMonth} />
			<Select.Root type="single" bind:value={genContract}>
				<Select.Trigger class="h-10 w-full sm:w-56">
					{selectedContract ? genContracts.find((c) => c.id === selectedContract)?.label ?? "All contracts" : "All contracts"}
				</Select.Trigger>
				<Select.Content>
					<Select.Item value={ALL_CONTRACTS} label="All contracts">All contracts</Select.Item>
					{#each genContracts as gc}
						<Select.Item value={gc.id} label={gc.label}>{gc.label}</Select.Item>
					{/each}
				</Select.Content>
			</Select.Root>
			<Button onclick={() => generate(selectedMonth)} disabled={generating || !selectedMonth}>{generating ? "Generating…" : `Generate ${selectedMonth}${selectedContract ? " for selected" : ""}`}</Button>
		</div>
	</div>

	<div class="rounded-2xl border bg-card">
		{#if loading}
			<Table.Root>
				<Table.Body>
					{#each [1, 2, 3] as _}
						<Table.Row>
							<Table.Cell><Skeleton class="h-4 w-16" /></Table.Cell>
							<Table.Cell><Skeleton class="h-4 w-32" /></Table.Cell>
							<Table.Cell><Skeleton class="h-4 w-24" /></Table.Cell>
							<Table.Cell><Skeleton class="h-4 w-20" /></Table.Cell>
							<Table.Cell class="text-right"><Skeleton class="h-4 w-24" /></Table.Cell>
							<Table.Cell class="text-right"><Skeleton class="h-4 w-24" /></Table.Cell>
							<Table.Cell class="text-right"><Skeleton class="h-4 w-24" /></Table.Cell>
							<Table.Cell><Skeleton class="h-4 w-16" /></Table.Cell>
							<Table.Cell class="text-right"><Skeleton class="h-4 w-16" /></Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		{:else if sortedBills.length === 0}
			<div class="flex flex-col items-center gap-1 p-10 text-center">
				<p class="text-sm font-medium">No bills yet for {periodLabel(selectedMonth)}</p>
				<p class="text-sm text-muted-foreground">Generate bills for this month to get started.</p>
			</div>
		{:else}
			<Table.Root>
				<Table.Header>
					<Table.Row>
						<Table.Head>Period</Table.Head>
						<Table.Head>Renter</Table.Head>
						<Table.Head>Room</Table.Head>
						<Table.Head>Due</Table.Head>
						<Table.Head class="text-right">Amount</Table.Head>
						<Table.Head class="text-right">Paid</Table.Head>
						<Table.Head class="text-right">Balance</Table.Head>
						<Table.Head>Status</Table.Head>
						<Table.Head class="text-right">Actions</Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#each sortedBills as b (b.id)}
						<Table.Row>
							<Table.Cell class="font-mono">{b.period}</Table.Cell>
							<Table.Cell>{b.contracts.renters.name}</Table.Cell>
							<Table.Cell>{b.contracts.rooms.name}</Table.Cell>
							<Table.Cell>{b.due_date}</Table.Cell>
							<Table.Cell class="text-right">{formatIDR(b.amount)}</Table.Cell>
							<Table.Cell class="text-right">{formatIDR(totalPaid(b.payments))}</Table.Cell>
							<Table.Cell class="text-right">{formatIDR(balanceOf(b.amount, b.payments))}</Table.Cell>
							<Table.Cell>
								<Badge variant={statusVariant[b.status]} class="capitalize">{b.status}</Badge>
							</Table.Cell>
							<Table.Cell class="text-right">
								<Button size="sm" variant="ghost" aria-label={`Delete bill ${b.period}`} onclick={() => (constBill = b)}>
									<Trash2 class="h-4 w-4" />
								</Button>
							</Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		{/if}
	</div>

	<Dialog.Root open={constBill !== null} onOpenChange={(o) => { if (!o) constBill = null; }}>
		<Dialog.Content class="sm:max-w-sm">
			<Dialog.Header>
				<Dialog.Title>Delete bill?</Dialog.Title>
				<Dialog.Description>Delete bill for {constBill?.period}? Its payments will also be removed.</Dialog.Description>
			</Dialog.Header>
			<Dialog.Footer>
				<Button variant="outline" onclick={() => (constBill = null)}>Cancel</Button>
				<Button onclick={removeBill} disabled={deleting}>{deleting ? "Deleting…" : "Delete"}</Button>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>
</div>
