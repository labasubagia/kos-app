<script lang="ts">
	import { onMount } from "svelte";
	import { deleteBill, generateBills, listActiveContractOptions, listBillsPage, listPlacementOptions, listRenters } from "$lib/db";
	import * as Table from "$lib/components/ui/table";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import { Label } from "$lib/components/ui/label/index.js";
	import { FilterCombobox } from "$lib/components/ui/combobox/index.js";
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
	import { formatIDR, isWithinStayWindow, periodKey, periodLabel } from "$lib/logic/bills";
	import MonthFilter from "$lib/components/month-filter.svelte";
	import { type SortState } from "$lib/sorting";
	import SortMenu from "$lib/components/ui/sort-menu.svelte";
	import TablePagination from "$lib/components/ui/table-pagination.svelte";
	import { DEFAULT_PAGE_SIZE, clampPage } from "$lib/list-query";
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
		paid: number;
		balance: number;
		renter_name: string;
		room_name: string;
		building_name: string;
		location_name: string;
	};

	type Placement = {
		id: string;
		name: string;
		building_id: string;
		building_name: string;
		location_name: string;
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
	let total = $state(0);
	let page = $state(1);
	let pageSize = $state(DEFAULT_PAGE_SIZE);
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

	// Filter options come from their own queries, so they stay complete no matter
	// which page of bills is loaded.
	let placements = $state<Placement[]>([]);
	let renterOptions = $state<{ id: string; name: string }[]>([]);

	// Filter state
	type SortKey = "period" | "renter" | "location" | "building" | "room" | "amount" | "paid" | "balance" | "status";
	let filterRenter = $state("");
	let filterLocation = $state("");
	let filterBuilding = $state("");
	let filterRoom = $state("");
	let filterStatus = $state("");
	let sorts = $state<SortState<SortKey>[]>([]);

	function hasActiveFilters() {
		return (
			filterRenter !== "" ||
			filterLocation !== "" ||
			filterBuilding !== "" ||
			filterRoom !== "" ||
			filterStatus !== ""
		);
	}

	function clearFilters() {
		filterRenter = "";
		filterLocation = "";
		filterBuilding = "";
		filterRoom = "";
		filterStatus = "";
	}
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
	];

	// Derived filter options
	const renterNames = $derived(renterOptions.map((r) => r.name).toSorted());
	const billLocations = $derived([...new Set(placements.map((p) => p.location_name))].toSorted());
	const billBuildings = $derived(
		[
			...new Set(
				placements
					.filter((p) => !filterLocation || p.location_name === filterLocation)
					.map((p) => p.building_name)
			)
		].toSorted()
	);
	const billRooms = $derived(
		[
			...new Set(
				placements
					.filter(
						(p) =>
							(!filterLocation || p.location_name === filterLocation) &&
							(!filterBuilding || p.building_name === filterBuilding)
					)
					.map((p) => p.name)
			)
		].toSorted()
	);
	const billStatuses = ["unpaid", "partial", "paid"] as const;

	// A parent filter can remove a child's option. Clear the stale child so the
	// trigger never reads "All ..." while an invisible value still narrows the list.
	$effect(() => {
		if (filterBuilding && !billBuildings.includes(filterBuilding)) {
			filterBuilding = "";
			filterRoom = "";
		} else if (filterRoom && !billRooms.includes(filterRoom)) {
			filterRoom = "";
		}
	});

	const query = $derived({
		page,
		pageSize,
		period: selectedMonth,
		renter: filterRenter,
		location: filterLocation,
		building: filterBuilding,
		room: filterRoom,
		status: filterStatus,
		sorts
	});

	// Only the newest response may touch these lists: switching months quickly (or
	// a slow query) must not overwrite fresher data.
	let billsSeq = 0;

	async function loadList(next: typeof query) {
		const seq = ++billsSeq;
		try {
			const { data, count, error } = await listBillsPage({
				period: next.period,
				renter: next.renter,
				location: next.location,
				building: next.building,
				room: next.room,
				status: next.status,
				sorts: next.sorts,
				page: next.page,
				pageSize: next.pageSize
			});
			if (seq !== billsSeq) return;
			if (error) {
				toast.error("Failed to load bills", { description: error.message });
				return;
			}
			bills = (data ?? []) as Bill[];
			total = count ?? 0;
			if (bills.length === 0 && total > 0 && next.page > 1) {
				page = clampPage(next.page, total, next.pageSize);
			}
		} finally {
			if (seq === billsSeq) loading = false;
		}
	}

	async function loadOptions() {
		const [{ data: cs }, { data: p }, { data: rn }] = await Promise.all([
			listActiveContractOptions(),
			listPlacementOptions(),
			listRenters()
		]);
		const opts = (cs ?? []) as ContractOption[];
		genContracts = opts.map((c) => ({ id: c.id, label: contractLabel(c) }));
		placements = (p ?? []) as unknown as Placement[];
		renterOptions = (rn ?? []) as { id: string; name: string }[];
	}

	$effect(() => {
		void loadList(query);
	});

	// A filter or sort change starts again from the first page.
	const filterSignature = $derived(
		JSON.stringify([selectedMonth, filterRenter, filterLocation, filterBuilding, filterRoom, filterStatus, sorts])
	);
	let lastSignature = "";
	$effect(() => {
		if (filterSignature === lastSignature) return;
		lastSignature = filterSignature;
		// Only the filter/sort inputs are read here, so paging never re-triggers this.
		page = 1;
	});

	onMount(loadOptions);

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
		await loadList(query);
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
		await loadList(query);
	}
