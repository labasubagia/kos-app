<script lang="ts">
	import { onMount } from "svelte";
	import {
		listBillPeriodOptions,
		listContractsWithOpenBills,
		listPaymentsPage,
		listPlacementOptions,
		listRenters,
		recordPayment,
		type ContractBillRow,
		type PaymentMethod
	} from "$lib/db";
	import { Printer, Receipt, Filter, X, Info } from "@lucide/svelte";
	import { tenant } from "$lib/stores/auth.svelte.ts";
	import { Separator } from "$lib/components/ui/separator";
	import DatePicker from "$lib/components/date-picker.svelte";
	import * as Table from "$lib/components/ui/table";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import * as Dialog from "$lib/components/ui/dialog";
	import * as Input from "$lib/components/ui/input";
	import { Label } from "$lib/components/ui/label/index.js";
	import { FieldCombobox, FilterCombobox } from "$lib/components/ui/combobox/index.js";
	import ContractInfoCard from "$lib/components/contract-info-card.svelte";
	import MonthFilter from "$lib/components/month-filter.svelte";
	import {
		Select,
		SelectContent,
		SelectItem,
		SelectTrigger,
		SelectValue
	} from "$lib/components/ui/select/index.js";
	import { Button } from "$lib/components/ui/button/index.js";
	import { Badge } from "$lib/components/ui/badge/index.js";
	import { toast } from "svelte-sonner";
	import { formatIDR, periodKey, periodLabel } from "$lib/logic/bills";
	import { contractOutstanding, payableBills, type ContractOutstanding } from "$lib/logic/payments";
	import { type SortState } from "$lib/sorting";
	import SortMenu from "$lib/components/ui/sort-menu.svelte";
	import TablePagination from "$lib/components/ui/table-pagination.svelte";
	import { DEFAULT_PAGE_SIZE, clampPage } from "$lib/list-query";
	import ColumnMenu from "$lib/components/ui/column-menu.svelte";
	import RecordDetail from "$lib/components/ui/record-detail.svelte";
	import {
		Popover,
		PopoverContent,
		PopoverTrigger
	} from "$lib/components/ui/popover/index.js";

	type Payment = {
		id: string;
		date: string;
		amount: number;
		method: "cash" | "transfer";
		notes: string | null;
		bill_period: string;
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

	// Contracts come from the list view (flat names) plus their open bill balances,
	// newest period first so the payment picker can address one period.
	type ContractOption = {
		id: string;
		renter_name: string;
		room_name: string;
		building_name: string;
		location_name: string;
		monthly_rent: number;
		start_date: string;
		end_date: string | null;
		bills: ContractBillRow[];
		outstanding: ContractOutstanding;
	};

	// The billing period a bill belongs to is a calendar month in the owner's
	// timezone, so one value serves the whole page.
	const currentPeriod = periodKey(new Date());

	let payments = $state<Payment[]>([]);
	let contracts = $state<ContractOption[]>([]);
	let total = $state(0);
	let page = $state(1);
	let pageSize = $state(DEFAULT_PAGE_SIZE);
	let loading = $state(true);
	// Defaults to the current month; "" means show all months.
	let month = $state(periodKey(new Date()));

	// Filter options come from their own queries, so they stay complete no matter
	// which page of payments is loaded.
	let placements = $state<Placement[]>([]);
	let renterOptions = $state<{ id: string; name: string }[]>([]);
	let periodOptions = $state<string[]>([]);

	// Filter state
	type SortKey = "date" | "renter" | "location" | "building" | "room" | "period" | "method" | "amount";
	let filterRenter = $state("");
	let filterLocation = $state("");
	let filterBuilding = $state("");
	let filterRoom = $state("");
	let filterPeriod = $state("");
	let filterMethod = $state("");
	let sorts = $state<SortState<SortKey>[]>([]);

	function hasActiveFilters() {
		return (
			month !== "" ||
			filterRenter !== "" ||
			filterLocation !== "" ||
			filterBuilding !== "" ||
			filterRoom !== "" ||
			filterPeriod !== "" ||
			filterMethod !== ""
		);
	}

	function clearFilters() {
		filterRenter = "";
		filterLocation = "";
		filterBuilding = "";
		filterRoom = "";
		filterPeriod = "";
		filterMethod = "";
		month = "";
	}
	const idr = formatIDR;
	// Sort options
	const SORT_OPTIONS: { key: SortKey; label: string }[] = [
		{ key: "date", label: "Date" },
		{ key: "renter", label: "Renter" },
		{ key: "location", label: "Location" },
		{ key: "building", label: "Building" },
		{ key: "room", label: "Room" },
		{ key: "period", label: "Period" },
		{ key: "method", label: "Method" },
		{ key: "amount", label: "Amount" },
	];
	const PAYMENT_METHODS = ["cash", "transfer"] as const;

	// ---- column visibility + detail ----
	const COLUMNS = [
		{ key: "date", label: "Date", locked: true },
		{ key: "renter", label: "Renter" },
		{ key: "room", label: "Room" },
		{ key: "period", label: "Period" },
		{ key: "method", label: "Method" },
		{ key: "amount", label: "Amount" }
	];
	let visible = $state<Record<string, boolean>>({
		date: true,
		renter: true,
		room: true,
		period: true,
		method: true,
		amount: true
	});
	let detail = $state<Payment | null>(null);
	const detailFields = (p: Payment) => [
		{ label: "Date", value: p.date },
		{ label: "Renter", value: p.renter_name },
		{ label: "Location", value: p.location_name },
		{ label: "Building", value: p.building_name },
		{ label: "Room", value: p.room_name },
		{ label: "Bill period", value: p.bill_period, mono: true },
		{ label: "Method", value: p.method },
		{ label: "Amount", value: idr(p.amount) },
		{ label: "Notes", value: p.notes, full: true },
		{ label: "Receipt #", value: p.id.slice(-6).toUpperCase(), mono: true, full: true }
	];
	// Data columns still shown, plus the always-visible actions column.
	const columnCount = $derived(1 + COLUMNS.filter((c) => visible[c.key] !== false).length);

	// Derived filter options
	const renterNames = $derived(renterOptions.map((r) => r.name).toSorted());
	const paymentLocations = $derived([...new Set(placements.map((p) => p.location_name))].toSorted());
	const paymentBuildings = $derived(
		[
			...new Set(
				placements
					.filter((p) => !filterLocation || p.location_name === filterLocation)
					.map((p) => p.building_name)
			)
		].toSorted()
	);
	const paymentRooms = $derived(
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
	const paymentPeriods = $derived(periodOptions);
	const paymentMethods = $derived([...PAYMENT_METHODS]);

	// A parent filter can remove a child's option. Clear the stale child so the
	// trigger never reads "All ..." while an invisible value still narrows the list.
	$effect(() => {
		if (filterBuilding && !paymentBuildings.includes(filterBuilding)) {
			filterBuilding = "";
			filterRoom = "";
		} else if (filterRoom && !paymentRooms.includes(filterRoom)) {
			filterRoom = "";
		}
	});

	const query = $derived({
		page,
		pageSize,
		month,
		renter: filterRenter,
		location: filterLocation,
		building: filterBuilding,
		room: filterRoom,
		period: filterPeriod,
		method: filterMethod,
		sorts
	});

	// Only the newest response may touch these lists: switching months quickly (or
	// a slow query) must not overwrite fresher data.
	let paymentsSeq = 0;

	async function loadList(next: typeof query) {
		const seq = ++paymentsSeq;
		try {
			const p = await listPaymentsPage({
				month: next.month,
				renter: next.renter,
				location: next.location,
				building: next.building,
				room: next.room,
				period: next.period,
				method: next.method,
				sorts: next.sorts,
				page: next.page,
				pageSize: next.pageSize
			});
			if (seq !== paymentsSeq) return;
			if (p.error) {
				toast.error("Failed to load payments", { description: p.error.message });
				return;
			}
			payments = (p.data ?? []) as Payment[];
			total = p.count ?? 0;
			if (payments.length === 0 && total > 0 && next.page > 1) {
				page = clampPage(next.page, total, next.pageSize);
			}
		} finally {
			if (seq === paymentsSeq) loading = false;
		}
	}

	async function loadOptions() {
		const [c, p, rn, pr] = await Promise.all([
			listContractsWithOpenBills(),
			listPlacementOptions(),
			listRenters(),
			listBillPeriodOptions()
		]);
		const rows = (c.data ?? []) as unknown as {
			id: string;
			renter_name: string;
			room_name: string;
			building_name: string;
			location_name: string;
			monthly_rent: number;
			start_date: string;
			end_date: string | null;
			bills: ContractBillRow[];
		}[];
		const opts = rows
			.map((co) => ({
				id: co.id,
				renter_name: co.renter_name,
				room_name: co.room_name,
				building_name: co.building_name,
				location_name: co.location_name,
				monthly_rent: Number(co.monthly_rent),
				start_date: co.start_date,
				end_date: co.end_date,
				bills: payableBills(co.bills ?? []),
				outstanding: contractOutstanding(co.bills ?? [], currentPeriod),
			}))
			.filter((o) => o.outstanding.total > 0)
			.toSorted((a, b) => a.renter_name.localeCompare(b.renter_name));
		contracts = opts;
		placements = (p.data ?? []) as unknown as Placement[];
		renterOptions = (rn.data ?? []) as { id: string; name: string }[];
		periodOptions = [...new Set(((pr.data ?? []) as { period: string }[]).map((row) => row.period))];
	}

	$effect(() => {
		void loadList(query);
	});

	// A filter or sort change starts again from the first page.
	const filterSignature = $derived(
		JSON.stringify([month, filterRenter, filterLocation, filterBuilding, filterRoom, filterPeriod, filterMethod, sorts])
	);
	let lastSignature = "";
	$effect(() => {
		if (filterSignature === lastSignature) return;
		lastSignature = filterSignature;
		// Only the filter/sort inputs are read here, so paging never re-triggers this.
		page = 1;
	});

	onMount(loadOptions);

	// ---- record payment dialog ----
	// FIFO is a value of its own: an empty string reads as "nothing selected" to
	// the select, which would leave the trigger blank instead of showing the
	// default option.
	const FIFO = "fifo";
	let openPay = $state(false);
	let payContract = $state("");
	// FIFO applies the payment to the oldest bills; a bill id pays that period only.
	let payBillId = $state<string>(FIFO);
	let payAmount = $state<number | null>(null);
	let payMethod = $state<PaymentMethod>("cash");
	let payDate = $state("");
	let payNotes = $state("");
	let payBusy = $state(false);
	const paySelected = $derived(contracts.find((c) => c.id === payContract) ?? null);
	const payBills = $derived(paySelected?.bills ?? []);
	const payBill = $derived(payBillId === FIFO ? null : (payBills.find((b) => b.id === payBillId) ?? null));
	const payPeriodItems = $derived([
		{ value: FIFO, label: "Oldest first (FIFO)" },
		...payBills.map((b) => ({
			value: b.id,
			label: [b.period, b.due_date ? `due ${b.due_date}` : "", idr(b.balance), b.due_stage === "incoming" ? "incoming" : ""]
				.filter(Boolean)
				.join(" · ")
		}))
	]);

	// A payment above the chosen period's balance is explained before the RPC is
	// called. Only the chosen period is blocked here: the FIFO default keeps the
	// RPC's own cumulative guard (and its message) as the single source of truth.
	const payBlockedReason = $derived.by(() => {
		if (!payBill) return "";
		const amount = Number(payAmount ?? 0);
		if (!(amount > 0)) return "";
		return amount > payBill.balance
			? `Amount exceeds the ${idr(payBill.balance)} balance of ${payBill.period}.`
			: "";
	});

	// Changing the contract invalidates the period choice; changing the period
	// keeps the typed amount (only its validation follows the chosen bill).
	let lastPayContract = "";
	$effect(() => {
		if (payContract === lastPayContract) return;
		lastPayContract = payContract;
		payBillId = FIFO;
	});

	function openRecord() {
		payContract = "";
		payBillId = FIFO;
		payAmount = null;
		payMethod = "cash";
		payDate = "";
		payNotes = "";
		openPay = true;
	}

	async function submitPayment() {
		if (!payContract || !payAmount) {
			toast.error("Contract and amount are required");
			return;
		}
		if (!(Number(payAmount) > 0)) {
			toast.error("Amount must be greater than zero");
			return;
		}
		if (payBlockedReason) {
			toast.error(payBlockedReason);
			return;
		}
		payBusy = true;
		const { error } = await recordPayment({
			p_contract_id: payContract,
			p_amount: Number(payAmount),
			p_method: payMethod,
			p_date: payDate || undefined,
			p_notes: payNotes || null,
			p_bill_id: payBill?.id ?? null,
		});
		payBusy = false;
		if (error) {
			toast.error(error.message);
			return;
		}
		toast.success("Payment recorded");
		openPay = false;
		await Promise.all([loadList(query), loadOptions()]);
	}
	let receiptPayment = $state<Payment | null>(null);

	function openReceipt(p: Payment) {
		receiptPayment = p;
	}
</script>

<div class="space-y-6 print:hidden">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">Payments</h1>
			<p class="text-sm text-muted-foreground">Record payments — one period directly, or the oldest bills first</p>
		</div>
	</div>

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
									{(month?1:0)+(filterRenter?1:0)+(filterLocation?1:0)+(filterBuilding?1:0)+(filterRoom?1:0)+(filterPeriod?1:0)+(filterMethod?1:0)}
								</Badge>
							{/if}
						</Button>
					{/snippet}
				</PopoverTrigger>
				<PopoverContent class="w-80 p-4" side="bottom" align="end">
					<div class="space-y-4">
						<div>
							<Label class="text-sm font-medium">Month</Label>
							<MonthFilter bind:value={month} onchange={() => (page = 1)} class="w-full" />
						</div>
						<div>
							<Label class="text-sm font-medium">Renter</Label>
							<FilterCombobox bind:value={filterRenter} items={[{value: "", label: "All renters"}, ...renterNames.map(n => ({value: n, label: n}))]} placeholder="All renters" />
						</div>
						<div>
							<Label class="text-sm font-medium">Location</Label>
							<FilterCombobox bind:value={filterLocation} items={[{value: "", label: "All locations"}, ...paymentLocations.map(l => ({value: l, label: l}))]} placeholder="All locations" />
						</div>
						<div>
							<Label class="text-sm font-medium">Building</Label>
							<FilterCombobox bind:value={filterBuilding} items={[{value: "", label: "All buildings"}, ...paymentBuildings.map(b => ({value: b, label: b}))]} placeholder="All buildings" />
						</div>
						<div>
							<Label class="text-sm font-medium">Room</Label>
							<FilterCombobox bind:value={filterRoom} items={[{value: "", label: "All rooms"}, ...paymentRooms.map(r => ({value: r, label: r}))]} placeholder="All rooms" />
						</div>
						<div>
							<Label class="text-sm font-medium">Period</Label>
							<FilterCombobox bind:value={filterPeriod} items={[{value: "", label: "All periods"}, ...paymentPeriods.map(p => ({value: p, label: p}))]} placeholder="All periods" />
						</div>
						<div>
							<Label class="text-sm font-medium">Method</Label>
							<FilterCombobox bind:value={filterMethod} items={[{value: "", label: "All methods"}, ...paymentMethods.map(m => ({value: m, label: m === "cash" ? "Cash" : "Transfer"}))]} placeholder="All methods" />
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
			<ColumnMenu bind:visible options={COLUMNS} storageKey="kos.columns.payments" />
		</div>

		<Button size="sm" onclick={openRecord} disabled={contracts.length === 0}>Record payment</Button>
	</div>

	<div class="rounded-2xl border bg-card">
		{#if loading}
			<Table.Root>
				<Table.Body>
					{#each [1, 2, 3] as _}
						<Table.Row>
							{#each COLUMNS.filter((c) => visible[c.key] !== false) as col (col.key)}
								<Table.Cell class={col.key === "amount" ? "text-right" : ""}>
									<Skeleton class="ml-auto h-4 w-20" />
								</Table.Cell>
							{/each}
							<Table.Cell class="w-24 text-right"><Skeleton class="ml-auto h-4 w-14" /></Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		{:else}
			<Table.Root>
				<Table.Header>
					<Table.Row>
						{#if visible.date !== false}<Table.Head>Date</Table.Head>{/if}
						{#if visible.renter !== false}<Table.Head>Renter</Table.Head>{/if}
						{#if visible.room !== false}<Table.Head>Room</Table.Head>{/if}
						{#if visible.period !== false}<Table.Head>Period</Table.Head>{/if}
						{#if visible.method !== false}<Table.Head>Method</Table.Head>{/if}
						{#if visible.amount !== false}<Table.Head class="text-right">Amount</Table.Head>{/if}
						<Table.Head class="w-24 text-right">Actions</Table.Head>
					</Table.Row>
				</Table.Header>
					<Table.Body>
						{#if total === 0 && hasActiveFilters()}
							<Table.Row>
								<Table.Cell colspan={columnCount} class="h-24 text-center text-muted-foreground">
									<p class="text-sm font-medium text-foreground">No payments match your filters</p>
									<p class="text-sm">Try adjusting or clearing the filters.</p>
									<Button variant="outline" size="sm" class="mt-2" onclick={clearFilters}>
										<X class="h-4 w-4 mr-2" /> Clear filters
									</Button>
								</Table.Cell>
							</Table.Row>
						{:else if total === 0}
							<Table.Row>
								<Table.Cell colspan={columnCount} class="h-24 text-center text-muted-foreground">
									<p class="text-sm font-medium text-foreground">No payments in {periodLabel(month)}</p>
									<p class="text-sm">
										{month ? "Pick another month or show all months." : "Record a payment to see it here."}
									</p>
								</Table.Cell>
							</Table.Row>
						{:else}
							{#each payments as pm (pm.id)}
								<Table.Row>
									{#if visible.date !== false}<Table.Cell>{pm.date}</Table.Cell>{/if}
									{#if visible.renter !== false}<Table.Cell>{pm.renter_name}</Table.Cell>{/if}
									{#if visible.room !== false}<Table.Cell>{pm.room_name}</Table.Cell>{/if}
									{#if visible.period !== false}<Table.Cell class="font-mono">{pm.bill_period}</Table.Cell>{/if}
									{#if visible.method !== false}<Table.Cell class="capitalize">{pm.method}</Table.Cell>{/if}
									{#if visible.amount !== false}<Table.Cell class="text-right">{idr(pm.amount)}</Table.Cell>{/if}
									<Table.Cell class="text-right">
										<Button variant="ghost" size="sm" onclick={() => (detail = pm)} title="Details" aria-label={`Details for ${pm.renter_name}`}>
											<Info class="h-4 w-4" />
										</Button>
										<Button variant="ghost" size="sm" onclick={() => openReceipt(pm)} title="Receipt">
											<Receipt class="h-4 w-4" />
										</Button>
									</Table.Cell>
								</Table.Row>
							{/each}
						{/if}
					</Table.Body>
				</Table.Root>
			{/if}
		{#if !loading && total > 0}
			<TablePagination bind:page bind:pageSize {total} />
		{/if}
	</div>

	<RecordDetail
		open={detail !== null}
		onOpenChange={(o) => {
			if (!o) detail = null;
		}}
		title={detail ? `Payment — ${detail.renter_name}` : "Payment"}
		description="Payment details"
		fields={detail ? detailFields(detail) : []}
	/>

	<Dialog.Root bind:open={openPay}>
		<Dialog.Content>
			<Dialog.Header>
				<Dialog.Title>Record payment</Dialog.Title>
				<Dialog.Description>Oldest unpaid bill first, or choose one period to pay</Dialog.Description>
			</Dialog.Header>
			<div class="grid gap-4 py-4">
				<div class="grid gap-2">
					<Label for="pay-contract">Contract</Label>
					<FieldCombobox
						id="pay-contract"
						bind:value={payContract}
						items={contracts.map((c) => ({ value: c.id, label: c.renter_name, hint: c.room_name }))}
						placeholder="Select contract with balance"
						searchPlaceholder="Search renters..."
						emptyText="No contract with an outstanding bill."
					/>
					{#if paySelected}
						<ContractInfoCard
							contract={paySelected}
							outstanding={paySelected.outstanding}
							selected={payBill
								? {
										period: payBill.period,
										balance: payBill.balance,
										due_date: payBill.due_date,
										due_stage: payBill.due_stage
									}
								: null}
						/>
					{/if}
				</div>
				<div class="grid gap-2">
					<Label for="pay-period">Period</Label>
					<Select type="single" bind:value={payBillId} items={payPeriodItems} disabled={!paySelected}>
						<SelectTrigger class="w-full" id="pay-period"><SelectValue /></SelectTrigger>
						<SelectContent>
							{#each payPeriodItems as item (item.value)}
								<SelectItem value={item.value} label={item.label}>{item.label}</SelectItem>
							{/each}
						</SelectContent>
					</Select>
					<p class="text-muted-foreground text-xs">
						{#if payBill}
							Pays {payBill.period} only — {idr(payBill.balance)} outstanding{#if payBill.due_date}, due
								{payBill.due_date}{/if}.
						{:else}
							Applied to the oldest unpaid bills first.
						{/if}
					</p>
				</div>
				<div class="grid grid-cols-2 gap-4">
					<div class="grid gap-2">
						<Label>Amount (IDR)</Label>
						<Input.Root type="number" min="0" bind:value={payAmount} placeholder="0" />
					</div>
					<div class="grid gap-2">
						<Label>Method</Label>
						<Select
							type="single"
							bind:value={payMethod}
							items={[
								{ value: "cash", label: "Cash" },
								{ value: "transfer", label: "Transfer" }
							]}
						>
							<SelectTrigger class="w-full"><SelectValue /></SelectTrigger>
							<SelectContent>
								<SelectItem value="cash" label="Cash">Cash</SelectItem>
								<SelectItem value="transfer" label="Transfer">Transfer</SelectItem>
							</SelectContent>
						</Select>
					</div>
				</div>
				<div class="grid grid-cols-2 gap-4">
					<div class="grid gap-2">
						<Label>Date</Label>
						<DatePicker bind:value={payDate} placeholder="Select payment date" />
					</div>
					<div class="grid gap-2">
						<Label>Notes (optional)</Label>
						<Input.Root type="text" bind:value={payNotes} />
					</div>
				</div>
				{#if payBlockedReason}
					<p class="text-destructive text-sm" data-slot="payment-blocked">{payBlockedReason}</p>
				{/if}
			</div>
			<Dialog.Footer>
				<Button variant="outline" onclick={() => (openPay = false)}>Cancel</Button>
				<Button onclick={submitPayment} disabled={payBusy || !!payBlockedReason}>
					{payBusy ? "Saving…" : "Record payment"}
				</Button>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>
	<Dialog.Root open={receiptPayment !== null} onOpenChange={(o) => { if (!o) receiptPayment = null; }}>
		<Dialog.Content class="sm:max-w-sm">
			<Dialog.Header>
				<Dialog.Title>Receipt</Dialog.Title>
			</Dialog.Header>
			{#if receiptPayment}
				<div class="space-y-3 py-2 text-sm">
					<div class="text-center">
						<div class="text-lg font-bold">{$tenant?.tenantName ?? "Kos App"}</div>
						<div class="text-muted-foreground">Payment receipt</div>
					</div>
					<Separator />
					<div class="flex justify-between"><span class="text-muted-foreground">Receipt #</span><span class="font-mono">{receiptPayment.id.slice(-6).toUpperCase()}</span></div>
					<div class="flex justify-between"><span class="text-muted-foreground">Renter</span><span>{receiptPayment.renter_name}</span></div>
					<div class="flex justify-between"><span class="text-muted-foreground">Room</span><span>{receiptPayment.room_name}</span></div>
					<div class="flex justify-between"><span class="text-muted-foreground">Period</span><span class="font-mono">{receiptPayment.bill_period}</span></div>
					<div class="flex justify-between"><span class="text-muted-foreground">Date</span><span>{receiptPayment.date}</span></div>
					<div class="flex justify-between"><span class="text-muted-foreground">Method</span><span class="capitalize">{receiptPayment.method}</span></div>
					<div class="flex justify-between border-t pt-2 text-base font-semibold"><span>Amount</span><span>{idr(receiptPayment.amount)}</span></div>
				</div>
			{/if}
			<Dialog.Footer>
				<Button variant="outline" onclick={() => (receiptPayment = null)}>Close</Button>
				<Button onclick={() => window.print()}><Printer class="h-4 w-4" /> Print</Button>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>
</div>
