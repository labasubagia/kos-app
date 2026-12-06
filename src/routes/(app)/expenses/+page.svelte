<script lang="ts">
	import { onMount } from "svelte";
	import {
		createExpense,
		listBuildingOptions,
		listExpensesPage,
		listLocationOptions,
		removeExpense,
		updateExpense,
	} from "$lib/db";
	import { toast } from "svelte-sonner";
	import { t, locale } from "svelte-i18n";
	import { tenant, businessToday } from "$lib/stores/auth.svelte.ts";
	import { Button } from "$lib/components/ui/button/index.js";
	import { Input } from "$lib/components/ui/input/index.js";
	import { Label } from "$lib/components/ui/label/index.js";
	import EntityDialog from "$lib/components/app/entity-dialog.svelte";
	import RowActions, { actionsColumnClass } from "$lib/components/app/row-actions.svelte";
	import RowActionsSkeleton from "$lib/components/app/row-actions-skeleton.svelte";
	import ListCard from "$lib/components/app/list-card.svelte";
	import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "$lib/components/ui/table/index.js";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import DatePicker from "$lib/components/date-picker.svelte";
	import { Badge } from "$lib/components/ui/badge/index.js";
	import { Pencil, Trash2, Plus, Filter, Info } from "@lucide/svelte";
	import { formatIDR, periodLabel } from "$lib/logic/bills";
	import MonthFilter from "$lib/components/month-filter.svelte";

	import { FieldCombobox, FilterCombobox } from "$lib/components/ui/combobox/index.js";
	import { type SortState } from "$lib/sorting";
	import { debouncedValue } from "$lib/debounced.svelte";
	import FilterBar from "$lib/components/app/filter-bar.svelte";
	import TablePagination from "$lib/components/app/table-pagination.svelte";
	import { createListPage, type PageRequest } from "$lib/list-page.svelte";
	import type { ExpenseCategory } from "$lib/db";
	import RecordDetail from "$lib/components/app/record-detail.svelte";

	type Expense = {
		id: string;
		category: "water" | "electricity" | "maintenance" | "other" | null;
		amount: number;
		date: string;
		notes: string | null;
		location_id: string | null;
		building_id: string | null;
		location_name: string | null;
		building_name: string | null;
	};

	type Category = { value: NonNullable<Expense["category"]>; label: string };
	type Location = { id: string; name: string };
	type Building = { id: string; name: string; locations: { name: string } };

	const CATEGORIES = $derived<Category[]>([
		{ value: "water", label: $t("status.expense.water") },
		{ value: "electricity", label: $t("status.expense.electricity") },
		{ value: "maintenance", label: $t("status.expense.maintenance") },
		{ value: "other", label: $t("status.expense.other") },
	]);

	// The race guard and page clamping live in createListPage; these are the
	// plain names the markup and query read.
	const list = createListPage<Expense>({
		onError: (message) => toast.error($t("expenses.errors.load"), { description: message }),
	});
	const expenses = $derived(list.rows);
	const total = $derived(list.total);
	const page = $derived(list.page);
	const pageSize = $derived(list.pageSize);
	const loading = $derived(list.loading);
	let locations = $state<Location[]>([]);
	let buildings = $state<Building[]>([]);
	// Defaults to the current month; "" means show all months.
	let month = $state(($businessToday ?? "").slice(0, 7));

	const emptyForm = () => ({
		id: "" as string,
		category: "none" as string,
		location_id: "none" as string,
		building_id: "none" as string,
		amount: "" as string,
		date: "" as string,
		notes: "" as string,
	});
	let form = $state(emptyForm());
	let dialogOpen = $state(false);
	let submitting = $state(false);
	let formError = $state("");
	let deletingId = $state<string | null>(null);

	// Buildings the form offers: narrowed by the chosen location, all otherwise.
	const formBuildings = $derived(
		form.location_id === "none"
			? buildings
			: buildings.filter((b) => locations.find((l) => l.id === form.location_id)?.name === b.locations?.name),
	);

	// Picking a location can hide the current building; clear it instead of
	// keeping a value the user can no longer see.
	$effect(() => {
		if (form.building_id !== "none" && !formBuildings.some((b) => b.id === form.building_id)) {
			form.building_id = "none";
		}
	});

	// Only the newest response may touch its state: switching months quickly (or
	// a slow query) must not overwrite fresher data.
	let expensesSeq = 0;
	let linksSeq = 0;

	async function loadLinks() {
		const seq = ++linksSeq;
		const [loc, bld] = await Promise.all([listLocationOptions(), listBuildingOptions()]);
		if (seq !== linksSeq) return;
		if (!loc.error && loc.data) locations = loc.data as unknown as Location[];
		if (!bld.error && bld.data) buildings = bld.data as unknown as Building[];
	}

	onMount(loadLinks);

	function openCreate() {
		form = emptyForm();
		formError = "";
		dialogOpen = true;
	}

	function openEdit(e: Expense) {
		form = {
			id: e.id,
			category: e.category ?? "none",
			location_id: e.location_id ?? "none",
			building_id: e.building_id ?? "none",
			amount: String(e.amount),
			date: e.date,
			notes: e.notes ?? "",
		};
		formError = "";
		dialogOpen = true;
	}

	async function submit() {
		formError = "";
		const amount = Number(form.amount);
		if (!form.amount || !Number.isFinite(amount) || amount <= 0) {
			formError = $t("expenses.errors.amount");
			return;
		}
		const tenantId = $tenant?.tenantId;
		if (!tenantId) {
			formError = $t("expenses.errors.noTenant");
			return;
		}
		submitting = true;
		try {
			const payload = {
				tenant_id: tenantId,
				// The combobox keeps a plain string; the column is an enum (or null).
				category: form.category === "none" ? null : (form.category as ExpenseCategory),
				location_id: form.location_id === "none" ? null : form.location_id,
				building_id: form.building_id === "none" ? null : form.building_id,
				amount,
				date: form.date || undefined,
				notes: form.notes.trim() || null,
			};
			const { error } = form.id ? await updateExpense(form.id, payload) : await createExpense(payload);
			if (error) {
				formError = error.message;
				toast.error(form.id ? $t("expenses.errors.update") : $t("expenses.errors.create"), {
					description: error.message,
				});
				return;
			}
			toast.success(form.id ? $t("expenses.updated") : $t("expenses.created"));
			dialogOpen = false;
			await list.load(loadPage);
		} finally {
			submitting = false;
		}
	}

	async function deleteExpense(e: Expense) {
		deletingId = e.id;
		const { error } = await removeExpense(e.id);
		deletingId = null;
		if (error) {
			toast.error($t("expenses.errors.delete"), { description: error.message });
			return;
		}
		toast.success($t("expenses.deleted"));
		await list.load(loadPage);
	}

	const categoryLabel = (c: Expense["category"]) => CATEGORIES.find((x) => x.value === c)?.label ?? "";
	const idr = formatIDR;
	// The month name in the active language, with "All months" from the catalog.
	const periodText = (p: string) => periodLabel(p, $locale, $t("common.allMonths"));

	// --- Filter state ---
	let filterCategory = $state<string>("");
	let filterLocation = $state<string>("");
	let filterBuilding = $state<string>("");
	let filterSearch = $state("");
	const searchQuery = debouncedValue(() => filterSearch);

	// Derived: unique locations from buildings
	const expenseLocations = $derived(
		Array.from(new Set(buildings.map((b) => b.locations?.name).filter(Boolean))) as string[],
	);

	// Derived: buildings filtered by selected location
	const filteredExpenseBuildings = $derived(
		filterLocation ? buildings.filter((b) => b.locations?.name === filterLocation) : buildings,
	);

	// Changing the location can drop the selected building; clear it so the
	// trigger does not read "All buildings" while a hidden id still filters.
	$effect(() => {
		if (filterBuilding && !filteredExpenseBuildings.some((b) => b.id === filterBuilding)) filterBuilding = "";
	});

	// --- Sort state ---
	type SortKey = "date" | "category" | "location" | "building" | "amount";
	let sorts = $state<SortState<SortKey>[]>([]);

	const SORT_OPTIONS = $derived<{ key: SortKey; label: string }[]>([
		{ key: "date", label: $t("field.date") },
		{ key: "category", label: $t("field.category") },
		{ key: "location", label: $t("field.location") },
		{ key: "building", label: $t("field.building") },
		{ key: "amount", label: $t("field.amount") },
	]);

	// ---- column visibility + detail ----
	const COLUMNS = $derived([
		{ key: "category", label: $t("field.category") },
		{ key: "date", label: $t("field.date"), locked: true },
		{ key: "place", label: $t("expenses.placeLabel") },
		{ key: "amount", label: $t("field.amount") },
		{ key: "notes", label: $t("field.notes") },
	]);
	let visible = $state<Record<string, boolean>>({
		date: true,
		category: true,
		place: true,
		amount: true,
		notes: true,
	});
	let detail = $state<Expense | null>(null);
	const detailFields = (e: Expense) => [
		{ label: $t("field.category"), value: categoryLabel(e.category) },
		{ label: $t("field.date"), value: e.date },
		{ label: $t("field.location"), value: e.location_name },
		{ label: $t("field.building"), value: e.building_name },
		{ label: $t("field.amount"), value: idr(e.amount) },
		{ label: $t("field.notes"), value: e.notes, full: true },
		{ label: $t("expenses.expenseId"), value: e.id, mono: true, full: true },
	];

	function clearFilters() {
		filterSearch = "";
		filterCategory = "";
		filterLocation = "";
		filterBuilding = "";
		month = "";
	}

	function hasActiveFilters() {
		return (
			month !== "" || filterSearch !== "" || filterCategory !== "" || filterLocation !== "" || filterBuilding !== ""
		);
	}

	const query = $derived({
		page,
		pageSize,
		month,
		search: searchQuery(),
		category: filterCategory,
		location: filterLocation,
		buildingId: filterBuilding,
		sorts,
	});

	const loadPage = (request: PageRequest) =>
		listExpensesPage({ ...query, page: request.page, pageSize: request.pageSize });

	$effect(() => {
		void list.load(loadPage);
	});

	// A filter or sort change starts again from the first page.
	const filterSignature = $derived(
		JSON.stringify([month, searchQuery(), filterCategory, filterLocation, filterBuilding, sorts]),
	);
	let lastSignature = "";
	$effect(() => {
		if (filterSignature === lastSignature) return;
		lastSignature = filterSignature;
		// Only the filter/sort inputs are read here, so paging never re-triggers this.
		list.resetPage();
	});
