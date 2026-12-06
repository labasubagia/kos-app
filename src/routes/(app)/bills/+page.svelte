<script lang="ts">
	import { onMount } from "svelte";
	import {
		deleteBill,
		generateBills,
		getArrearsSummary,
		listActiveContractDetails,
		listArrearsPage,
		listBilledContractIds,
		listBillsPage,
		listPlacementOptions,
		listRenters,
	} from "$lib/db";
	import * as Table from "$lib/components/ui/table";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import { Label } from "$lib/components/ui/label/index.js";
	import { FieldCombobox, FilterCombobox } from "$lib/components/ui/combobox/index.js";
	import ContractInfoCard from "$lib/components/contract-info-card.svelte";
	import { Button } from "$lib/components/ui/button/index.js";
	import { Badge } from "$lib/components/ui/badge/index.js";
	import * as Dialog from "$lib/components/ui/dialog";
	import * as Input from "$lib/components/ui/input";
	import { Plus, Trash2, Info, AlertTriangle } from "@lucide/svelte";
	import { toast } from "svelte-sonner";
	import { t, locale } from "svelte-i18n";
	import { formatIDR, isWithinStayWindow, periodLabel } from "$lib/logic/bills";
	import { tenant, businessToday } from "$lib/stores/auth.svelte";
	import MonthFilter from "$lib/components/month-filter.svelte";
	import { type SortState } from "$lib/sorting";
	import { debouncedValue } from "$lib/debounced.svelte";
	import FilterBar from "$lib/components/app/filter-bar.svelte";
	import ListCard from "$lib/components/app/list-card.svelte";
	import TablePagination from "$lib/components/app/table-pagination.svelte";
	import { createListPage, type PageRequest } from "$lib/list-page.svelte";
	import RecordDetail from "$lib/components/app/record-detail.svelte";
	import RowActions, { actionsColumnClass } from "$lib/components/app/row-actions.svelte";
	import RowActionsSkeleton from "$lib/components/app/row-actions-skeleton.svelte";

	import { Filter } from "@lucide/svelte";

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

	type ContractOption = {
		id: string;
		renter_name: string;
		room_name: string;
		building_name: string;
		location_name: string;
		monthly_rent: number;
		start_date: string;
		end_date: string | null;
	};

	// Status tone follows what needs attention: a red badge is a bill asking for
	// money, a paid bill stays quiet instead of competing with it (a solid primary
	// badge made fully settled rows the loudest thing in the table).
	const statusVariant = { unpaid: "destructive", partial: "secondary", paid: "outline" } as const;

	// The race guard and page clamping live in createListPage; these are the
	// plain names the markup and query read.
	const list = createListPage<Bill>({
		onError: (message) => toast.error($t("bills.errors.load"), { description: message }),
	});
	const bills = $derived(list.rows);
	const total = $derived(list.total);
	const page = $derived(list.page);
	const pageSize = $derived(list.pageSize);
	const loading = $derived(list.loading);
	let generating = $state(false);
	// The preview doubles as the confirmation: one click can create a whole month
	// of money rows, and a bill cannot be edited afterwards (only deleted).
	let confirmGenerate = $state(false);
	// What the last run did, so the outcome lives on the page instead of a toast
	// that disappears before the owner can read it.
	let generateResult = $state<{ period: string; created: number; covered: number } | null>(null);
	let constBill = $state<Bill | null>(null);
	let contractOptions = $state<ContractOption[]>([]);
	let deleting = $state(false);
	// Selected billing period (YYYY-MM); bills exist per month, so no "all" option here.
	// The initial month is the business's, from the auth store (#224).
	const businessMonth = $derived(($businessToday ?? "").slice(0, 7));
	let selectedMonth = $state(($businessToday ?? "").slice(0, 7));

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
	let filterSearch = $state("");
	const searchQuery = debouncedValue(() => filterSearch);
	let sorts = $state<SortState<SortKey>[]>([]);

	function hasActiveFilters() {
		return (
			filterSearch !== "" ||
			filterRenter !== "" ||
			filterLocation !== "" ||
			filterBuilding !== "" ||
			filterRoom !== "" ||
			filterStatus !== ""
		);
	}

	// The arrears table follows the renter/location/building/room filters and the
	// search only, so its empty state must not blame a status filter it never applies.
	function hasArrearsFilters() {
		return (
			filterSearch !== "" || filterRenter !== "" || filterLocation !== "" || filterBuilding !== "" || filterRoom !== ""
		);
	}

	function clearFilters() {
		filterSearch = "";
		filterRenter = "";
		filterLocation = "";
		filterBuilding = "";
		filterRoom = "";
		filterStatus = "";
	}
	// Sort options
	const SORT_OPTIONS = $derived<{ key: SortKey; label: string }[]>([
		{ key: "period", label: $t("field.period") },
		{ key: "renter", label: $t("field.renter") },
		{ key: "location", label: $t("field.location") },
		{ key: "building", label: $t("field.building") },
		{ key: "room", label: $t("field.room") },
		{ key: "amount", label: $t("field.amount") },
		{ key: "paid", label: $t("field.paid") },
		{ key: "balance", label: $t("field.balance") },
		{ key: "status", label: $t("field.status") },
	]);

	// ---- column visibility + detail ----
	const COLUMNS = $derived([
		{ key: "period", label: $t("field.period"), locked: true },
		{ key: "renter", label: $t("field.renter") },
		{ key: "location", label: $t("field.location"), hint: $t("bills.wideScreens") },
		{ key: "building", label: $t("field.building"), hint: $t("bills.wideScreens") },
		{ key: "room", label: $t("field.room") },
		{ key: "due", label: $t("field.due") },
		{ key: "amount", label: $t("field.amount") },
		{ key: "paid", label: $t("field.paid"), hint: $t("bills.wideScreens") },
		{ key: "balance", label: $t("field.balance") },
		{ key: "status", label: $t("field.status") },
	]);
	let visible = $state<Record<string, boolean>>({
		period: true,
		renter: true,
		location: true,
		building: true,
		room: true,
		due: true,
		amount: true,
		paid: true,
		balance: true,
		status: true,
	});
	let detail = $state<Bill | null>(null);
	const detailFields = (b: Bill) => [
		{ label: $t("field.period"), value: b.period, mono: true },
		{ label: $t("field.renter"), value: b.renter_name },
		{ label: $t("field.location"), value: b.location_name },
		{ label: $t("field.building"), value: b.building_name },
		{ label: $t("field.room"), value: b.room_name },
		{ label: $t("field.dueDate"), value: b.due_date },
		{ label: $t("field.amount"), value: formatIDR(b.amount) },
		{ label: $t("field.paid"), value: formatIDR(b.paid) },
		{ label: $t("field.balance"), value: formatIDR(b.balance) },
		{ label: $t("field.status"), value: $t(`status.bill.${b.status}`) },
		{ label: $t("bills.billId"), value: b.id, mono: true, full: true },
	];

	// Derived filter options
	const renterNames = $derived(renterOptions.map((r) => r.name).toSorted());
	const billLocations = $derived([...new Set(placements.map((p) => p.location_name))].toSorted());
	const billBuildings = $derived(
		[
			...new Set(
				placements.filter((p) => !filterLocation || p.location_name === filterLocation).map((p) => p.building_name),
			),
		].toSorted(),
	);
	const billRooms = $derived(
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
	const billStatuses = ["unpaid", "partial", "paid"] as const;
	// The month name in the active language, with "All months" from the catalog.
	const periodText = (p: string) => periodLabel(p, $locale, $t("common.allMonths"));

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
		search: searchQuery(),
		renter: filterRenter,
		location: filterLocation,
		building: filterBuilding,
		room: filterRoom,
		status: filterStatus,
		sorts,
	});

	const loadPage = (request: PageRequest) =>
		listBillsPage({ ...query, page: request.page, pageSize: request.pageSize });

	// What generation would cover, from the contracts already loaded for the Add-bill
	// picker — no extra query, and the number the owner confirms is the number the
	// function sees.
	const coveredContracts = $derived(
		contractOptions.filter((c) => isWithinStayWindow(selectedMonth, c.start_date, c.end_date)),
	);
	const generatePreview = $derived({
		count: coveredContracts.length,
		total: coveredContracts.reduce((sum, c) => sum + Number(c.monthly_rent), 0),
	});

	function generateResultMessage(result: { period: string; created: number; covered: number }) {
		const label = periodText(result.period);
		if (result.created > 0) return $t("bills.generated", { values: { count: result.created, period: label } });
		if (result.covered === 0) return $t("bills.nothingToBill", { values: { period: label } });
		return $t("bills.alreadyBilled", { values: { period: label } });
	}

	async function loadOptions() {
		const [{ data: cs }, { data: p }, { data: rn }] = await Promise.all([
			listActiveContractDetails(),
			listPlacementOptions(),
			listRenters(),
		]);
		contractOptions = (cs ?? []) as unknown as ContractOption[];
		placements = (p ?? []) as unknown as Placement[];
		renterOptions = (rn ?? []) as { id: string; name: string }[];
	}

	$effect(() => {
		void list.load(loadPage);
	});

	// A filter or sort change starts again from the first page.
	const filterSignature = $derived(
		JSON.stringify([
			selectedMonth,
			searchQuery(),
			filterRenter,
			filterLocation,
			filterBuilding,
			filterRoom,
			filterStatus,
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

	// ---- arrears ----
	// Past-due bills across every period. The month filter deliberately does not
	// apply: an overdue bill from three months ago is exactly what this table is
	// for, and the selected month would hide it. Paged like the month table; the
	// header figures come from Postgres so they cover the whole arrears set rather
	// than the rows on screen.
	const arrearsList = createListPage<Bill>({
		onError: (message) => toast.error($t("bills.errors.loadArrears"), { description: message }),
	});
	const arrears = $derived(arrearsList.rows);
	const arrearsTotal = $derived(arrearsList.total);
	const arrearsLoading = $derived(arrearsList.loading);
	let arrearsCount = $state(0);
	let arrearsBalance = $state(0);

	const arrearsQuery = $derived({
		search: searchQuery(),
		renter: filterRenter,
		location: filterLocation,
		building: filterBuilding,
		room: filterRoom,
	});

	// Arrears ignore the month and status filters, so only their own filters start
	// the table again from page 1; a month or status change leaves the page alone.
	const arrearsSignature = $derived(JSON.stringify(arrearsQuery));
	let lastArrearsSignature = "";
	$effect(() => {
		if (arrearsSignature === lastArrearsSignature) return;
		lastArrearsSignature = arrearsSignature;
		arrearsList.resetPage();
	});

	// Only the newest summary response may set the header figures.
	let summarySeq = 0;

	async function loadArrearsSummary(next: typeof arrearsQuery) {
		const seq = ++summarySeq;
		const { data: row, error } = await getArrearsSummary(next);
		if (seq !== summarySeq) return;
		if (error) {
			// A failing total must not hide the rows that did load.
			toast.error($t("bills.errors.loadArrearsTotal"), { description: error.message });
			return;
		}
		arrearsCount = Number(row?.bill_count ?? 0);
		arrearsBalance = Number(row?.total_balance ?? 0);
	}

	const loadArrearsPage = (request: PageRequest) =>
		listArrearsPage({ ...arrearsQuery, page: request.page, pageSize: request.pageSize });

	// Refresh both the page and the header figures, e.g. after generating or
	// deleting a bill.
	const refreshArrears = () => Promise.all([arrearsList.load(loadArrearsPage), loadArrearsSummary(arrearsQuery)]);

	$effect(() => {
		void arrearsList.load(loadArrearsPage);
	});

	$effect(() => {
		void loadArrearsSummary(arrearsQuery);
	});

	function openGenerate() {
		if (!selectedMonth) return;
		// Only pre-check once the contract options have loaded; otherwise a slow
		// load would wrongly report that nothing covers the month.
		if (contractOptions.length > 0 && generatePreview.count === 0) {
			toast.error($t("bills.errors.noContractCovers", { values: { period: periodText(selectedMonth) } }));
			return;
		}
		confirmGenerate = true;
	}

	async function runGenerate() {
		const period = selectedMonth;
		const covered = generatePreview.count;
		confirmGenerate = false;
		generating = true;
		const { data, error } = await generateBills({ p_period: period, p_tenant_id: $tenant?.tenantId });
		generating = false;
		if (error) {
			toast.error(error.message);
			return;
		}
		const created = Number(data ?? 0);
		generateResult = { period, created, covered };
		if (created > 0) {
			toast.success($t("bills.generated", { values: { count: created, period: periodText(period) } }));
		}
		// A new bill can be past due already (due date = check-in day), so the
		// arrears table has to refresh too.
		await Promise.all([list.load(loadPage), refreshArrears()]);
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
		toast.success($t("bills.deletedFor", { values: { period: constBill.period } }));
		constBill = null;
		await Promise.all([list.load(loadPage), refreshArrears()]);
	}

	// ---- add single bill dialog ----
	let addBillOpen = $state(false);
	let addContract = $state("");
	let addPeriod = $state("");
	let billedContractIds = $state<string[]>([]);
	let addBusy = $state(false);

	const addContractItems = $derived(
		contractOptions.map((c) => ({
			value: c.id,
			label: c.renter_name,
			hint: c.room_name,
		})),
	);
	const addSelected = $derived(contractOptions.find((c) => c.id === addContract) ?? null);

	// Why the chosen contract cannot be billed for the chosen period, if it can't.
	const addBlockedReason = $derived.by(() => {
		if (!addSelected) return "";
		if (!isWithinStayWindow(addPeriod, addSelected.start_date, addSelected.end_date)) {
			return `${addSelected.renter_name} is not staying in ${addPeriod}.`;
		}
		if (billedContractIds.includes(addSelected.id)) {
			return `A bill for ${addPeriod} already exists for this contract.`;
		}
		return "";
	});

	// Only the newest period's response may set the list, so flipping the month
	// quickly cannot leave a stale "already billed" warning behind.
	let billedSeq = 0;
	async function loadBilledContracts(period: string) {
		const seq = ++billedSeq;
		if (!period) {
			billedContractIds = [];
			return;
		}
		const { data, error } = await listBilledContractIds(period);
		if (seq !== billedSeq) return;
		if (error) {
			// The RPC still refuses duplicates; the card just cannot warn first.
			toast.error($t("bills.errors.checkExisting"), { description: error.message });
			billedContractIds = [];
			return;
		}
		billedContractIds = data ?? [];
	}

	function openAddBill() {
		addContract = "";
		// Default to the month the list is showing; the dialog can change it.
		addPeriod = selectedMonth || businessMonth;
		void loadBilledContracts(addPeriod);
		addBillOpen = true;
	}

	function changeAddPeriod(period: string) {
		addPeriod = period;
		void loadBilledContracts(period);
	}

	async function submitAddBill() {
		if (!addContract) {
			toast.error($t("bills.errors.selectContract"));
			return;
		}
		if (addBlockedReason) {
			toast.error(addBlockedReason);
			return;
		}
		addBusy = true;
		const { error } = await generateBills({ p_period: addPeriod, p_contract_id: addContract });
		addBusy = false;
		if (error) {
			toast.error(error.message);
			return;
		}
		toast.success($t("bills.addedFor", { values: { period: addPeriod } }));
		addBillOpen = false;
		await Promise.all([list.load(loadPage), refreshArrears()]);
	}
</script>

<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">{$t("bills.title")}</h1>
			<p class="text-sm text-muted-foreground">{$t("bills.subtitle")}</p>
		</div>
	</div>

	<!-- Toolbar: filters + sort on the left, generation controls on the right -->
	<FilterBar
		activeFilters={hasActiveFilters()}
		activeCount={(filterSearch ? 1 : 0) +
			(filterRenter ? 1 : 0) +
			(filterLocation ? 1 : 0) +
			(filterBuilding ? 1 : 0) +
			(filterRoom ? 1 : 0) +
			(filterStatus ? 1 : 0)}
		onClear={clearFilters}
		bind:sorts
		sortOptions={SORT_OPTIONS}
		bind:visible
		columns={COLUMNS}
		storageKey="kos.columns.bills"
	>
		{#snippet searchField()}
			<Input.Root
				id="filter-search"
				bind:value={filterSearch}
				placeholder={$t("bills.searchPlaceholder")}
				aria-label={$t("bills.searchAria")}
			/>
		{/snippet}
		{#snippet fields()}
			<div>
				<Label for="bl-renter" class="text-sm font-medium">{$t("field.renter")}</Label>
				<FilterCombobox
					id="bl-renter"
					bind:value={filterRenter}
					items={[{ value: "", label: $t("common.allRenters") }, ...renterNames.map((n) => ({ value: n, label: n }))]}
					placeholder={$t("common.allRenters")}
				/>
			</div>
			<div>
				<Label for="bl-location" class="text-sm font-medium">{$t("field.location")}</Label>
				<FilterCombobox
					id="bl-location"
					bind:value={filterLocation}
					items={[
						{ value: "", label: $t("common.allLocations") },
						...billLocations.map((l) => ({ value: l, label: l })),
					]}
					placeholder={$t("common.allLocations")}
				/>
			</div>
			<div>
				<Label for="bl-building" class="text-sm font-medium">{$t("field.building")}</Label>
				<FilterCombobox
					id="bl-building"
					bind:value={filterBuilding}
					items={[
						{ value: "", label: $t("common.allBuildings") },
						...billBuildings.map((b) => ({ value: b, label: b })),
					]}
					placeholder={$t("common.allBuildings")}
				/>
			</div>
			<div>
				<Label for="bl-room" class="text-sm font-medium">{$t("field.room")}</Label>
				<FilterCombobox
					id="bl-room"
					bind:value={filterRoom}
					items={[{ value: "", label: $t("common.allRooms") }, ...billRooms.map((r) => ({ value: r, label: r }))]}
					placeholder={$t("common.allRooms")}
				/>
			</div>
			<div>
				<Label for="bl-status" class="text-sm font-medium">{$t("field.status")}</Label>
				<FilterCombobox
					id="bl-status"
					bind:value={filterStatus}
					items={[
						{ value: "", label: $t("common.allStatuses") },
						...billStatuses.map((s) => ({ value: s, label: $t(`status.bill.${s}`) })),
					]}
					placeholder={$t("common.allStatuses")}
				/>
			</div>
		{/snippet}
		{#snippet actions()}
			<div class="flex flex-wrap items-center gap-2">
				<MonthFilter
					bind:value={selectedMonth}
					allowAll={false}
					onchange={() => {
						// The outcome belongs to the month it was run for; switching months
						// must not leave it sitting above a table scoped to another month.
						generateResult = null;
						list.resetPage();
					}}
					class="h-8"
				/>
				<Button size="sm" onclick={openGenerate} disabled={generating || !selectedMonth}>
					{generating
						? $t("bills.generating")
						: $t("bills.generate", { values: { period: periodText(selectedMonth) } })}
				</Button>
				<Button size="sm" variant="outline" onclick={openAddBill} disabled={contractOptions.length === 0}>
					<Plus class="h-4 w-4" />
					{$t("bills.addBill")}
				</Button>
			</div>
		{/snippet}
	</FilterBar>

	{#if generateResult}
		<div
			class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-muted/40 px-4 py-2 text-sm"
			data-testid="generate-result"
		>
			<span role="status">{generateResultMessage(generateResult)}</span>
			<button
				type="button"
				class="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
				onclick={() => (generateResult = null)}
			>
				Dismiss
			</button>
		</div>
	{/if}

	<!-- One row renderer for both tables: the arrears table reuses the month
	     table's columns, detail dialog, delete action and visibility choices.
	     Below `sm` only Period/Renter/Balance/Actions remain — the rest move into
	     the renter cell's second line — so a phone never has to scroll a table
	     sideways to find the amount owed. -->
	{#snippet billHeadRow()}
		{#if visible.period !== false}<Table.Head class="h-10 w-20 px-1.5">{$t("field.period")}</Table.Head>{/if}
		{#if visible.renter !== false}<Table.Head class="h-10 w-24 px-1.5 sm:w-32">{$t("field.renter")}</Table.Head>{/if}
		{#if visible.location !== false}<Table.Head class="hidden h-10 w-18 px-1.5 xl:table-cell"
				>{$t("field.location")}</Table.Head
			>{/if}
		{#if visible.building !== false}<Table.Head class="hidden h-10 w-18 px-1.5 xl:table-cell"
				>{$t("field.building")}</Table.Head
			>{/if}
		{#if visible.room !== false}<Table.Head class="hidden h-10 w-16 px-1.5 sm:table-cell">{$t("field.room")}</Table.Head
			>{/if}
		{#if visible.due !== false}<Table.Head class="hidden h-10 w-24 px-1.5 md:table-cell">{$t("field.due")}</Table.Head
			>{/if}
		{#if visible.amount !== false}<Table.Head class="hidden h-10 w-28 px-1.5 text-right md:table-cell"
				>{$t("field.amount")}</Table.Head
			>{/if}
		{#if visible.paid !== false}<Table.Head class="hidden h-10 w-28 px-1.5 text-right xl:table-cell"
				>{$t("field.paid")}</Table.Head
			>{/if}
		{#if visible.balance !== false}<Table.Head class="h-10 w-24 px-1.5 text-right sm:w-28"
				>{$t("field.balance")}</Table.Head
			>{/if}
		{#if visible.status !== false}<Table.Head class="hidden h-10 w-20 px-1.5 sm:table-cell"
				>{$t("field.status")}</Table.Head
			>{/if}
	{/snippet}

	{#snippet billRow(b: Bill)}
		{#if visible.period !== false}<Table.Cell class="px-1.5 py-2 font-mono tabular-nums">{b.period}</Table.Cell>{/if}
		{#if visible.renter !== false}
			<Table.Cell class="px-1.5 py-2">
				<p class="truncate font-medium" title={b.renter_name}>{b.renter_name}</p>
				<p class="truncate text-xs text-muted-foreground sm:hidden" title={`${b.room_name} · due ${b.due_date}`}>
					{b.room_name} · due {b.due_date}
				</p>
			</Table.Cell>
		{/if}
		{#if visible.location !== false}<Table.Cell
				class="hidden truncate px-1.5 py-2 xl:table-cell"
				title={b.location_name || "-"}>{b.location_name || "-"}</Table.Cell
			>{/if}
		{#if visible.building !== false}<Table.Cell
				class="hidden truncate px-1.5 py-2 xl:table-cell"
				title={b.building_name || "-"}>{b.building_name || "-"}</Table.Cell
			>{/if}
		{#if visible.room !== false}<Table.Cell class="hidden truncate px-1.5 py-2 sm:table-cell" title={b.room_name}
				>{b.room_name}</Table.Cell
			>{/if}
		{#if visible.due !== false}<Table.Cell class="hidden px-1.5 py-2 tabular-nums md:table-cell"
				>{b.due_date}</Table.Cell
			>{/if}
		{#if visible.amount !== false}<Table.Cell class="hidden px-1.5 py-2 text-right tabular-nums md:table-cell"
				>{formatIDR(b.amount)}</Table.Cell
			>{/if}
		{#if visible.paid !== false}<Table.Cell
				class="hidden px-1.5 py-2 text-right tabular-nums text-muted-foreground xl:table-cell"
				>{formatIDR(b.paid)}</Table.Cell
			>{/if}
		{#if visible.balance !== false}<Table.Cell class="px-1.5 py-2 text-right font-medium tabular-nums"
				>{formatIDR(b.balance)}</Table.Cell
			>{/if}
		{#if visible.status !== false}
			<Table.Cell class="hidden px-1.5 py-2 sm:table-cell">
				<Badge variant={statusVariant[b.status]} class="capitalize">{$t(`status.bill.${b.status}`)}</Badge>
			</Table.Cell>
		{/if}
		<Table.Cell class="px-1.5 py-2">
			<RowActions
				actions={[
					{
						label: $t("action.details"),
						ariaLabel: $t("common.detailsAria", { values: { name: b.renter_name } }),
						icon: Info,
						onclick: () => (detail = b),
					},
					{
						label: $t("action.delete"),
						ariaLabel: $t("bills.deleteAria", { values: { period: b.period } }),
						icon: Trash2,
						tone: "destructive",
						onclick: () => (constBill = b),
					},
				]}
			/>
		</Table.Cell>
	{/snippet}

	<!-- Arrears: every past-due bill, across all periods. The selected month is
	     irrelevant here on purpose, so the header says so. -->
	<div class="rounded-2xl border bg-card" data-testid="arrears-card">
		<div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b px-2 py-2">
			<div class="flex min-w-0 items-center gap-2">
				<AlertTriangle class="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
				<h2 class="text-sm font-semibold">{$t("bills.arrearsTitle")}</h2>
				{#if arrearsLoading}
					<Skeleton class="h-5 w-32" />
				{:else}
					<span class="truncate text-sm text-muted-foreground" data-testid="arrears-summary">
						{$t("field.billCount", { values: { count: arrearsCount } })} ·
						<span class="font-semibold text-destructive tabular-nums">{formatIDR(arrearsBalance)}</span>
					</span>
				{/if}
			</div>
			<p class="text-xs text-muted-foreground">{$t("bills.arrearsScope")}</p>
		</div>

		{#if arrearsLoading}
			<Table.Root>
				<Table.Body>
					{#each [1, 2, 3] as _}
						<Table.Row>
							{#each COLUMNS.filter((c) => visible[c.key] !== false) as col (col.key)}
								<Table.Cell
									class={["amount", "paid", "balance"].includes(col.key) ? "px-1.5 py-2 text-right" : "px-1.5 py-2"}
								>
									<Skeleton class="h-4 w-16" />
								</Table.Cell>
							{/each}
							<Table.Cell class="px-1.5 py-2"><RowActionsSkeleton count={2} /></Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		{:else if arrearsTotal === 0}
			<div class="flex h-20 items-center justify-center text-sm text-muted-foreground">
				{hasArrearsFilters() ? $t("bills.noArrearsFiltered") : $t("bills.noArrears")}
			</div>
		{:else}
			<Table.Root class="table-fixed" data-testid="arrears-table">
				<Table.Header>
					<Table.Row>
						{@render billHeadRow()}
						<Table.Head class={`${actionsColumnClass(2, "compact")} h-10 px-1.5`}>{$t("field.actions")}</Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#each arrears as b (b.id)}
						<Table.Row>{@render billRow(b)}</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
			<TablePagination bind:page={arrearsList.page} bind:pageSize={arrearsList.pageSize} total={arrearsTotal} />
		{/if}
	</div>

	<ListCard
		{loading}
		{total}
		heading={$t("bills.title")}
		note={$t("bills.note", { values: { period: periodText(selectedMonth) } })}
		filtered={hasActiveFilters()}
		filteredTitle={$t("bills.filteredTitle")}
		filteredText={$t("list.filteredText")}
		emptyTitle={$t("bills.emptyTitle")}
		emptyText={$t("bills.emptyText", { values: { period: periodText(selectedMonth) } })}
		onClear={clearFilters}
		bind:page={list.page}
		bind:pageSize={list.pageSize}
	>
		{#snippet skeleton()}
			<Table.Root>
				<Table.Body>
					{#each [1, 2, 3] as _}
						<Table.Row>
							{#each COLUMNS.filter((c) => visible[c.key] !== false) as col (col.key)}
								<Table.Cell
									class={["amount", "paid", "balance"].includes(col.key) ? "px-1.5 py-2 text-right" : "px-1.5 py-2"}
								>
									<Skeleton class="h-4 w-16" />
								</Table.Cell>
							{/each}
							<Table.Cell class="px-1.5 py-2"><RowActionsSkeleton count={2} /></Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		{/snippet}
		{#snippet table()}
			<Table.Root class="table-fixed" data-testid="bills-table">
				<Table.Header>
					<Table.Row>
						{@render billHeadRow()}
						<Table.Head class={`${actionsColumnClass(2, "compact")} h-10 px-1.5`}>{$t("field.actions")}</Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#each bills as b (b.id)}
						<Table.Row>{@render billRow(b)}</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		{/snippet}
	</ListCard>

	<RecordDetail
		open={detail !== null}
		onOpenChange={(o) => {
			if (!o) detail = null;
		}}
		title={detail
			? $t("bills.detailHeading", { values: { period: detail.period, renter: detail.renter_name } })
			: $t("bills.detailTitle")}
		description={$t("bills.detailDescription")}
		fields={detail ? detailFields(detail) : []}
	/>

	<Dialog.Root bind:open={confirmGenerate}>
		<Dialog.Content class="sm:max-w-md">
			<Dialog.Header>
				<Dialog.Title
					>{$t("bills.generateConfirmTitle", { values: { period: periodText(selectedMonth) } })}</Dialog.Title
				>
				<Dialog.Description>
					{#if generatePreview.count === 0}
						{$t("bills.generateNothing", { values: { period: periodText(selectedMonth) } })}
					{:else}
						{$t("bills.generateCount", {
							values: { count: generatePreview.count, total: formatIDR(generatePreview.total) },
						})}
					{/if}
				</Dialog.Description>
			</Dialog.Header>
			<p class="text-xs text-muted-foreground">
				{$t("bills.generateSafeNote")}
			</p>
			<Dialog.Footer>
				<Button variant="outline" onclick={() => (confirmGenerate = false)}>{$t("common.cancel")}</Button>
				<Button onclick={runGenerate} disabled={generating || generatePreview.count === 0}>
					{generating ? $t("bills.generating") : $t("bills.generateBills")}
				</Button>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>

	<Dialog.Root bind:open={addBillOpen}>
		<Dialog.Content class="sm:max-w-md">
			<Dialog.Header>
				<Dialog.Title>{$t("bills.addBill")}</Dialog.Title>
				<Dialog.Description>{$t("bills.addBillDescription")}</Dialog.Description>
			</Dialog.Header>
			<div class="grid gap-4">
				<div class="grid gap-2">
					<Label for="bill-period">{$t("field.period")}</Label>
					<MonthFilter id="bill-period" value={addPeriod} allowAll={false} onchange={changeAddPeriod} class="w-full" />
				</div>
				<div class="grid gap-2">
					<Label for="bill-contract">{$t("bills.contract")}</Label>
					<FieldCombobox
						id="bill-contract"
						bind:value={addContract}
						items={addContractItems}
						placeholder={$t("contracts.selectRenter")}
						searchPlaceholder={$t("contracts.searchRenters")}
						emptyText={$t("bills.noActiveContract")}
					/>
				</div>
				{#if addSelected}
					<ContractInfoCard contract={addSelected} notice={addBlockedReason} tone="warning" />
				{/if}
			</div>
			<Dialog.Footer>
				<Button variant="outline" onclick={() => (addBillOpen = false)}>{$t("common.cancel")}</Button>
				<Button onclick={submitAddBill} disabled={addBusy || !addContract || !!addBlockedReason}>
					{addBusy ? $t("bills.adding") : $t("bills.addBill")}
				</Button>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>

	<Dialog.Root
		open={constBill !== null}
		onOpenChange={(o) => {
			if (!o) constBill = null;
		}}
	>
		<Dialog.Content class="sm:max-w-sm">
			<Dialog.Header>
				<Dialog.Title>{$t("bills.deleteTitle")}</Dialog.Title>
				<Dialog.Description>
					{$t("bills.deleteBody", { values: { period: constBill?.period ?? "" } })}
				</Dialog.Description>
			</Dialog.Header>
			<Dialog.Footer>
				<Button variant="outline" onclick={() => (constBill = null)}>{$t("common.cancel")}</Button>
				<Button onclick={removeBill} disabled={deleting}
					>{deleting ? $t("common.deleting") : $t("action.delete")}</Button
				>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>
</div>
