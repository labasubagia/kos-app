<script lang="ts">
	import { onMount } from "svelte";
	import {
		createExpense,
		listBuildingOptions,
		listExpensesPage,
		listLocationOptions,
		removeExpense,
		updateExpense
	} from "$lib/db";
	import { toast } from "svelte-sonner";
	import { tenant } from "$lib/stores/auth.svelte.ts";
	import { Button } from "$lib/components/ui/button/index.js";
	import { Input } from "$lib/components/ui/input/index.js";
	import { Label } from "$lib/components/ui/label/index.js";
	import {
		Dialog,
		DialogContent,
		DialogDescription,
		DialogFooter,
		DialogHeader,
		DialogTitle
	} from "$lib/components/ui/dialog/index.js";
	import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "$lib/components/ui/table/index.js";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import DatePicker from "$lib/components/date-picker.svelte";
	import { Badge } from "$lib/components/ui/badge/index.js";
	import { Pencil, Trash2, Plus, X, Filter, Info } from "@lucide/svelte";
	import { formatIDR, periodKey, periodLabel } from "$lib/logic/bills";
	import MonthFilter from "$lib/components/month-filter.svelte";
	import { Popover, PopoverContent, PopoverTrigger } from "$lib/components/ui/popover/index.js";
	import { FieldCombobox, FilterCombobox } from "$lib/components/ui/combobox/index.js";
	import { type SortState } from "$lib/sorting";
	import SortMenu from "$lib/components/ui/sort-menu.svelte";
	import TablePagination from "$lib/components/ui/table-pagination.svelte";
	import { DEFAULT_PAGE_SIZE, clampPage } from "$lib/list-query";
	import type { ExpenseCategory } from "$lib/db";
	import ColumnMenu from "$lib/components/ui/column-menu.svelte";
	import RecordDetail from "$lib/components/ui/record-detail.svelte";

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

	const CATEGORIES: Category[] = [
		{ value: "water", label: "Water" },
		{ value: "electricity", label: "Electricity" },
		{ value: "maintenance", label: "Maintenance" },
		{ value: "other", label: "Other" }
	];

	let expenses = $state<Expense[]>([]);
	let locations = $state<Location[]>([]);
	let buildings = $state<Building[]>([]);
	let total = $state(0);
	let page = $state(1);
	let pageSize = $state(DEFAULT_PAGE_SIZE);
	let loading = $state(true);
	// Defaults to the current month; "" means show all months.
	let month = $state(periodKey(new Date()));

	const emptyForm = () => ({
		id: "" as string,
		category: "none" as string,
		location_id: "none" as string,
		building_id: "none" as string,
		amount: "" as string,
		date: "" as string,
		notes: "" as string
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
			: buildings.filter(
					(b) => locations.find((l) => l.id === form.location_id)?.name === b.locations?.name
				)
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
			notes: e.notes ?? ""
		};
		formError = "";
		dialogOpen = true;
	}

	async function submit() {
		formError = "";
		const amount = Number(form.amount);
		if (!form.amount || !Number.isFinite(amount) || amount <= 0) {
			formError = "Amount must be a number greater than 0.";
			return;
		}
		const tenantId = $tenant?.tenantId;
		if (!tenantId) {
			formError = "No workspace selected.";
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
				notes: form.notes.trim() || null
			};
			const { error } = form.id
				? await updateExpense(form.id, payload)
				: await createExpense(payload);
			if (error) {
				formError = error.message;
				toast.error(form.id ? "Failed to update expense" : "Failed to add expense", {
					description: error.message
				});
				return;
			}
			toast.success(form.id ? "Expense updated" : "Expense added");
			dialogOpen = false;
			await loadList(query);
		} finally {
			submitting = false;
		}
	}

	async function deleteExpense(e: Expense) {
		deletingId = e.id;
		const { error } = await removeExpense(e.id);
		deletingId = null;
		if (error) {
			toast.error("Failed to delete expense", { description: error.message });
			return;
		}
		toast.success("Expense deleted");
		await loadList(query);
	}

	const categoryLabel = (c: Expense["category"]) => CATEGORIES.find((x) => x.value === c)?.label ?? "";
	const idr = formatIDR;

	// --- Filter state ---
	let filterCategory = $state<string>("");
	let filterLocation = $state<string>("");
	let filterBuilding = $state<string>("");

	// Derived: unique locations from buildings
	const expenseLocations = $derived(
		Array.from(new Set(buildings.map((b) => b.locations?.name).filter(Boolean))) as string[]
	);

	// Derived: buildings filtered by selected location
	const filteredExpenseBuildings = $derived(
		filterLocation ? buildings.filter((b) => b.locations?.name === filterLocation) : buildings
	);

	// Changing the location can drop the selected building; clear it so the
	// trigger does not read "All buildings" while a hidden id still filters.
	$effect(() => {
		if (filterBuilding && !filteredExpenseBuildings.some((b) => b.id === filterBuilding)) filterBuilding = "";
	});

	// --- Sort state ---
	type SortKey = "date" | "category" | "location" | "building" | "amount";
	let sorts = $state<SortState<SortKey>[]>([]);

	const SORT_OPTIONS: { key: SortKey; label: string }[] = [
		{ key: "date", label: "Date" },
		{ key: "category", label: "Category" },
		{ key: "location", label: "Location" },
		{ key: "building", label: "Building" },
		{ key: "amount", label: "Amount" }
	];

	// ---- column visibility + detail ----
	const COLUMNS = [
		{ key: "category", label: "Category" },
		{ key: "date", label: "Date", locked: true },
		{ key: "place", label: "Location / Building" },
		{ key: "amount", label: "Amount" },
		{ key: "notes", label: "Notes" }
	];
	let visible = $state<Record<string, boolean>>({
		date: true,
		category: true,
		place: true,
		amount: true,
		notes: true
	});
	let detail = $state<Expense | null>(null);
	const detailFields = (e: Expense) => [
		{ label: "Category", value: categoryLabel(e.category) },
		{ label: "Date", value: e.date },
		{ label: "Location", value: e.location_name },
		{ label: "Building", value: e.building_name },
		{ label: "Amount", value: idr(e.amount) },
		{ label: "Notes", value: e.notes, full: true },
		{ label: "Expense ID", value: e.id, mono: true, full: true }
	];

	function clearFilters() {
		filterCategory = "";
		filterLocation = "";
		filterBuilding = "";
		month = "";
	}

	function hasActiveFilters() {
		return month !== "" || filterCategory !== "" || filterLocation !== "" || filterBuilding !== "";
	}

	const query = $derived({
		page,
		pageSize,
		month,
		category: filterCategory,
		location: filterLocation,
		buildingId: filterBuilding,
		sorts
	});

	async function loadList(next: typeof query) {
		const seq = ++expensesSeq;
		try {
			const { data, count, error } = await listExpensesPage({
				month: next.month,
				category: next.category,
				location: next.location,
				buildingId: next.buildingId,
				sorts: next.sorts,
				page: next.page,
				pageSize: next.pageSize
			});
			if (seq !== expensesSeq) return;
			if (error) {
				toast.error("Failed to load expenses", { description: error.message });
				return;
			}
			expenses = (data ?? []) as Expense[];
			total = count ?? 0;
			if (expenses.length === 0 && total > 0 && next.page > 1) {
				page = clampPage(next.page, total, next.pageSize);
			}
		} finally {
			if (seq === expensesSeq) loading = false;
		}
	}

	$effect(() => {
		void loadList(query);
	});

	// A filter or sort change starts again from the first page.
	const filterSignature = $derived(JSON.stringify([month, filterCategory, filterLocation, filterBuilding, sorts]));
	let lastSignature = "";
	$effect(() => {
		if (filterSignature === lastSignature) return;
		lastSignature = filterSignature;
		// Only the filter/sort inputs are read here, so paging never re-triggers this.
		page = 1;
	});
