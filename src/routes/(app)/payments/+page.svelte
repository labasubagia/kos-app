<script lang="ts">
	import { onMount } from "svelte";
	import { listActiveContractsWithOutstanding, listPayments, recordPayment } from "$lib/db";
	import { Download, Printer, Receipt, Filter, X } from "@lucide/svelte";
	import { downloadCsv, toCsv, todayStamp, type CsvCell } from "$lib/csv";
	import { tenant } from "$lib/stores/auth.svelte.ts";
	import { Separator } from "$lib/components/ui/separator";
	import DatePicker from "$lib/components/date-picker.svelte";
	import * as Table from "$lib/components/ui/table";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import * as Dialog from "$lib/components/ui/dialog";
	import * as Input from "$lib/components/ui/input";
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
	import { toast } from "svelte-sonner";
	import { formatIDR, periodKey, periodLabel } from "$lib/logic/bills";
	import MonthFilter from "$lib/components/month-filter.svelte";
	import { makeComparator, type SortState } from "$lib/sorting";
	import SortMenu from "$lib/components/ui/sort-menu.svelte";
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
		bills: {
			period: string;
			contracts: {
				rooms: { name: string; buildings: { name: string; locations: { name: string } } };
				renters: { name: string };
			};
		};
	};

	type ContractOption = {
		id: string;
		label: string;
		outstanding: number;
	};

	let payments = $state<Payment[]>([]);
	let contracts = $state<ContractOption[]>([]);
	let arrears = $state<{ renter: string; room: string; period: string; amount: number; status: string }[]>([]);
	let loading = $state(true);
	// Defaults to the current month; "" means show all months.