</script>

<svelte:head><title>{$t("expenses.title")}</title></svelte:head>
<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">{$t("expenses.title")}</h1>
			<p class="text-sm text-muted-foreground">{$t("expenses.subtitle")}</p>
		</div>
	</div>

	<FilterBar
		activeFilters={hasActiveFilters()}
		activeCount={(month ? 1 : 0) +
			(filterSearch ? 1 : 0) +
			(filterCategory ? 1 : 0) +
			(filterLocation ? 1 : 0) +
			(filterBuilding ? 1 : 0)}
		onClear={clearFilters}
		bind:sorts
		sortOptions={SORT_OPTIONS}
		bind:visible
		columns={COLUMNS}
		storageKey="kos.columns.expenses"
	>
		{#snippet searchField()}
			<Input
				id="filter-search"
				bind:value={filterSearch}
				placeholder={$t("expenses.searchPlaceholder")}
				aria-label={$t("expenses.searchAria")}
			/>
		{/snippet}
		{#snippet fields()}
			<div>
				<Label for="expense-filter-month" class="text-sm font-medium">{$t("field.month")}</Label>
				<MonthFilter
					id="expense-filter-month"
					bind:value={month}
					onchange={() => list.resetPage()}
					allowAll={true}
					class="w-full"
				/>
			</div>
			<div>
				<Label for="expense-filter-category" class="text-sm font-medium">{$t("field.category")}</Label>
				<FilterCombobox
					id="expense-filter-category"
					bind:value={filterCategory}
					items={[
						{ value: "", label: $t("expenses.allCategories") },
						...CATEGORIES.map((c) => ({ value: c.value, label: c.label })),
					]}
					placeholder={$t("expenses.allCategories")}
				/>
			</div>
			<div>
				<Label for="expense-filter-location" class="text-sm font-medium">{$t("field.location")}</Label>
				<FilterCombobox
					id="expense-filter-location"
					bind:value={filterLocation}
					items={[
						{ value: "", label: $t("common.allLocations") },
						...expenseLocations.map((l) => ({ value: l, label: l })),
					]}
					placeholder={$t("common.allLocations")}
				/>
			</div>
			<div>
				<Label for="expense-filter-building" class="text-sm font-medium">{$t("field.building")}</Label>
				<FilterCombobox
					id="expense-filter-building"
					bind:value={filterBuilding}
					items={[
						{ value: "", label: $t("common.allBuildings") },
						...filteredExpenseBuildings.map((b) => ({ value: b.id, label: `${b.name} (${b.locations.name})` })),
					]}
					placeholder={$t("common.allBuildings")}
				/>
			</div>
		{/snippet}
		{#snippet actions()}
			<Button size="sm" onclick={openCreate}><Plus class="h-4 w-4" /> {$t("expenses.add")}</Button>
		{/snippet}
	</FilterBar>

	<ListCard
		{loading}
		{total}
		filtered={hasActiveFilters()}
		filteredTitle={$t("expenses.filteredTitle")}
		filteredText={$t("list.filteredText")}
		emptyTitle={$t("expenses.emptyTitle", { values: { period: periodText(month) } })}
		emptyText={month ? $t("payments.pickAnotherMonth") : $t("expenses.emptyText")}
		onClear={clearFilters}
		bind:page={list.page}
		bind:pageSize={list.pageSize}
	>
		{#snippet skeleton()}
			<Table>
				<TableBody>
					{#each [1, 2, 3] as _}
						<TableRow>
							{#each COLUMNS.filter((c) => visible[c.key] !== false) as col (col.key)}
								<TableCell class={col.key === "amount" ? "text-right" : ""}>
									<Skeleton class="ml-auto h-4 w-20" />
								</TableCell>
							{/each}
							<TableCell><RowActionsSkeleton count={3} /></TableCell>
						</TableRow>
					{/each}
				</TableBody>
			</Table>
		{/snippet}
		{#snippet table()}
			<Table>
				<TableHeader>
					<TableRow>
						{#if visible.category !== false}<TableHead>{$t("field.category")}</TableHead>{/if}
						{#if visible.date !== false}<TableHead>{$t("field.date")}</TableHead>{/if}
						{#if visible.place !== false}<TableHead>{$t("expenses.placeLabel")}</TableHead>{/if}
						{#if visible.amount !== false}<TableHead class="text-right">{$t("field.amount")}</TableHead>{/if}
						{#if visible.notes !== false}<TableHead>{$t("field.notes")}</TableHead>{/if}
						<TableHead class={actionsColumnClass(3)}>{$t("field.actions")}</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{#each expenses as e (e.id)}
						<TableRow>
							{#if visible.category !== false}
								<TableCell>
									{#if e.category}
										<Badge variant="secondary">{categoryLabel(e.category)}</Badge>
									{:else}
										<span class="text-muted-foreground">—</span>
									{/if}
								</TableCell>
							{/if}
							{#if visible.date !== false}<TableCell>{e.date}</TableCell>{/if}
							{#if visible.place !== false}
								<TableCell class="max-w-xs truncate text-muted-foreground">
									{e.building_name ? `${e.building_name} (${e.location_name ?? "-"})` : (e.location_name ?? "-")}
								</TableCell>
							{/if}
							{#if visible.amount !== false}<TableCell class="text-right font-medium">{idr(e.amount)}</TableCell>{/if}
							{#if visible.notes !== false}<TableCell class="text-muted-foreground">{e.notes ?? "-"}</TableCell>{/if}
							<TableCell>
								<RowActions
									actions={[
										{ label: $t("action.details"), icon: Info, onclick: () => (detail = e) },
										{ label: $t("action.edit"), icon: Pencil, onclick: () => openEdit(e) },
										{
											label: $t("action.delete"),
											icon: Trash2,
											tone: "destructive",
											disabled: deletingId === e.id,
											onclick: () => deleteExpense(e),
										},
									]}
								/>
							</TableCell>
						</TableRow>
					{/each}
				</TableBody>
			</Table>
		{/snippet}
	</ListCard>
</div>

<RecordDetail
	open={detail !== null}
	onOpenChange={(o) => {
		if (!o) detail = null;
	}}
	title={detail ? $t("expenses.detailHeading", { values: { date: detail.date } }) : $t("expenses.detailTitle")}
	description={$t("expenses.detailDescription")}
	fields={detail ? detailFields(detail) : []}
/>

<EntityDialog
	bind:open={dialogOpen}
	title={form.id ? $t("expenses.edit") : $t("expenses.add")}
	description={form.id ? $t("expenses.editDescription") : $t("expenses.addDescription")}
	error={formError}
	{submitting}
	isEdit={!!form.id}
	size="md"
	layout="grid"
	saveLabel={$t("expenses.saveLabel")}
	createLabel={$t("expenses.createLabel")}
	onsubmit={submit}
>
	{#snippet fields()}
		<div class="grid gap-2">
			<Label for="exp-category">{$t("expenses.categoryOptional")}</Label>
			<FieldCombobox
				id="exp-category"
				bind:value={form.category}
				items={[
					{ value: "none", label: $t("expenses.noCategory") },
					...CATEGORIES.map((c) => ({ value: c.value, label: c.label })),
				]}
				placeholder={$t("expenses.noCategory")}
				searchPlaceholder={$t("expenses.searchCategories")}
			/>
		</div>

		<div class="grid gap-2">
			<Label for="exp-location">{$t("expenses.locationOptional")}</Label>
			<FieldCombobox
				id="exp-location"
				bind:value={form.location_id}
				items={[{ value: "none", label: "None" }, ...locations.map((l) => ({ value: l.id, label: l.name }))]}
				placeholder={$t("expenses.none")}
				searchPlaceholder="Search locations..."
			/>
		</div>

		<div class="grid gap-2">
			<Label for="exp-building">{$t("expenses.buildingOptional")}</Label>
			<FieldCombobox
				id="exp-building"
				bind:value={form.building_id}
				items={[
					{ value: "none", label: "None" },
					...formBuildings.map((b) => ({ value: b.id, label: b.name, hint: b.locations?.name })),
				]}
				placeholder={$t("expenses.none")}
				searchPlaceholder="Search buildings..."
			/>
		</div>

		<div class="grid gap-2">
			<Label for="expense-amount">{$t("expenses.amountIdr")}</Label>
			<Input id="expense-amount" type="number" min="0" step="any" bind:value={form.amount} placeholder="0" />
		</div>

		<div class="grid gap-2">
			<Label for="expense-date">{$t("field.date")}</Label>
			<DatePicker id="expense-date" bind:value={form.date} />
		</div>

		<div class="grid gap-2">
			<Label for="expense-notes">{$t("field.notes")}</Label>
			<Input id="expense-notes" bind:value={form.notes} placeholder={$t("expenses.notesPlaceholder")} />
		</div>
	{/snippet}
</EntityDialog>
