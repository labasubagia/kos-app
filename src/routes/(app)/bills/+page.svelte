<script lang="ts">
	import { onMount } from "svelte";
	import { deleteBill, generateBills, listActiveContractOptions, listBillsForMonth } from "$lib/db";
	import * as Table from "$lib/components/ui/table";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import { Label } from "$lib/components/ui/label/index.js";
	import {
		Select,
		SelectContent,
		SelectItem,
		SelectTrigger,
		SelectValue
	} from "$lib/components/ui/select/index.js";
	import { Button } from "$lib/components/ui/button/index.js";
	import { Badge } from "$lib/components/ui/badge/index.js";
	import * as Dialog from "$lib/components/ui/dialog";
	import { Trash2 } from "@lucide/svelte";
	import { toast } from "svelte-sonner";
	import { balanceOf, formatIDR, isWithinStayWindow, periodKey, periodLabel, sortBills, totalPaid } from "$lib/logic/bills";
	import MonthFilter from "$lib/components/month-filter.svelte";
	import { makeComparator, type SortState } from "$lib/sorting";
	import SortMenu from "$lib/components/ui/sort-menu.svelte";
	import {
		Popover,
		PopoverContent,
		PopoverTrigger
	} from "$lib/components/ui/popover/index.js";
	import { Filter, X } from "@lucide/svelte";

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
			rooms: { name: string; buildings: { name: string; locations: { name: string } } };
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

	// Filter state
	type SortKey = "period" | "renter" | "location" | "building" | "room" | "amount" | "paid" | "balance" | "status";
	let filterRenter = $state("");
	let filterLocation = $state("");
	let filterBuilding = $state("");
	let filterRoom = $state("");
	let filterStatus = $state("");
	let sorts = $state<SortState<SortKey>[]>([]);

	// Sort options
	const SORT_OPTIONS: { key: SortKey; label: string }[] = [
		{ key: "period", label: "Period" },
		{ key: "renter", label: "Renter" },
		{ key: "location", label: "Location" },
		{ key: "building", label: "Building" },
		{ key: "room", label: "Room" },
		{ key: "amount", label: "Amount" },
		{ key: "paid", label: "Paid" },
		{ key: "balance", label: "Balance" },
		{ key: "status", label: "Status" }
	]

	// Derived filter options
	const renterNames = $derived([...new Set(bills.map((b) => b.contracts.renters.name))].toSorted());
	const billLocations = $derived([...new Set(bills.map((b) => b.contracts.rooms.buildings?.locations?.name).filter((v): v is string => !!v))].toSorted());
	const billBuildings = $derived([...new Set(bills.filter((b) => !filterLocation || b.contracts.rooms.buildings?.locations?.name === filterLocation).map((b) => b.contracts.rooms.buildings?.name).filter((v): v is string => !!v))].toSorted());
	const billRooms = $derived([...new Set(bills.filter((b) => (!filterLocation || b.contracts.rooms.buildings?.locations?.name === filterLocation) && (!filterBuilding || b.contracts.rooms.buildings?.name === filterBuilding)).map((b) => b.contracts.rooms.name))].toSorted());
	const billStatuses = $derived([...new Set(bills.map((b) => b.status))].toSorted());

	// Filtered + sorted bills
	function sortValue(b: Bill, key: SortKey): string | number {
		switch (key) {
			case "period": return b.period;
			case "renter": return b.contracts.renters.name;
			case "location": return b.contracts.rooms.buildings?.locations?.name ?? "";
			case "building": return b.contracts.rooms.buildings?.name ?? "";
			case "room": return b.contracts.rooms.name;
			case "amount": return b.amount;
			case "paid": return totalPaid(b.payments);
			case "balance": return balanceOf(b.amount, b.payments);
			case "status": return b.status;
		}
	}

	const visibleBills = $derived(
		bills
			.filter((b) => {
				if (filterRenter && b.contracts.renters.name !== filterRenter) return false;
				if (filterLocation && b.contracts.rooms.buildings?.locations?.name !== filterLocation) return false;
				if (filterBuilding && b.contracts.rooms.buildings?.name !== filterBuilding) return false;
				if (filterRoom && b.contracts.rooms.name !== filterRoom) return false;
				if (filterStatus && b.status !== filterStatus) return false;
				return true;
			})
			.toSorted(sorts.length ? makeComparator(sorts, sortValue) : (a, b) => a.due_date.localeCompare(b.due_date))
	);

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
			<Popover>
				<PopoverTrigger>
					{#snippet child({ props })}
						<Button variant="outline" {...props}><Filter class="h-4 w-4 mr-1" /> Filter</Button>
					{/snippet}
				</PopoverTrigger>
				<PopoverContent class="w-80 p-4" side="bottom" align="end">
					<div class="space-y-4">
						<div>
							<Label for="bill-filter-renter" class="text-sm font-medium">Renter</Label>
							<Select type="single" bind:value={filterRenter} items={[{value: "", label: "All renters"}, ...renterNames.map(n => ({value: n, label: n}))]}>
								<SelectTrigger id="bill-filter-renter" class="w-full"><SelectValue placeholder="All renters" /></SelectTrigger>
							</Select>
						</div>
						<div>
							<Label for="bill-filter-location" class="text-sm font-medium">Location</Label>
							<Select type="single" bind:value={filterLocation} items={[{value: "", label: "All locations"}, ...billLocations.map(l => ({value: l, label: l}))]}>
								<SelectTrigger id="bill-filter-location" class="w-full"><SelectValue placeholder="All locations" /></SelectTrigger>
							</Select>
						</div>
						<div>
							<Label for="bill-filter-building" class="text-sm font-medium">Building</Label>
							<Select type="single" bind:value={filterBuilding} items={[{value: "", label: "All buildings"}, ...billBuildings.map(b => ({value: b, label: b}))]}>
								<SelectTrigger id="bill-filter-building" class="w-full"><SelectValue placeholder="All buildings" /></SelectTrigger>
							</Select>
						</div>
						<div>
							<Label for="bill-filter-room" class="text-sm font-medium">Room</Label>
							<Select type="single" bind:value={filterRoom} items={[{value: "", label: "All rooms"}, ...billRooms.map(r => ({value: r, label: r}))]}>
								<SelectTrigger id="bill-filter-room" class="w-full"><SelectValue placeholder="All rooms" /></SelectTrigger>
							</Select>
						</div>
						<div>
							<Label for="bill-filter-status" class="text-sm font-medium">Status</Label>
							<Select type="single" bind:value={filterStatus} items={[{value: "", label: "All statuses"}, ...billStatuses.map(s => ({value: s, label: s}))]}>
								<SelectTrigger id="bill-filter-status" class="w-full"><SelectValue placeholder="All statuses" /></SelectTrigger>
							</Select>
						</div>
						{#if filterRenter || filterLocation || filterBuilding || filterRoom || filterStatus}
							<Button variant="ghost" size="sm" class="w-full" onclick={() => { filterRenter = ""; filterLocation = ""; filterBuilding = ""; filterRoom = ""; filterStatus = ""; }}>
								<X class="h-4 w-4 mr-2" /> Clear all filters
							</Button>
						{/if}
					</div>
				</PopoverContent>
			</Popover>
			<SortMenu bind:sorts={sorts} options={SORT_OPTIONS} />
			<Select type="single" bind:value={genContract} items={[{value: ALL_CONTRACTS, label: "All contracts"}, ...genContracts.map(c => ({value: c.id, label: c.label}))]}>
				<SelectTrigger class="h-10 w-full sm:w-56">
					<SelectValue placeholder="All contracts" />
				</SelectTrigger>
			</Select>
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
							<Table.Cell><Skeleton class="h-4 w-24" /></Table.Cell>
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
		{:else if visibleBills.length === 0}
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
						<Table.Head>Location</Table.Head>
						<Table.Head>Building</Table.Head>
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
					{#each visibleBills as b (b.id)}
						<Table.Row>
							<Table.Cell class="font-mono">{b.period}</Table.Cell>
							<Table.Cell>{b.contracts.renters.name}</Table.Cell>
							<Table.Cell>{b.contracts.rooms.buildings?.locations?.name ?? "-"}</Table.Cell>
							<Table.Cell>{b.contracts.rooms.buildings?.name ?? "-"}</Table.Cell>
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