// Defaults to the current month; "" means show all months.
	let month = $state(periodKey(new Date()));

	// Filter state
	type SortKey = "date" | "renter" | "location" | "building" | "room" | "period" | "method" | "amount";
	let filterRenter = $state("");
	let filterLocation = $state("");
	let filterBuilding = $state("");
	let filterRoom = $state("");
	let filterPeriod = $state("");
	let filterMethod = $state("");
	let sorts = $state<SortState<SortKey>[]>([]);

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
	// Derived filter options
	const renterNames = $derived([...new Set(payments.map((p) => p.bills.contracts.renters.name))].toSorted());
	const paymentLocations = $derived([...new Set(payments.map((p) => p.bills.contracts.rooms.buildings?.locations?.name).filter((v): v is string => !!v))].toSorted());
	const paymentBuildings = $derived([...new Set(payments.filter((p) => !filterLocation || p.bills.contracts.rooms.buildings?.locations?.name === filterLocation).map((p) => p.bills.contracts.rooms.buildings?.name).filter((v): v is string => !!v))].toSorted());
	const paymentRooms = $derived([...new Set(payments.filter((p) => (!filterLocation || p.bills.contracts.rooms.buildings?.locations?.name === filterLocation) && (!filterBuilding || p.bills.contracts.rooms.buildings?.name === filterBuilding)).map((p) => p.bills.contracts.rooms.name))].toSorted());
	const paymentPeriods = $derived([...new Set(payments.map((p) => p.bills.period))].toSorted());
	const paymentMethods = $derived([...new Set(payments.map((p) => p.method))].toSorted());

	// Filtered + sorted payments
	const visiblePayments = $derived(
		payments
			.filter((p) => {
				if (filterRenter && p.bills.contracts.renters.name !== filterRenter) return false;
				if (filterLocation && p.bills.contracts.rooms.buildings?.locations?.name !== filterLocation) return false;
				if (filterBuilding && p.bills.contracts.rooms.buildings?.name !== filterBuilding) return false;
				if (filterRoom && p.bills.contracts.rooms.name !== filterRoom) return false;
				if (filterPeriod && p.bills.period !== filterPeriod) return false;
				if (filterMethod && p.method !== filterMethod) return false;
				return true;
			})
			.toSorted(
				sorts.length
					? makeComparator(sorts, (p: Payment, key: SortKey) => {
							switch (key) {
								case "date": return p.date;
								case "renter": return p.bills.contracts.renters.name;
								case "location": return p.bills.contracts.rooms.buildings?.locations?.name ?? "";
								case "building": return p.bills.contracts.rooms.buildings?.name ?? "";
								case "room": return p.bills.contracts.rooms.name;
								case "period": return p.bills.period;
								case "method": return p.method;
								case "amount": return p.amount;
							}
						})
					: (a, b) => b.date.localeCompare(a.date)
			)
	);

	async function changeMonth() {
		await load();
	}

	// Only the newest response may touch these lists: switching months quickly (or
	// a slow mount fetch) must not overwrite fresher data.
	let paymentsSeq = 0;

	async function load() {
		const seq = ++paymentsSeq;
		loading = true;
		try {
			const [p, c] = await Promise.all([
				listPayments(month || undefined),
				listActiveContractsWithOutstanding(),
			]);
			if (seq !== paymentsSeq) return;
			payments = (p.data ?? []) as Payment[];
			const billRows = (c.data ?? []) as unknown as {
				id: string;
				rooms: { name: string };
				renters: { name: string };
				bills: { amount: number; status: string; period: string }[];
			}[];
			const opts = billRows
				.map((co) => {
					const outstanding = (co.bills ?? []).reduce((sum, b) => {
						return b.status === "paid" ? sum : sum + Number(b.amount);
					}, 0);
					const unpaidPeriods = (co.bills ?? [])
						.filter((b) => b.status !== "paid")
						.map((b) => b.period)
						.toSorted();
					return {
						id: co.id,
						label: `${co.renters.name} — ${co.rooms.name} (${unpaidPeriods.join(", ")})`,
						outstanding,
					};
				})
				.filter((o) => o.outstanding > 0)
				.toSorted((a, b) => a.label.localeCompare(b.label));
			contracts = opts;
			arrears = billRows.flatMap((co) =>
				(co.bills ?? [])
					.filter((b) => b.status !== "paid")
					.map((b) => ({
						renter: co.renters.name,
						room: co.rooms.name,
						period: b.period,
						amount: Number(b.amount),
						status: b.status,
					})),
			);
		} finally {
			// The newest load owns the flag, so a superseded response cannot clear it.
			if (seq === paymentsSeq) loading = false;
		}
	}

	onMount(load);

	// ---- record payment dialog ----
	let openPay = $state(false);
	let payContract = $state("");
	let payAmount = $state<number | null>(null);
	let payMethod = $state("cash");
	let payDate = $state("");
	let payNotes = $state("");
	let payBusy = $state(false);

	function openRecord() {
		payContract = "";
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
		payBusy = true;
		const { error } = await recordPayment({
			p_contract_id: payContract,
			p_amount: Number(payAmount),
			p_method: payMethod,
			p_date: payDate || undefined,
			p_notes: payNotes || null,
		});
		payBusy = false;
		if (error) {
			toast.error(error.message);
			return;
		}
		toast.success("Payment recorded");
		openPay = false;
		await load();
	}
	function exportPaymentsCsv() {
		const rows: CsvCell[][] = [
			["date", "renter", "room", "period", "method", "amount"],
			...visiblePayments.map((p) => [
				p.date,
				p.bills.contracts.renters.name,
				p.bills.contracts.rooms.name,
				p.bills.period,
				p.method,
				p.amount,
			]),
		];
		downloadCsv(`payments-${todayStamp()}.csv`, toCsv(rows));
	}

	function exportArrearsCsv() {
		const rows: CsvCell[][] = [
			["renter", "room", "period", "amount", "status"],
			...arrears.map((a) => [a.renter, a.room, a.period, a.amount, a.status]),
		];
		downloadCsv(`arrears-${todayStamp()}.csv`, toCsv(rows));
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
			<p class="text-sm text-muted-foreground">Record payments — applied FIFO to oldest bills</p>
		</div>
		<div class="flex flex-wrap items-center gap-2 sm:justify-end">
			<MonthFilter bind:value={month} onchange={changeMonth} />
			<Popover>
				<PopoverTrigger>
					{#snippet child({ props })}
						<Button variant="outline" {...props}><Filter class="h-4 w-4 mr-1" /> Filter</Button>
					{/snippet}
				</PopoverTrigger>
				<PopoverContent class="w-80 p-4" side="bottom" align="end">
					<div class="space-y-4">
						<div>
							<Label for="filter-renter" class="text-sm font-medium">Renter</Label>
							<Select
								type="single"
								bind:value={filterRenter}
								items={[{value: "", label: "All renters"}, ...renterNames.map(n => ({value: n, label: n}))]}
							>
								<SelectTrigger id="filter-renter" class="w-full">
									<SelectValue placeholder="All renters" />
								</SelectTrigger>
							</Select>
						</div>
						<div>
							<Label for="filter-location" class="text-sm font-medium">Location</Label>
							<Select
								type="single"
								bind:value={filterLocation}
								items={[{value: "", label: "All locations"}, ...paymentLocations.map(l => ({value: l, label: l}))]}
							>
								<SelectTrigger id="filter-location" class="w-full">
									<SelectValue placeholder="All locations" />
								</SelectTrigger>
							</Select>
						</div>
						<div>
							<Label for="filter-building" class="text-sm font-medium">Building</Label>
							<Select
								type="single"
								bind:value={filterBuilding}
								items={[{value: "", label: "All buildings"}, ...paymentBuildings.map(b => ({value: b, label: b}))]}
							>
								<SelectTrigger id="filter-building" class="w-full">
									<SelectValue placeholder="All buildings" />
								</SelectTrigger>
							</Select>
						</div>
						<div>
							<Label for="filter-room" class="text-sm font-medium">Room</Label>
							<Select
								type="single"
								bind:value={filterRoom}
								items={[{value: "", label: "All rooms"}, ...paymentRooms.map(r => ({value: r, label: r}))]}
							>
								<SelectTrigger id="filter-room" class="w-full">
									<SelectValue placeholder="All rooms" />
								</SelectTrigger>
							</Select>
						</div>
						<div>
							<Label for="filter-period" class="text-sm font-medium">Period</Label>
							<Select
								type="single"
								bind:value={filterPeriod}
								items={[{value: "", label: "All periods"}, ...paymentPeriods.map(p => ({value: p, label: p}))]}
							>
								<SelectTrigger id="filter-period" class="w-full">
									<SelectValue placeholder="All periods" />
								</SelectTrigger>
							</Select>
						</div>
						<div>
							<Label for="filter-method" class="text-sm font-medium">Method</Label>
							<Select
								type="single"
								bind:value={filterMethod}
								items={[{value: "", label: "All methods"}, ...paymentMethods.map(m => ({value: m, label: m === "cash" ? "Cash" : "Transfer"}))]}
							>
								<SelectTrigger id="filter-method" class="w-full">
									<SelectValue placeholder="All methods" />
								</SelectTrigger>
							</Select>
						</div>
						{#if filterRenter || filterLocation || filterBuilding || filterRoom || filterPeriod || filterMethod}
							<Button variant="ghost" size="sm" class="w-full" onclick={() => { filterRenter = ""; filterLocation = ""; filterBuilding = ""; filterRoom = ""; filterPeriod = ""; filterMethod = ""; }}>
								<X class="h-4 w-4 mr-2" /> Clear all filters
							</Button>
						{/if}
					</div>
				</PopoverContent>
			</Popover>
			<SortMenu bind:sorts={sorts} options={SORT_OPTIONS} />
			<Button variant="outline" onclick={exportPaymentsCsv}><Download class="h-4 w-4" /> Export CSV</Button>
			<Button variant="outline" onclick={exportArrearsCsv}>Arrears CSV</Button>
			<Button onclick={openRecord} disabled={contracts.length === 0}>Record payment</Button>
		</div>
	</div>

	<div class="rounded-2xl border bg-card">
		{#if loading}
			<Table.Root>
				<Table.Body>
					{#each [1, 2, 3] as _}
						<Table.Row>
							<Table.Cell><Skeleton class="h-4 w-20" /></Table.Cell>
							<Table.Cell><Skeleton class="h-4 w-32" /></Table.Cell>
							<Table.Cell><Skeleton class="h-4 w-24" /></Table.Cell>
							<Table.Cell><Skeleton class="h-4 w-16" /></Table.Cell>
							<Table.Cell><Skeleton class="h-4 w-16" /></Table.Cell>
							<Table.Cell class="text-right"><Skeleton class="h-4 w-20" /></Table.Cell>
							<Table.Cell class="w-16 text-right"><Skeleton class="h-4 w-8" /></Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		{:else}
			<Table.Root>
				<Table.Header>
					<Table.Row>
						<Table.Head>Date</Table.Head>
						<Table.Head>Renter</Table.Head>
						<Table.Head>Room</Table.Head>
						<Table.Head>Period</Table.Head>
						<Table.Head>Method</Table.Head>
						<Table.Head class="text-right">Amount</Table.Head>
						<Table.Head class="w-16"></Table.Head>
					</Table.Row>
				</Table.Header>
					<Table.Body>
						{#if visiblePayments.length === 0}
							<Table.Row>
								<Table.Cell colspan={7} class="h-24 text-center text-muted-foreground">
									<p class="text-sm font-medium text-foreground">No payments in {periodLabel(month)}</p>
									<p class="text-sm">
										{month ? "Pick another month or show all months." : "Record a payment to see it here."}
									</p>
								</Table.Cell>
							</Table.Row>
						{:else}
							{#each visiblePayments as pm (pm.id)}
								<Table.Row>
									<Table.Cell>{pm.date}</Table.Cell>
									<Table.Cell>{pm.bills.contracts.renters.name}</Table.Cell>
									<Table.Cell>{pm.bills.contracts.rooms.name}</Table.Cell>
									<Table.Cell class="font-mono">{pm.bills.period}</Table.Cell>
									<Table.Cell class="capitalize">{pm.method}</Table.Cell>
									<Table.Cell class="text-right">{idr(pm.amount)}</Table.Cell>
									<Table.Cell class="text-right">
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
	</div>

	<Dialog.Root bind:open={openPay}>
		<Dialog.Content>
			<Dialog.Header>
				<Dialog.Title>Record payment</Dialog.Title>
				<Dialog.Description>Applied to the oldest unpaid bills first</Dialog.Description>
			</Dialog.Header>
			<div class="grid gap-4 py-4">
				<div class="grid gap-2">
					<Label>Contract</Label>
					<Select type="single" bind:value={payContract}>
						<SelectTrigger class="w-full">
							{@const sel = contracts.find((x) => x.id === payContract)}
							{sel ? `${sel.label} — ${idr(sel.outstanding)}` : "Select contract with balance"}
						</SelectTrigger>
						<SelectContent>
							{#each contracts as c}
								<SelectItem value={c.id}>{c.label} — {idr(c.outstanding)}</SelectItem>
							{/each}
						</SelectContent>
					</Select>
				</div>
				<div class="grid grid-cols-2 gap-4">
					<div class="grid gap-2">
						<Label>Amount (IDR)</Label>
						<Input.Root type="number" min="0" bind:value={payAmount} placeholder="0" />
					</div>
					<div class="grid gap-2">
						<Label>Method</Label>
						<Select type="single" bind:value={payMethod}>
							<SelectTrigger class="w-full"><SelectValue /></SelectTrigger>
							<SelectContent>
								<SelectItem value="cash">Cash</SelectItem>
								<SelectItem value="transfer">Transfer</SelectItem>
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
			</div>
			<Dialog.Footer>
				<Button variant="outline" onclick={() => (openPay = false)}>Cancel</Button>
				<Button onclick={submitPayment} disabled={payBusy}>{payBusy ? "Saving…" : "Record payment"}</Button>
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
					<div class="flex justify-between"><span class="text-muted-foreground">Renter</span><span>{receiptPayment.bills.contracts.renters.name}</span></div>
					<div class="flex justify-between"><span class="text-muted-foreground">Room</span><span>{receiptPayment.bills.contracts.rooms.name}</span></div>
					<div class="flex justify-between"><span class="text-muted-foreground">Period</span><span class="font-mono">{receiptPayment.bills.period}</span></div>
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
