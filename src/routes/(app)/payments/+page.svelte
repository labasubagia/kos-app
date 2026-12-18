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
	} from "$lib/db";
	import { Receipt, Filter, X, Info } from "@lucide/svelte";
	import { businessToday } from "$lib/stores/auth.svelte.ts";
	import * as Table from "$lib/components/ui/table";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import * as Input from "$lib/components/ui/input";
	import { Label } from "$lib/components/ui/label/index.js";
	import { FilterCombobox } from "$lib/components/ui/combobox/index.js";
	import MonthFilter from "$lib/components/month-filter.svelte";
	import { Button } from "$lib/components/ui/button/index.js";
	import RecordPaymentDialog from "$lib/components/record-payment-dialog.svelte";
	import PaymentResultBar from "$lib/components/payment-result-bar.svelte";
	import PaymentReceiptDialog from "$lib/components/payment-receipt-dialog.svelte";

	import { toast } from "svelte-sonner";
	import { t } from "svelte-i18n";
	import { formatIDR, periodLabel } from "$lib/logic/bills";
	import {
		buildPayableContracts,
		type PayableContract,
		type PayableContractSource,
		type PaymentRow,
	} from "$lib/logic/payments";
	import { type SortState } from "$lib/sorting";
	import { debouncedValue } from "$lib/debounced.svelte";
	import FilterBar from "$lib/components/app/filter-bar.svelte";
	import TablePagination from "$lib/components/app/table-pagination.svelte";
	import { createListPage, type PageRequest } from "$lib/list-page.svelte";
	import RecordDetail from "$lib/components/app/record-detail.svelte";
	import RowActions, { actionsColumnClass } from "$lib/components/app/row-actions.svelte";
	import RowActionsSkeleton from "$lib/components/app/row-actions-skeleton.svelte";

	type Placement = {
		id: string;
		name: string;
		building_id: string;
		building_name: string;
		location_name: string;
	};

	// The billing period a bill belongs to is a calendar month in the owner's
	// timezone, so one value serves the whole page.
	const currentPeriod = $derived(($businessToday ?? "").slice(0, 7));

	// The race guard and page clamping live in createListPage; these are the
	// plain names the markup and query read.
	const list = createListPage<PaymentRow>({
		onError: (message) => toast.error($t("payments.errors.load"), { description: message }),
	});
	const payments = $derived(list.rows);
	const total = $derived(list.total);
	const page = $derived(list.page);
	const pageSize = $derived(list.pageSize);
	const loading = $derived(list.loading);
	let contracts = $state<PayableContract[]>([]);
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
	let detail = $state<PaymentRow | null>(null);
	const detailFields = (p: PaymentRow) => [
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
		const rows = (c.data ?? []) as unknown as PayableContractSource[];
		// The phone comes from the renters list, not the contract view: the column is
		// already on `renters`, so the picker gets a disambiguator without a view
		// migration the deploying bundle would otherwise depend on.
		const phoneByRenter = new Map(
			((rn.data ?? []) as { id: string; phone: string | null }[]).map((r) => [r.id, r.phone]),
		);
		contracts = buildPayableContracts(rows, currentPeriod, phoneByRenter);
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
	let openPay = $state(false);
	// What the last run booked, so the outcome (and, when it can name them, every
	// receipt) outlives the dialog. `record_payment` returns the rows it wrote, oldest
	// bill first: one for a pinned period, several for FIFO (#191).
	let payResult = $state<{ renter: string; amount: number; payments: PaymentRow[] } | null>(null);
	let receiptPayment = $state<PaymentRow | null>(null);

	function openRecord() {
		payResult = null;
		openPay = true;
	}

	// The dialog makes no data call: this handler runs the RPC and reads the rows it
	// wrote, in allocation order (#191). `Array.isArray` also narrows the untyped
	// RPC's error shape.
	async function submitRecord(input: {
		p_contract_id: string;
		p_amount: number;
		p_method: "cash" | "transfer";
		p_date?: string;
		p_notes: string | null;
		p_bill_id: string | null;
	}) {
		const { data: idsRaw, error } = await recordPayment(input);
		if (error) return { error: error.message, payments: [] as PaymentRow[] };
		const ids = Array.isArray(idsRaw) ? idsRaw : [];
		const { data: rows } = ids.length ? await listPaymentsByIds(ids) : { data: [] };
		const byId = new Map(((rows ?? []) as unknown as PaymentRow[]).map((p) => [p.id, p]));
		const booked = ids.map((id) => byId.get(id)).filter((p): p is PaymentRow => !!p);
		return { error: null, payments: booked };
	}

	async function onBooked(result: { renter: string; amount: number; payments: PaymentRow[] }) {
		payResult = result;
		await Promise.all([list.load(loadPage), loadOptions()]);
	}

	// A run that returned no ids cannot name a receipt, so the outcome offers the
	// filtered list instead of guessing which row to print.
	function showResultRenter() {
		if (!payResult) return;
		filterRenter = payResult.renter;
		payResult = null;
	}

	function openReceipt(p: PaymentRow) {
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
		<PaymentResultBar
			result={payResult}
			onDismiss={() => (payResult = null)}
			onPrint={openReceipt}
			onViewPayments={showResultRenter}
		/>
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

	<RecordPaymentDialog
		bind:open={openPay}
		{contracts}
		defaultDate={$businessToday ?? ""}
		onRecord={submitRecord}
		{onBooked}
	/>
	<PaymentReceiptDialog payment={receiptPayment} onClose={() => (receiptPayment = null)} />
</div>