</script>

<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">Bills</h1>
			<p class="text-sm text-muted-foreground">Monthly bills per contract</p>
		</div>
	</div>

	<!-- Toolbar: filters + sort on the left, generation controls on the right -->
	<div class="flex flex-wrap items-center justify-between gap-2">
		<div class="flex flex-wrap items-center gap-2">
			<Popover>
				<PopoverTrigger>
					{#snippet child({ props })}
						<Button variant="outline" size="sm" {...props} class="gap-2">
							<Filter class="h-4 w-4" />
							Filter
							{#if hasActiveFilters()}
								<Badge variant="secondary" class="ml-1 h-5 px-1.5 text-xs">
									{(filterRenter?1:0)+(filterLocation?1:0)+(filterBuilding?1:0)+(filterRoom?1:0)+(filterStatus?1:0)}
								</Badge>
							{/if}
						</Button>
					{/snippet}
				</PopoverTrigger>
				<PopoverContent class="w-80 p-4" side="bottom" align="end">
					<div class="space-y-4">
						<div>
							<Label class="text-sm font-medium">Renter</Label>
							<FilterCombobox bind:value={filterRenter} items={[{value: "", label: "All renters"}, ...renterNames.map(n => ({value: n, label: n}))]} placeholder="All renters" />
						</div>
						<div>
							<Label class="text-sm font-medium">Location</Label>
							<FilterCombobox bind:value={filterLocation} items={[{value: "", label: "All locations"}, ...billLocations.map(l => ({value: l, label: l}))]} placeholder="All locations" />
						</div>
						<div>
							<Label class="text-sm font-medium">Building</Label>
							<FilterCombobox bind:value={filterBuilding} items={[{value: "", label: "All buildings"}, ...billBuildings.map(b => ({value: b, label: b}))]} placeholder="All buildings" />
						</div>
						<div>
							<Label class="text-sm font-medium">Room</Label>
							<FilterCombobox bind:value={filterRoom} items={[{value: "", label: "All rooms"}, ...billRooms.map(r => ({value: r, label: r}))]} placeholder="All rooms" />
						</div>
						<div>
							<Label class="text-sm font-medium">Status</Label>
							<FilterCombobox bind:value={filterStatus} items={[{value: "", label: "All statuses"}, ...billStatuses.map(s => ({value: s, label: s}))]} placeholder="All statuses" />
						</div>
					</div>
					<div class="mt-4 border-t pt-3">
						<button
							type="button"
							class="text-destructive flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-sm hover:bg-destructive/10"
							onclick={clearFilters}
						>
							<span>Clear all filters</span>
							<X class="h-3.5 w-3.5" />
						</button>
					</div>
				</PopoverContent>
			</Popover>

			<SortMenu bind:sorts={sorts} options={SORT_OPTIONS} />
		</div>

		<div class="flex flex-wrap items-center gap-2">
			<MonthFilter bind:value={selectedMonth} allowAll={false} onchange={() => (page = 1)} class="h-8" />
			<Select
				type="single"
				bind:value={genContract}
				items={[{ value: ALL_CONTRACTS, label: "All contracts" }, ...genContracts.map((c) => ({ value: c.id, label: c.label }))]}
			>
				<SelectTrigger size="sm" class="w-full sm:w-56">
					<SelectValue placeholder="All contracts" />
				</SelectTrigger>
				<SelectContent>
					<SelectItem value={ALL_CONTRACTS} label="All contracts">All contracts</SelectItem>
					{#each genContracts as c (c.id)}
						<SelectItem value={c.id} label={c.label}>{c.label}</SelectItem>
					{/each}
				</SelectContent>
			</Select>
			<Button size="sm" onclick={() => generate(selectedMonth)} disabled={generating || !selectedMonth}>{generating ? "Generating…" : `Generate ${selectedMonth}${selectedContract ? " for selected" : ""}`}</Button>
		</div>
	</div>

	<div class="rounded-2xl border bg-card">
		{#if loading}
			<Table.Root>
				<Table.Body>
					{#each [1, 2, 3] as _}
						<Table.Row>
							<Table.Cell class="px-1.5"><Skeleton class="h-4 w-14" /></Table.Cell>
							<Table.Cell class="px-1.5"><Skeleton class="h-4 w-20" /></Table.Cell>
							<Table.Cell class="hidden px-1.5 xl:table-cell"><Skeleton class="h-4 w-16" /></Table.Cell>
							<Table.Cell class="hidden px-1.5 xl:table-cell"><Skeleton class="h-4 w-16" /></Table.Cell>
							<Table.Cell class="px-1.5"><Skeleton class="h-4 w-12" /></Table.Cell>
							<Table.Cell class="px-1.5"><Skeleton class="h-4 w-20" /></Table.Cell>
							<Table.Cell class="px-1.5 text-right"><Skeleton class="ml-auto h-4 w-20" /></Table.Cell>
							<Table.Cell class="hidden px-1.5 text-right xl:table-cell"><Skeleton class="ml-auto h-4 w-20" /></Table.Cell>
							<Table.Cell class="px-1.5 text-right"><Skeleton class="ml-auto h-4 w-20" /></Table.Cell>
							<Table.Cell class="px-1.5"><Skeleton class="h-4 w-14" /></Table.Cell>
							<Table.Cell class="px-1 text-right"><Skeleton class="ml-auto h-4 w-8" /></Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		{:else if total === 0 && hasActiveFilters()}
			<div class="flex flex-col items-center gap-1 p-10 text-center">
				<p class="text-sm font-medium">No bills match your filters</p>
				<p class="text-sm text-muted-foreground">Try adjusting or clearing the filters.</p>
				<Button variant="outline" size="sm" class="mt-2" onclick={clearFilters}>
					<X class="h-4 w-4 mr-2" /> Clear filters
				</Button>
			</div>
		{:else if total === 0}
			<div class="flex flex-col items-center gap-1 p-10 text-center">
				<p class="text-sm font-medium">No bills yet for {periodLabel(selectedMonth)}</p>
				<p class="text-sm text-muted-foreground">Generate bills for this month to get started.</p>
			</div>
		{:else}
			<Table.Root class="table-fixed">
				<Table.Header>
					<Table.Row>
						<Table.Head class="w-20 px-1.5">Period</Table.Head>
						<Table.Head class="w-24 px-1.5">Renter</Table.Head>
						<Table.Head class="hidden w-18 px-1.5 xl:table-cell">Location</Table.Head>
						<Table.Head class="hidden w-18 px-1.5 xl:table-cell">Building</Table.Head>
						<Table.Head class="w-16 px-1.5">Room</Table.Head>
						<Table.Head class="w-24 px-1.5">Due</Table.Head>
						<Table.Head class="w-28 px-1.5 text-right">Amount</Table.Head>
						<Table.Head class="hidden w-28 px-1.5 text-right xl:table-cell">Paid</Table.Head>
						<Table.Head class="w-28 px-1.5 text-right">Balance</Table.Head>
						<Table.Head class="w-20 px-1.5">Status</Table.Head>
						<Table.Head class="w-14 px-1 text-right">Actions</Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#each bills as b (b.id)}
						<Table.Row>
							<Table.Cell class="px-1.5 font-mono">{b.period}</Table.Cell>
							<Table.Cell class="truncate px-1.5" title={b.renter_name}>{b.renter_name}</Table.Cell>
							<Table.Cell class="hidden truncate px-1.5 xl:table-cell" title={b.location_name || "-"}>{b.location_name || "-"}</Table.Cell>
							<Table.Cell class="hidden truncate px-1.5 xl:table-cell" title={b.building_name || "-"}>{b.building_name || "-"}</Table.Cell>
							<Table.Cell class="truncate px-1.5" title={b.room_name}>{b.room_name}</Table.Cell>
							<Table.Cell class="px-1.5">{b.due_date}</Table.Cell>
							<Table.Cell class="px-1.5 text-right">{formatIDR(b.amount)}</Table.Cell>
							<Table.Cell class="hidden px-1.5 text-right xl:table-cell">{formatIDR(b.paid)}</Table.Cell>
							<Table.Cell class="px-1.5 text-right">{formatIDR(b.balance)}</Table.Cell>
							<Table.Cell class="px-1.5">
								<Badge variant={statusVariant[b.status]} class="capitalize">{b.status}</Badge>
							</Table.Cell>
							<Table.Cell class="px-1 text-right">
								<Button size="sm" variant="ghost" aria-label={`Delete bill ${b.period}`} onclick={() => (constBill = b)}>
									<Trash2 class="h-4 w-4" />
								</Button>
							</Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		{/if}
		{#if !loading && total > 0}
			<TablePagination bind:page bind:pageSize {total} />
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