</script>

<svelte:head><title>Expenses</title></svelte:head>
<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">Expenses</h1>
			<p class="text-sm text-muted-foreground">Record operating costs — utilities, maintenance, and more</p>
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
									{(month?1:0)+(filterCategory?1:0)+(filterLocation?1:0)+(filterBuilding?1:0)}
								</Badge>
							{/if}
						</Button>
					{/snippet}
				</PopoverTrigger>
				<PopoverContent class="w-80 p-4" side="bottom" align="end">
					<div class="space-y-4">
						<div>
							<Label class="text-sm font-medium">Month</Label>
							<MonthFilter bind:value={month} onchange={() => (page = 1)} allowAll={true} class="w-full" />
						</div>
						<div>
							<Label class="text-sm font-medium">Category</Label>
							<FilterCombobox bind:value={filterCategory} items={[{value: "", label: "All categories"}, ...CATEGORIES.map(c => ({value: c.value, label: c.label}))]} placeholder="All categories" />
						</div>
						<div>
							<Label class="text-sm font-medium">Location</Label>
							<FilterCombobox bind:value={filterLocation} items={[{value: "", label: "All locations"}, ...expenseLocations.map(l => ({value: l, label: l}))]} placeholder="All locations" />
						</div>
						<div>
							<Label class="text-sm font-medium">Building</Label>
							<FilterCombobox bind:value={filterBuilding} items={[{value: "", label: "All buildings"}, ...filteredExpenseBuildings.map(b => ({value: b.id, label: `${b.name} (${b.locations.name})`}))]} placeholder="All buildings" />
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
			<ColumnMenu bind:visible options={COLUMNS} storageKey="kos.columns.expenses" />
		</div>

		<Button size="sm" onclick={openCreate}><Plus class="h-4 w-4" /> Add expense</Button>
	</div>

		<div class="rounded-2xl border bg-card">
			{#if loading}
				<Table>
					<TableBody>
						{#each [1, 2, 3] as _}
							<TableRow>
								{#each COLUMNS.filter((c) => visible[c.key] !== false) as col (col.key)}
									<TableCell class={col.key === "amount" ? "text-right" : ""}>
										<Skeleton class="ml-auto h-4 w-20" />
									</TableCell>
								{/each}
								<TableCell class="text-right"><Skeleton class="ml-auto h-4 w-14" /></TableCell>
							</TableRow>
						{/each}
					</TableBody>
				</Table>
			{:else if total === 0 && hasActiveFilters()}
				<div class="flex flex-col items-center gap-1 p-10 text-center">
					<p class="text-sm font-medium">No expenses match your filters</p>
					<p class="text-sm text-muted-foreground">Try adjusting or clearing the filters.</p>
					<Button variant="outline" size="sm" class="mt-2" onclick={clearFilters}>
						<X class="h-4 w-4 mr-2" /> Clear filters
					</Button>
				</div>
			{:else if total === 0}
				<div class="flex flex-col items-center gap-1 p-10 text-center">
					<p class="text-sm font-medium">No expenses in {periodLabel(month)}</p>
					<p class="text-sm text-muted-foreground">
						{month ? "Pick another month or show all months." : "Use \"Add expense\" to record one."}
					</p>
				</div>
		{:else}
			<Table>
				<TableHeader>
					<TableRow>
						{#if visible.category !== false}<TableHead>Category</TableHead>{/if}
						{#if visible.date !== false}<TableHead>Date</TableHead>{/if}
						{#if visible.place !== false}<TableHead>Location / Building</TableHead>{/if}
						{#if visible.amount !== false}<TableHead class="text-right">Amount</TableHead>{/if}
						{#if visible.notes !== false}<TableHead>Notes</TableHead>{/if}
						<TableHead class="text-right">Actions</TableHead>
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
									{e.building_name ? `${e.building_name} (${e.location_name ?? "-"})` : e.location_name ?? "-"}
								</TableCell>
							{/if}
							{#if visible.amount !== false}<TableCell class="text-right font-medium">{idr(e.amount)}</TableCell>{/if}
							{#if visible.notes !== false}<TableCell class="text-muted-foreground">{e.notes ?? "-"}</TableCell>{/if}
							<TableCell class="text-right">
								<div class="flex justify-end gap-1">
									<Button variant="ghost" size="sm" onclick={() => (detail = e)} title="Details">
										<Info class="h-4 w-4" />
									</Button>
									<Button variant="ghost" size="sm" onclick={() => openEdit(e)} title="Edit">
										<Pencil class="h-4 w-4" />
									</Button>
									<Button variant="ghost" size="sm" onclick={() => deleteExpense(e)} disabled={deletingId === e.id} title="Delete">
										<Trash2 class="h-4 w-4" />
									</Button>
								</div>
							</TableCell>
						</TableRow>
					{/each}
				</TableBody>
			</Table>
		{/if}
		{#if !loading && total > 0}
			<TablePagination bind:page bind:pageSize {total} />
		{/if}
	</div>
</div>

<RecordDetail
	open={detail !== null}
	onOpenChange={(o) => {
		if (!o) detail = null;
	}}
	title={detail ? `Expense ${detail.date}` : "Expense"}
	description="Expense details"
	fields={detail ? detailFields(detail) : []}
/>

<Dialog bind:open={dialogOpen}>
	<DialogContent class="sm:max-w-md">
		<DialogHeader>
			<DialogTitle>{form.id ? "Edit expense" : "Add expense"}</DialogTitle>
			<DialogDescription>
				{form.id ? "Update the expense details below." : "Record an operating cost (utilities, maintenance, etc.)."}
			</DialogDescription>
		</DialogHeader>

		<div class="grid gap-4">
			<div class="grid gap-2">
				<Label for="exp-category">Category (optional)</Label>
				<FieldCombobox
					id="exp-category"
					bind:value={form.category}
					items={[
						{ value: "none", label: "No category" },
						...CATEGORIES.map((c) => ({ value: c.value, label: c.label }))
					]}
					placeholder="No category"
					searchPlaceholder="Search categories..."
				/>
			</div>

			<div class="grid gap-2">
				<Label for="exp-location">Location (optional)</Label>
				<FieldCombobox
					id="exp-location"
					bind:value={form.location_id}
					items={[
						{ value: "none", label: "None" },
						...locations.map((l) => ({ value: l.id, label: l.name }))
					]}
					placeholder="None"
					searchPlaceholder="Search locations..."
				/>
			</div>

			<div class="grid gap-2">
				<Label for="exp-building">Building (optional)</Label>
				<FieldCombobox
					id="exp-building"
					bind:value={form.building_id}
					items={[
						{ value: "none", label: "None" },
						...formBuildings.map((b) => ({ value: b.id, label: b.name, hint: b.locations?.name }))
					]}
					placeholder="None"
					searchPlaceholder="Search buildings..."
				/>
			</div>

			<div class="grid gap-2">
				<Label>Amount (IDR)</Label>
				<Input type="number" min="0" step="any" bind:value={form.amount} placeholder="0" />
			</div>

			<div class="grid gap-2">
				<Label>Date</Label>
				<DatePicker bind:value={form.date} />
			</div>

			<div class="grid gap-2">
				<Label>Notes</Label>
				<Input bind:value={form.notes} placeholder="Optional (e.g. PLN bill, plumbing repair)" />
			</div>

			{#if formError}
				<p class="text-sm text-destructive">{formError}</p>
			{/if}
		</div>

		<DialogFooter>
			<Button variant="outline" onclick={() => (dialogOpen = false)}>Cancel</Button>
			<Button onclick={submit} disabled={submitting}>{submitting ? "Saving…" : form.id ? "Save" : "Add"}</Button>
		</DialogFooter>
	</DialogContent>
</Dialog>
