<script lang="ts">
	import { onMount } from "svelte";
	import {
		listBillPeriodOptions,
		listContractsWithOpenBills,
		listPaymentsByIds,
		listPaymentsPage,
		listPlacementOptions,
		listRenters,
		recordPayment,
		type ContractBillRow,
		type PaymentMethod,
	} from "$lib/db";
	import { Printer, Receipt, Filter, X, Info } from "@lucide/svelte";
	import { tenant, businessToday } from "$lib/stores/auth.svelte.ts";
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
	import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "$lib/components/ui/select/index.js";
	import { Button } from "$lib/components/ui/button/index.js";

	import { toast } from "svelte-sonner";
	import { t } from "svelte-i18n";
	import { formatIDR, periodLabel } from "$lib/logic/bills";
	import {
		buildRenterChoices,
		contractOutstanding,
		oldestOpenBill,
		payableBills,
		type ContractOutstanding,
	} from "$lib/logic/payments";
	import { type SortState } from "$lib/sorting";
	import { debouncedValue } from "$lib/debounced.svelte";
	import FilterBar from "$lib/components/app/filter-bar.svelte";
	import TablePagination from "$lib/components/app/table-pagination.svelte";
	import { createListPage, type PageRequest } from "$lib/list-page.svelte";
	import RecordDetail from "$lib/components/app/record-detail.svelte";
	import RowActions, { actionsColumnClass } from "$lib/components/app/row-actions.svelte";
	import RowActionsSkeleton from "$lib/components/app/row-actions-skeleton.svelte";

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
		/** The picker's value: a name can belong to more than one renter (#229). */
		renter_id: string;
		renter_name: string;
		renter_phone: string | null;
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
	const currentPeriod = $derived(($businessToday ?? "").slice(0, 7));

	// The race guard and page clamping live in createListPage; these are the
	// plain names the markup and query read.
	const list = createListPage<Payment>({
		onError: (message) => toast.error($t("payments.errors.load"), { description: message }),
	});
	const payments = $derived(list.rows);
	const total = $derived(list.total);
	const page = $derived(list.page);
	const pageSize = $derived(list.pageSize);
	const loading = $derived(list.loading);
	let contracts = $state<ContractOption[]>([]);
	// Defaults to the current month; "" means show all months.
	let month = $state(($businessToday ?? "").slice(0, 7));

	// Filter options come from their own queries, so they stay complete no matter
	// which page of payments is loaded.
	let placements = $state<Placement[]>([]);
	let renterOptions = $state<{ id: string; name: string; phone: string | null }[]>([]);
	let periodOptions = $state<string[]>([]);

	// Filter state
	type SortKey = "date" | "renter" | "location" | "building" | "room" | "period" | "method" | "amount";
	let filterRenter = $state("");
	let filterLocation = $state("");
	let filterBuilding = $state("");
	let filterRoom = $state("");
	let filterPeriod = $state("");
	let filterMethod = $state("");
	let filterSearch = $state("");
	const searchQuery = debouncedValue(() => filterSearch);
	let sorts = $state<SortState<SortKey>[]>([]);

	function hasActiveFilters() {
		return (
			month !== "" ||
			filterSearch !== "" ||
			filterRenter !== "" ||
			filterLocation !== "" ||
			filterBuilding !== "" ||
			filterRoom !== "" ||
			filterPeriod !== "" ||
			filterMethod !== ""
		);
	}

	function clearFilters() {
		filterSearch = "";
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
	const SORT_OPTIONS = $derived<{ key: SortKey; label: string }[]>([
		{ key: "date", label: $t("field.date") },
		{ key: "renter", label: $t("field.renter") },
		{ key: "location", label: $t("field.location") },
		{ key: "building", label: $t("field.building") },
		{ key: "room", label: $t("field.room") },
		{ key: "period", label: $t("field.period") },
		{ key: "method", label: $t("payments.method") },
		{ key: "amount", label: $t("field.amount") },
	]);
	const PAYMENT_METHODS = ["cash", "transfer"] as const;

	// ---- column visibility + detail ----
	const COLUMNS = $derived([
		{ key: "date", label: $t("field.date"), locked: true },
		{ key: "renter", label: $t("field.renter") },
		{ key: "room", label: $t("field.room") },
		{ key: "period", label: $t("field.period") },
		{ key: "method", label: $t("payments.method") },
		{ key: "amount", label: $t("field.amount") },
	]);
	let visible = $state<Record<string, boolean>>({
		date: true,
		renter: true,
		room: true,
		period: true,
		method: true,
		amount: true,
	});
	let detail = $state<Payment | null>(null);
	const detailFields = (p: Payment) => [
		{ label: $t("field.date"), value: p.date },
		{ label: $t("field.renter"), value: p.renter_name },
		{ label: $t("field.location"), value: p.location_name },
		{ label: $t("field.building"), value: p.building_name },
		{ label: $t("field.room"), value: p.room_name },
		{ label: $t("payments.billPeriod"), value: p.bill_period, mono: true },
		{ label: $t("payments.method"), value: $t(`status.method.${p.method}`) },
		{ label: $t("field.amount"), value: idr(p.amount) },
		{ label: $t("field.notes"), value: p.notes, full: true },
		{ label: $t("payments.receiptNumber"), value: p.id.slice(-6).toUpperCase(), mono: true, full: true },
	];
	// Data columns still shown, plus the always-visible actions column.
	const columnCount = $derived(1 + COLUMNS.filter((c) => visible[c.key] !== false).length);

	// Derived filter options
	const renterNames = $derived(renterOptions.map((r) => r.name).toSorted());
	const paymentLocations = $derived([...new Set(placements.map((p) => p.location_name))].toSorted());
	const paymentBuildings = $derived(
		[
			...new Set(
				placements.filter((p) => !filterLocation || p.location_name === filterLocation).map((p) => p.building_name),
			),
		].toSorted(),
	);
	const paymentRooms = $derived(
		[
			...new Set(
				placements
					.filter(
						(p) =>
							(!filterLocation || p.location_name === filterLocation) &&
							(!filterBuilding || p.building_name === filterBuilding),
					)
					.map((p) => p.name),
			),
		].toSorted(),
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
		search: searchQuery(),
		renter: filterRenter,
		location: filterLocation,
		building: filterBuilding,
		room: filterRoom,
		period: filterPeriod,
		method: filterMethod,
		sorts,
	});

	const loadPage = (request: PageRequest) =>
		listPaymentsPage({ ...query, page: request.page, pageSize: request.pageSize });

	async function loadOptions() {
		const [c, p, rn, pr] = await Promise.all([
			listContractsWithOpenBills(),
			listPlacementOptions(),
			listRenters(),
			listBillPeriodOptions(),
		]);
		const rows = (c.data ?? []) as unknown as {
			id: string;
			renter_id: string;
			renter_name: string;
			room_name: string;
			building_name: string;
			location_name: string;
			monthly_rent: number;
			start_date: string;
			end_date: string | null;
			bills: ContractBillRow[];
		}[];
		// The phone comes from the renters list, not the contract view: the column is
		// already on `renters`, so the picker gets a disambiguator without a view
		// migration the deploying bundle would otherwise depend on.
		const phoneByRenter = new Map(
			((rn.data ?? []) as { id: string; phone: string | null }[]).map((r) => [r.id, r.phone]),
		);
		const opts = rows
			.map((co) => ({
				id: co.id,
				renter_id: co.renter_id,
				renter_name: co.renter_name,
				renter_phone: phoneByRenter.get(co.renter_id) ?? null,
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
		renterOptions = (rn.data ?? []) as { id: string; name: string; phone: string | null }[];
		periodOptions = [...new Set(((pr.data ?? []) as { period: string }[]).map((row) => row.period))];
	}

	$effect(() => {
		void list.load(loadPage);
	});

	// A filter or sort change starts again from the first page.
	const filterSignature = $derived(
		JSON.stringify([
			month,
			searchQuery(),
			filterRenter,
			filterLocation,
			filterBuilding,
			filterRoom,
			filterPeriod,
			filterMethod,
			sorts,
		]),
	);
	let lastSignature = "";
	$effect(() => {
		if (filterSignature === lastSignature) return;
		lastSignature = filterSignature;
		// Only the filter/sort inputs are read here, so paging never re-triggers this.
		list.resetPage();
	});

	onMount(loadOptions);

	// ---- record payment dialog ----
	// FIFO is a value of its own: an empty string reads as "nothing selected" to
	// the select, which would leave the trigger blank instead of showing the
	// default option.
	const FIFO = "fifo";
	let openPay = $state(false);
	// Renter first: the owner knows the person, not the contract row (#180).
	let payRenter = $state("");
	let payContract = $state("");
	// Oldest-first is the default; a bill id pays that period only and is only
	// reachable behind the allocation disclosure.
	let payBillId = $state<string>(FIFO);
	let payAmount = $state<number | null>(null);
	let payMethod = $state<PaymentMethod>("cash");
	let payDate = $state("");
	let payNotes = $state("");
	let payBusy = $state(false);
	// The per-period choice is behind a disclosure; oldest-first needs no opening.
	let allocationOpen = $state(false);
	// What the last run booked, so the outcome (and, when it can name them, every
	// receipt) outlives the dialog. `record_payment` returns the rows it wrote, oldest
	// bill first: one for a pinned period, several for FIFO (#191).
	let payResult = $state<{ renter: string; amount: number; payments: Payment[] } | null>(null);

	// Renters that have something to pay, each showing what they actually owe — the
	// payable split (arrears + incoming + current), i.e. the figure the amount is
	// prefilled with and the card's Total prints. The contract count is appended
	// only when it changes what happens next: a second step.
	// Keyed by `renter_id`, not name: two renters can share a name, and the id is
	// the only thing that can tell them apart when the contract picker is closed.
	// `idr` formats the payable figure; the helper decides when the hint leads with
	// the phone because the name is not unique (see `$lib/logic/payments`).
	const renterChoices = $derived(buildRenterChoices(contracts, idr));
	const renterContracts = $derived(contracts.filter((c) => c.renter_id === payRenter));
	const paySelected = $derived(
		renterContracts.find((c) => c.id === payContract) ?? (renterContracts.length === 1 ? renterContracts[0] : null),
	);
	const contractItems = $derived(
		renterContracts.map((c) => ({
			value: c.id,
			label: `${c.room_name} · ${c.start_date} → ${c.end_date ?? $t("payments.contractOpen")}`,
			hint: idr(c.outstanding.payable),
		})),
	);
	const payBills = $derived(paySelected?.bills ?? []);
	const payBill = $derived(payBillId === FIFO ? null : (payBills.find((b) => b.id === payBillId) ?? null));
	// What one click should be able to settle: the payable split, never `total`,
	// because a bill that is not owed yet is not part of what the owner is paying.
	const payFull = $derived(paySelected?.outstanding.payable ?? 0);
	// The oldest open bill is the only period a payment may address (#413): money fills
	// the oldest month first, so a later month waits while an earlier bill is open. The
	// option names the rule, or the owner looks for a month the list does not hold.
	const payOldest = $derived(oldestOpenBill(payBills));
	const payPeriodItems = $derived(
		payOldest === null
			? []
			: [
					{
						value: payOldest.id,
						label: [
							payOldest.period,
							payOldest.due_date ? $t("billing.dueOn", { values: { date: payOldest.due_date } }) : "",
							idr(payOldest.balance),
							$t("payments.oldestOpenHint"),
						]
							.filter(Boolean)
							.join(" · "),
					},
				],
	);
	const payAllocationItems = $derived([{ value: FIFO, label: $t("payments.oldestFirst") }, ...payPeriodItems]);

	// A payment above the chosen period's balance is explained before the RPC is
	// called. Only the chosen period is blocked here: the FIFO default keeps the
	// RPC's own cumulative guard (and its message) as the single source of truth.
	const payBlockedReason = $derived.by(() => {
		if (!payBill) return "";
		const amount = Number(payAmount ?? 0);
		if (!(amount > 0)) return "";
		return amount > payBill.balance
			? $t("payments.amountExceeds", { values: { amount: idr(payBill.balance), period: payBill.period } })
			: "";
	});

	// A typed amount belongs to the debt it was typed for. It survives a period
	// change, but a different renter is a different debt: the prefill has to take
	// over again, or one renter's figure lands on another renter's bill.
	let payAmountDirty = $state(false);
	let lastPayRenter = "";
	let lastPayContract = "";
	$effect(() => {
		const renterChanged = payRenter !== lastPayRenter;
		const contractChanged = (paySelected?.id ?? "") !== lastPayContract;
		if (!renterChanged && !contractChanged) return;
		lastPayRenter = payRenter;
		lastPayContract = paySelected?.id ?? "";
		payBillId = FIFO;
		allocationOpen = false;
		// A new renter always re-prefills; a new contract only while untouched.
		if (renterChanged) payAmountDirty = false;
		if (!payAmountDirty) payAmount = payFull > 0 ? payFull : null;
	});

	function openRecord() {
		payRenter = "";
		payContract = "";
		payBillId = FIFO;
		payAmount = null;
		payMethod = "cash";
		// The RPC already defaults p_date to current_date, so an empty field books
		// today while looking like a required field left blank. Show the day the
		// payment will actually land on.
		payDate = $businessToday ?? "";
		payNotes = "";
		payResult = null;
		allocationOpen = false;
		payAmountDirty = false;
		openPay = true;
	}

	async function submitPayment() {
		// Name the one thing that is actually missing. "Renter and amount are required"
		// blamed the renter when the renter was already chosen and only the contract
		// untouched - which is the multi-contract case this dialog exists for.
		if (!payRenter) {
			toast.error($t("payments.errors.selectRenter"));
			return;
		}
		if (!paySelected) {
			toast.error($t("payments.errors.selectContract"));
			return;
		}
		if (!payAmount) {
			toast.error($t("payments.errors.enterAmount"));
			return;
		}
		if (!(Number(payAmount) > 0)) {
			toast.error($t("payments.errors.amountPositive"));
			return;
		}
		if (payBlockedReason) {
			toast.error(payBlockedReason);
			return;
		}
		const rentedBy = renterChoices.find((o) => o.value === payRenter)?.label ?? "";
		const paid = Number(payAmount);
		payBusy = true;
		const { data: idsRaw, error } = await recordPayment({
			p_contract_id: paySelected.id,
			p_amount: paid,
			p_method: payMethod,
			p_date: payDate || undefined,
			p_notes: payNotes || null,
			p_bill_id: payBill?.id ?? null,
		});
		if (error) {
			payBusy = false;
			toast.error(error.message);
			return;
		}
		// The RPC returns the rows it wrote, oldest bill first. Read them in that order
		// so a FIFO run can offer one receipt per row instead of guessing which row it
		// created (#191). `Array.isArray` also narrows the untyped RPC's error shape.
		const ids = Array.isArray(idsRaw) ? idsRaw : [];
		const { data: rows } = ids.length ? await listPaymentsByIds(ids) : { data: [] };
		const byId = new Map(((rows ?? []) as unknown as Payment[]).map((p) => [p.id, p]));
		const booked = ids.map((id) => byId.get(id)).filter((p): p is Payment => !!p);
		payBusy = false;
		// The result line is the single surface for the outcome: a toast with the same
		// sentence would state it twice and make `getByText("Payment recorded")`
		// ambiguous for the e2e suite.
		payResult = { renter: rentedBy, amount: paid, payments: booked };
		openPay = false;
		await Promise.all([list.load(loadPage), loadOptions()]);
	}
	let receiptPayment = $state<Payment | null>(null);

	// The result line is one sentence assembled from the catalog, so the language
	// switch and the plural form both stay in one place.
	const resultMessage = $derived.by(() => {
		if (!payResult) return "";
		let text = $t("payments.recordedFor", {
			values: { renter: payResult.renter, amount: idr(payResult.amount) },
		});
		if (payResult.payments.length > 1) {
			text += $t("payments.recordedAcross", { values: { count: payResult.payments.length } });
		}
		text += ".";
		if (payResult.payments.length === 0) text += $t("payments.recordedNoReceipts");
		return text;
	});

	// A run that returned no ids cannot name a receipt, so the outcome offers the
	// filtered list instead of guessing which row to print.
	function showResultRenter() {
		if (!payResult) return;
		filterRenter = payResult.renter;
		payResult = null;
	}

	function openReceipt(p: Payment) {
		receiptPayment = p;
	}
</script>

<div class="space-y-6 print:hidden">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">{$t("payments.title")}</h1>
			<p class="text-sm text-muted-foreground">{$t("payments.subtitle")}</p>
		</div>
	</div>

	<FilterBar
		activeFilters={hasActiveFilters()}
		activeCount={(month ? 1 : 0) +
			(filterSearch ? 1 : 0) +
			(filterRenter ? 1 : 0) +
			(filterLocation ? 1 : 0) +
			(filterBuilding ? 1 : 0) +
			(filterRoom ? 1 : 0) +
			(filterPeriod ? 1 : 0) +
			(filterMethod ? 1 : 0)}
		onClear={clearFilters}
		bind:sorts
		sortOptions={SORT_OPTIONS}
		bind:visible
		columns={COLUMNS}
		storageKey="kos.columns.payments"
	>
		{#snippet searchField()}
			<Input.Root
				id="filter-search"
				bind:value={filterSearch}
				placeholder={$t("payments.searchPlaceholder")}
				aria-label={$t("payments.searchAria")}
			/>
		{/snippet}
		{#snippet fields()}
			<div>
				<Label for="pay-f-month" class="text-sm font-medium">{$t("field.month")}</Label>
				<MonthFilter id="pay-f-month" bind:value={month} onchange={() => list.resetPage()} class="w-full" />
			</div>
			<div>
				<Label for="pay-f-renter" class="text-sm font-medium">{$t("field.renter")}</Label>
				<FilterCombobox
					id="pay-f-renter"
					bind:value={filterRenter}
					items={[{ value: "", label: $t("common.allRenters") }, ...renterNames.map((n) => ({ value: n, label: n }))]}
					placeholder={$t("common.allRenters")}
				/>
			</div>
			<div>
				<Label for="pay-f-location" class="text-sm font-medium">{$t("field.location")}</Label>
				<FilterCombobox
					id="pay-f-location"
					bind:value={filterLocation}
					items={[
						{ value: "", label: $t("common.allLocations") },
						...paymentLocations.map((l) => ({ value: l, label: l })),
					]}
					placeholder={$t("common.allLocations")}
				/>
			</div>
			<div>
				<Label for="pay-f-building" class="text-sm font-medium">{$t("field.building")}</Label>
				<FilterCombobox
					id="pay-f-building"
					bind:value={filterBuilding}
					items={[
						{ value: "", label: $t("common.allBuildings") },
						...paymentBuildings.map((b) => ({ value: b, label: b })),
					]}
					placeholder={$t("common.allBuildings")}
				/>
			</div>
			<div>
				<Label for="pay-f-room" class="text-sm font-medium">{$t("field.room")}</Label>
				<FilterCombobox
					id="pay-f-room"
					bind:value={filterRoom}
					items={[{ value: "", label: $t("common.allRooms") }, ...paymentRooms.map((r) => ({ value: r, label: r }))]}
					placeholder={$t("common.allRooms")}
				/>
			</div>
			<div>
				<Label for="pay-f-period" class="text-sm font-medium">{$t("field.period")}</Label>
				<FilterCombobox
					id="pay-f-period"
					bind:value={filterPeriod}
					items={[
						{ value: "", label: $t("payments.allPeriods") },
						...paymentPeriods.map((p) => ({ value: p, label: p })),
					]}
					placeholder={$t("payments.allPeriods")}
				/>
			</div>
			<div>
				<Label for="pay-f-method" class="text-sm font-medium">{$t("payments.method")}</Label>
				<FilterCombobox
					id="pay-f-method"
					bind:value={filterMethod}
					items={[
						{ value: "", label: $t("payments.allMethods") },
						...paymentMethods.map((m) => ({ value: m, label: $t(`status.method.${m}`) })),
					]}
					placeholder={$t("payments.allMethods")}
				/>
			</div>
		{/snippet}
		{#snippet actions()}
			<Button size="sm" onclick={openRecord} disabled={contracts.length === 0}>{$t("payments.record")}</Button>
		{/snippet}
	</FilterBar>

	{#if payResult}
		<div
			class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-muted/40 px-4 py-2 text-sm"
			data-testid="payment-result"
		>
			<span role="status">
				{resultMessage}
			</span>
			<div class="flex flex-wrap items-center gap-2">
				{#if payResult.payments.length > 0}
					{#each payResult.payments as p (p.id)}
						<Button size="sm" variant="outline" onclick={() => openReceipt(p)}
							>{$t("payments.printReceipt")}
							{#if payResult.payments.length > 1}· {p.bill_period}{/if}</Button
						>
					{/each}
				{:else}
					<Button size="sm" variant="outline" onclick={showResultRenter}>{$t("payments.viewPayments")}</Button>
				{/if}
				<button
					type="button"
					class="text-muted-foreground text-xs underline underline-offset-2 hover:text-foreground"
					onclick={() => (payResult = null)}
				>
					{$t("payments.dismiss")}
				</button>
			</div>
		</div>
	{/if}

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
							<Table.Cell><RowActionsSkeleton count={2} /></Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		{:else}
			<Table.Root>
				<Table.Header>
					<Table.Row>
						{#if visible.date !== false}<Table.Head>{$t("field.date")}</Table.Head>{/if}
						{#if visible.renter !== false}<Table.Head>{$t("field.renter")}</Table.Head>{/if}
						{#if visible.location !== false}<Table.Head>{$t("field.location")}</Table.Head>{/if}
						{#if visible.building !== false}<Table.Head>{$t("field.building")}</Table.Head>{/if}
						{#if visible.room !== false}<Table.Head>{$t("field.room")}</Table.Head>{/if}
						{#if visible.period !== false}<Table.Head>{$t("field.period")}</Table.Head>{/if}
						{#if visible.method !== false}<Table.Head>{$t("payments.method")}</Table.Head>{/if}
						{#if visible.amount !== false}<Table.Head class="text-right">{$t("field.amount")}</Table.Head>{/if}
						<Table.Head class={actionsColumnClass(2)}>{$t("field.actions")}</Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#if total === 0 && hasActiveFilters()}
						<Table.Row>
							<Table.Cell colspan={columnCount} class="h-24 text-center text-muted-foreground">
								<p class="text-sm font-medium text-foreground">{$t("payments.noMatchTitle")}</p>
								<p class="text-sm">{$t("list.filteredText")}</p>
								<Button variant="outline" size="sm" class="mt-2" onclick={clearFilters}>
									<X class="h-4 w-4 mr-2" />
									{$t("list.clearFilters")}
								</Button>
							</Table.Cell>
						</Table.Row>
					{:else if total === 0}
						<Table.Row>
							<Table.Cell colspan={columnCount} class="h-24 text-center text-muted-foreground">
								<p class="text-sm font-medium text-foreground">
									{$t("payments.noPaymentsIn", { values: { period: periodLabel(month) } })}
								</p>
								<p class="text-sm">
									{month ? $t("payments.pickAnotherMonth") : $t("payments.recordFirst")}
								</p>
							</Table.Cell>
						</Table.Row>
					{:else}
						{#each payments as pm (pm.id)}
							<Table.Row>
								{#if visible.date !== false}<Table.Cell>{pm.date}</Table.Cell>{/if}
								{#if visible.renter !== false}<Table.Cell>{pm.renter_name}</Table.Cell>{/if}
								{#if visible.location !== false}<Table.Cell>{pm.location_name}</Table.Cell>{/if}
								{#if visible.building !== false}<Table.Cell>{pm.building_name}</Table.Cell>{/if}
								{#if visible.room !== false}<Table.Cell>{pm.room_name}</Table.Cell>{/if}
								{#if visible.period !== false}<Table.Cell>{pm.bill_period}</Table.Cell>{/if}
								{#if visible.method !== false}<Table.Cell>{$t(`status.method.${pm.method}`)}</Table.Cell>{/if}
								{#if visible.amount !== false}<Table.Cell class="text-right">{idr(pm.amount)}</Table.Cell>{/if}
								<Table.Cell>
									<RowActions
										actions={[
											{
												label: $t("action.details"),
												ariaLabel: $t("common.detailsAria", { values: { name: pm.renter_name } }),
												icon: Info,
												onclick: () => (detail = pm),
											},
											{ label: $t("payments.receipt"), icon: Receipt, onclick: () => openReceipt(pm) },
										]}
									/>
								</Table.Cell>
							</Table.Row>
						{/each}
					{/if}
				</Table.Body>
			</Table.Root>
		{/if}
		{#if !loading && total > 0}
			<TablePagination bind:page={list.page} bind:pageSize={list.pageSize} {total} />
		{/if}
	</div>

	<RecordDetail
		open={detail !== null}
		onOpenChange={(o) => {
			if (!o) detail = null;
		}}
		title={detail ? `Payment — ${detail.renter_name}` : "Payment"}
		description={$t("payments.detailDescription")}
		fields={detail ? detailFields(detail) : []}
	/>

	<Dialog.Root bind:open={openPay}>
		<Dialog.Content>
			<Dialog.Header>
				<Dialog.Title>{$t("payments.record")}</Dialog.Title>
				<Dialog.Description>{$t("payments.recordDescription")}</Dialog.Description>
			</Dialog.Header>
			<div class="grid gap-4 py-4">
				<div class="grid gap-2">
					<Label for="pay-renter">{$t("field.renter")}</Label>
					<FieldCombobox
						id="pay-renter"
						bind:value={payRenter}
						items={renterChoices}
						placeholder={$t("payments.selectRenter")}
						searchPlaceholder={$t("contracts.searchRenters")}
						emptyText={$t("payments.noRenterOutstanding")}
						onchange={() => (payContract = "")}
					/>
				</div>
				{#if renterContracts.length > 1}
					<div class="grid gap-2">
						<Label for="pay-contract">{$t("payments.contract")}</Label>
						<FieldCombobox
							id="pay-contract"
							bind:value={payContract}
							items={contractItems}
							placeholder={$t("payments.selectContract")}
							searchPlaceholder={$t("contracts.searchRooms")}
							emptyText={$t("payments.noContractOutstanding")}
						/>
						<p class="text-muted-foreground text-xs">
							{$t("payments.renterHolds", { values: { count: renterContracts.length } })}
						</p>
					</div>
				{/if}
				{#if paySelected}
					<ContractInfoCard
						contract={paySelected}
						outstanding={paySelected.outstanding}
						selected={payBill
							? {
									period: payBill.period,
									balance: payBill.balance,
									due_date: payBill.due_date,
									due_stage: payBill.due_stage,
								}
							: null}
					/>
				{/if}
				<details class="rounded-none border" bind:open={allocationOpen}>
					<summary class="cursor-pointer px-3 py-2 text-sm font-medium" data-testid="allocation-toggle">
						{$t("payments.allocation", {
							values: {
								value: payBill
									? $t("payments.periodOnly", { values: { period: payBill.period } })
									: $t("payments.oldestFirstInline"),
							},
						})}
					</summary>
					<div class="grid gap-2 border-t p-3">
						<Label for="pay-allocation">{$t("payments.applyTo")}</Label>
						<Select type="single" bind:value={payBillId} items={payAllocationItems} disabled={!paySelected}>
							<SelectTrigger class="w-full" id="pay-allocation"><SelectValue /></SelectTrigger>
							<SelectContent>
								<SelectItem value={FIFO} label={$t("payments.oldestFirst")}>{$t("payments.oldestFirst")}</SelectItem>
								{#each payPeriodItems as item (item.value)}
									<SelectItem value={item.value} label={item.label}>{item.label}</SelectItem>
								{/each}
							</SelectContent>
						</Select>
						<p class="text-muted-foreground text-xs">
							{#if payBill}
								{#if payBill.due_date}
									{$t("payments.paysPeriodOnlyDue", {
										values: { period: payBill.period, amount: idr(payBill.balance), date: payBill.due_date },
									})}
								{:else}
									{$t("payments.paysPeriodOnly", {
										values: { period: payBill.period, amount: idr(payBill.balance) },
									})}
								{/if}
							{:else}
								{$t("payments.appliedOldestFirst")}
							{/if}
						</p>
					</div>
				</details>
				<div class="grid grid-cols-2 gap-4">
					<div class="grid content-start gap-2">
						<Label for="pay-amount">{$t("payments.amountIdr")}</Label>
						<Input.Root
							id="pay-amount"
							type="number"
							min="0"
							bind:value={payAmount}
							oninput={() => (payAmountDirty = true)}
							placeholder="0"
						/>
						{#if payFull > 0 && Number(payAmount ?? 0) !== payFull}
							<button
								type="button"
								class="justify-self-start text-muted-foreground text-xs underline underline-offset-2 hover:text-foreground"
								data-testid="pay-full"
								onclick={() => {
									payAmount = payFull;
									payAmountDirty = false;
								}}
							>
								{$t("payments.useFull", { values: { amount: idr(payFull) } })}
							</button>
						{/if}
					</div>
					<div class="grid content-start gap-2">
						<Label for="pay-method">{$t("payments.method")}</Label>
						<Select
							type="single"
							bind:value={payMethod}
							items={[
								{ value: "cash", label: $t("status.method.cash") },
								{ value: "transfer", label: $t("status.method.transfer") },
							]}
						>
							<SelectTrigger id="pay-method" class="w-full"><SelectValue /></SelectTrigger>
							<SelectContent>
								<SelectItem value="cash" label={$t("status.method.cash")}>{$t("status.method.cash")}</SelectItem>
								<SelectItem value="transfer" label={$t("status.method.transfer")}
									>{$t("status.method.transfer")}</SelectItem
								>
							</SelectContent>
						</Select>
					</div>
				</div>
				<div class="grid grid-cols-2 gap-4">
					<div class="grid content-start gap-2">
						<Label for="pay-date">{$t("field.date")}</Label>
						<DatePicker id="pay-date" bind:value={payDate} placeholder={$t("payments.selectPaymentDate")} />
					</div>
					<div class="grid content-start gap-2">
						<Label for="pay-notes">{$t("payments.notesOptional")}</Label>
						<Input.Root id="pay-notes" type="text" bind:value={payNotes} />
					</div>
				</div>
				{#if payBlockedReason}
					<p class="text-destructive text-sm" data-slot="payment-blocked">{payBlockedReason}</p>
				{/if}
			</div>
			<Dialog.Footer>
				<Button variant="outline" onclick={() => (openPay = false)}>{$t("common.cancel")}</Button>
				<Button onclick={submitPayment} disabled={payBusy || !!payBlockedReason}>
					{payBusy ? $t("common.saving") : $t("payments.record")}
				</Button>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>
	<Dialog.Root
		open={receiptPayment !== null}
		onOpenChange={(o) => {
			if (!o) receiptPayment = null;
		}}
	>
		<Dialog.Content class="sm:max-w-sm">
			<Dialog.Header>
				<Dialog.Title>{$t("payments.receiptTitle")}</Dialog.Title>
			</Dialog.Header>
			{#if receiptPayment}
				<div class="space-y-3 py-2 text-sm">
					<div class="text-center">
						<div class="text-lg font-bold">{$tenant?.tenantName ?? "Kos App"}</div>
						<div class="text-muted-foreground">{$t("payments.receiptTitle")}</div>
					</div>
					<Separator />
					<div class="flex justify-between">
						<span class="text-muted-foreground">{$t("payments.receiptNumber")}</span><span class="font-mono"
							>{receiptPayment.id.slice(-6).toUpperCase()}</span
						>
					</div>
					<div class="flex justify-between">
						<span class="text-muted-foreground">{$t("field.renter")}</span><span>{receiptPayment.renter_name}</span>
					</div>
					<div class="flex justify-between">
						<span class="text-muted-foreground">{$t("field.room")}</span><span>{receiptPayment.room_name}</span>
					</div>
					<div class="flex justify-between">
						<span class="text-muted-foreground">{$t("field.period")}</span><span class="font-mono"
							>{receiptPayment.bill_period}</span
						>
					</div>
					<div class="flex justify-between">
						<span class="text-muted-foreground">{$t("field.date")}</span><span>{receiptPayment.date}</span>
					</div>
					<div class="flex justify-between">
						<span class="text-muted-foreground">{$t("payments.method")}</span><span
							>{$t(`status.method.${receiptPayment.method}`)}</span
						>
					</div>
					<div class="flex justify-between border-t pt-2 text-base font-semibold">
						<span>{$t("field.amount")}</span><span>{idr(receiptPayment.amount)}</span>
					</div>
				</div>
			{/if}
			<Dialog.Footer>
				<Button variant="outline" onclick={() => (receiptPayment = null)}>{$t("common.close")}</Button>
				<Button onclick={() => window.print()}><Printer class="h-4 w-4" /> {$t("payments.print")}</Button>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>
</div>
