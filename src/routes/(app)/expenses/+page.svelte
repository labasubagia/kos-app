<script lang="ts">
	import { onMount } from "svelte";
	import { createExpense, listBuildingOptions, listExpenses, listLocationOptions, removeExpense, updateExpense } from "$lib/db";
	import { toast } from "svelte-sonner";
	import { tenant } from "$lib/stores/auth.svelte.ts";
	import { Button } from "$lib/components/ui/button/index.js";
	import { Input } from "$lib/components/ui/input/index.js";
	import { Label } from "$lib/components/ui/label/index.js";
	import {
		Select,
		SelectContent,
		SelectItem,
		SelectTrigger,
		SelectValue
	} from "$lib/components/ui/select/index.js";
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
	import { Pencil, Trash2, Plus, ChevronUp, ChevronDown, ArrowUpDown, ArrowUp, ArrowDown, X, Filter } from "@lucide/svelte";
	import { formatIDR, periodKey, periodLabel } from "$lib/logic/bills";
	import MonthFilter from "$lib/components/month-filter.svelte";
	import { Popover, PopoverContent, PopoverTrigger } from "$lib/components/ui/popover/index.js";

	type Expense = {
		id: string;
		category: "water" | "electricity" | "maintenance" | "other" | null;
		amount: number;
		date: string;
		notes: string | null;
		location_id: string | null;
		building_id: string | null;
		locations: { id: string; name: string } | null;
		buildings: { id: string; name: string; locations: { name: string } } | null;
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

	// Only the newest response may touch its state: switching months quickly (or
	// a slow mount fetch) must not overwrite fresher data.
	let expensesSeq = 0;
	let linksSeq = 0;

	async function load() {
		const seq = ++expensesSeq;
		loading = true;
		try {
			const { data, error } = await listExpenses(month || undefined);
			if (seq !== expensesSeq) return;
			if (error) {
				toast.error("Failed to load expenses", { description: error.message });
				return;
			}
			expenses = (data ?? []) as unknown as Expense[];
		} finally {
			// The newest load owns the flag, so a superseded response cannot clear it.
			if (seq === expensesSeq) loading = false;
		}
	}

	async function changeMonth() {
		await load();
	}

	async function loadLinks() {
		const seq = ++linksSeq;
		const [loc, bld] = await Promise.all([listLocationOptions(), listBuildingOptions()]);
		if (seq !== linksSeq) return;
		if (!loc.error && loc.data) locations = loc.data as unknown as Location[];
		if (!bld.error && bld.data) buildings = bld.data as unknown as Building[];
	}

	onMount(async () => {
		try {
			await Promise.all([load(), loadLinks()]);
		} finally {
			loading = false;
		}
	});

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
		submitting = true;
		try {
			const payload = {
				tenant_id: $tenant?.tenantId,
				category: form.category === "none" ? null : form.category,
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
			await load();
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
		await load();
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
		filterLocation
			? buildings.filter((b) => b.locations?.name === filterLocation)
			: buildings
	);

	// --- Sort state ---
	type SortKey = "date" | "category" | "location" | "building" | "amount";
	type SortDir = "asc" | "desc";
	let sorts = $state<{ key: SortKey; dir: SortDir }[]>([]);

	function moveSort(index: number, delta: number) {
		const newIndex = index + delta;
		if (newIndex < 0 || newIndex >= sorts.length) return;
		const next = [...sorts];
		[next[index], next[newIndex]] = [next[newIndex], next[index]];
		sorts = next;
	}

	function sortValue(expense: Expense, key: SortKey): string | number {
		switch (key) {
			case "date":
				return expense.date;
			case "category":
				return expense.category ?? "";
			case "location":
				return expense.locations?.name ?? "";
			case "building":
				return expense.buildings?.name ?? "";
			case "amount":
				return expense.amount;
		}
	}

	const SORT_OPTIONS: { key: SortKey; label: string }[] = [
		{ key: "date", label: "Date" },
		{ key: "category", label: "Category" },
		{ key: "location", label: "Location" },
		{ key: "building", label: "Building" },
		{ key: "amount", label: "Amount" }
	];

	function addSort(key: SortKey) {
		if (!sorts.some((s) => s.key === key)) {
			sorts = [...sorts, { key, dir: "asc" }];
		}
	}

	function removeSort(key: SortKey) {
		sorts = sorts.filter((s) => s.key !== key);
	}

	function toggleSortDir(key: SortKey) {
		sorts = sorts.map((s) => (s.key === key ? { ...s, dir: s.dir === "asc" ? "desc" : "asc" } : s));
	}

	function clearSorts() {
		sorts = [];
	}

	function getSortDir(key: SortKey): SortDir | null {
		return sorts.find((s) => s.key === key)?.dir ?? null;
	}

	async function clearFilters() {
		filterCategory = "";
		filterLocation = "";
		filterBuilding = "";
		if (month !== "") {
			month = "";
			await load();
		}
	}

	function hasActiveFilters() {
		return month !== "" || filterCategory !== "" || filterLocation !== "" || filterBuilding !== "";
	}

	// Derived: filtered and sorted expenses
	const visibleExpenses = $derived(
		expenses
			.filter((e) => {
				if (filterCategory && e.category !== filterCategory) return false;
				if (filterLocation && e.locations?.name !== filterLocation) return false;
				if (filterBuilding && e.building_id !== filterBuilding) return false;
				return true;
			})
			.toSorted((a, b) => {
				for (const s of sorts) {
					const av = sortValue(a, s.key);
					const bv = sortValue(b, s.key);
					if (av !== bv) {
						const cmp = av > bv ? 1 : -1;
						return s.dir === "asc" ? cmp : -cmp;
					}
				}
				return 0;
			})
	);
</script>

<svelte:head><title>Expenses</title></svelte:head>
<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">Expenses</h1>
			<p class="text-sm text-muted-foreground">Record operating costs — utilities, maintenance, and more</p>
		</div>
		<div class="flex flex-wrap items-center gap-2 sm:justify-end">
			<Button onclick={openCreate}><Plus class="h-4 w-4" /> Add expense</Button>
		</div>
	</div>

	<!-- Toolbar: Filter + Sort -->
	<div class="flex flex-wrap items-center gap-2">
		<Popover>
				<PopoverTrigger>
					{#snippet child({ props })}
						<Button variant="outline" size="sm" {...props} class="gap-2">
							<Filter class="h-4 w-4" />
							Filter
							{#if hasActiveFilters()}
								<Badge variant="secondary" class="ml-1 h-5 px-1.5 text-xs">
									{ (month ? 1 : 0) + (filterCategory ? 1 : 0) + (filterLocation ? 1 : 0) + (filterBuilding ? 1 : 0) }
								</Badge>
							{/if}
						</Button>
					{/snippet}
				</PopoverTrigger>
				<PopoverContent class="w-80 p-4" side="bottom" align="end">
					<div class="space-y-4">
						<div>
							<Label for="filter-month" class="text-xs font-medium">Month</Label>
							<MonthFilter bind:value={month} onchange={changeMonth} allowAll={true} />
						</div>
						<div>
							<Label for="filter-category" class="text-xs font-medium">Category</Label>
							<Select
								type="single"
								bind:value={filterCategory}
								items={[{value: "", label: "All categories"}, ...CATEGORIES.map(c => ({value: c.value, label: c.label}))]}
							>
								<SelectTrigger id="filter-category" class="w-full mt-1">
									<SelectValue placeholder="All categories" />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="">All categories</SelectItem>
									{#each CATEGORIES as cat (cat.value)}
										<SelectItem value={cat.value} label={cat.label}>{cat.label}</SelectItem>
									{/each}
								</SelectContent>
							</Select>
						</div>
						<div>
							<Label for="filter-location" class="text-xs font-medium">Location</Label>
							<Select
								type="single"
								bind:value={filterLocation}
								items={[{value: "", label: "All locations"}, ...expenseLocations.map(l => ({value: l, label: l}))]}
							>
								<SelectTrigger id="filter-location" class="w-full mt-1">
									<SelectValue placeholder="All locations" />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="">All locations</SelectItem>
									{#each expenseLocations as loc (loc)}
										<SelectItem value={loc} label={loc}>{loc}</SelectItem>
									{/each}
								</SelectContent>
							</Select>
						</div>
						<div>
							<Label for="filter-building" class="text-xs font-medium">Building</Label>
							<Select
								type="single"
								bind:value={filterBuilding}
								items={[{value: "", label: "All buildings"}, ...filteredExpenseBuildings.map(b => ({value: b.id, label: `${b.name} (${b.locations.name})`}))]}
							>
								<SelectTrigger id="filter-building" class="w-full mt-1">
									<SelectValue placeholder="All buildings" />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="">All buildings</SelectItem>
									{#each filteredExpenseBuildings as b (b.id)}
										<SelectItem value={b.id} label={`${b.name} (${b.locations.name})`}>{b.name} ({b.locations.name})</SelectItem>
									{/each}
								</SelectContent>
							</Select>
						</div>
						{#if hasActiveFilters()}
							<Button variant="ghost" size="sm" class="w-full" onclick={clearFilters}>
								<X class="h-4 w-4 mr-2" /> Clear all filters
							</Button>
						{/if}
					</div>
				</PopoverContent>
			</Popover>

			<Popover>
				<PopoverTrigger>
					{#snippet child({ props })}
						<Button variant="outline" size="sm" {...props} class="gap-2">
							<ArrowUpDown class="h-4 w-4" />
							Sort
							{#if sorts.length > 0}
								<Badge variant="secondary" class="ml-1 h-5 px-1.5 text-xs">{sorts.length}</Badge>
							{/if}
						</Button>
					{/snippet}
				</PopoverTrigger>
				<PopoverContent class="w-80 p-4" side="bottom" align="end">
					{#if sorts.length > 0}
						<div>
							<p class="px-2 py-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
								Applied sorts (priority order)
							</p>
							{#each sorts as s, i (s.key)}
								<div class="flex items-center gap-2 px-2 py-1.5">
									<Button
										variant="ghost"
										size="icon-sm"
										class="h-6 w-6 p-0 cursor-pointer opacity-50 hover:opacity-100 disabled:opacity-20 disabled:cursor-not-allowed"
										onclick={() => moveSort(i, -1)}
										disabled={i === 0}
										aria-label="Move up"
									>
										<ChevronUp class="h-3.5 w-3.5" />
									</Button>
									<Button
										variant="ghost"
										size="icon-sm"
										class="h-6 w-6 p-0 cursor-pointer opacity-50 hover:opacity-100 disabled:opacity-20 disabled:cursor-not-allowed"
										onclick={() => moveSort(i, 1)}
										disabled={i === sorts.length - 1}
										aria-label="Move down"
									>
										<ChevronDown class="h-3.5 w-3.5" />
									</Button>
									<span class="text-sm flex-1">{SORT_OPTIONS.find(o => o.key === s.key)?.label ?? s.key}</span>
									<Button
										variant="outline"
										size="sm"
										class="h-6 px-2 text-xs gap-1 cursor-pointer"
										onclick={() => toggleSortDir(s.key)}
									>
										{#if s.dir === "asc"}
											<ArrowUp class="h-3.5 w-3.5" />
										{:else}
											<ArrowDown class="h-3.5 w-3.5" />
										{/if}
									</Button>
									<Button
										variant="ghost"
										size="icon-sm"
										class="h-6 w-6 p-0 text-destructive hover:bg-destructive/10"
										onclick={() => removeSort(s.key)}
										aria-label="Remove sort"
									>
										<X class="h-3.5 w-3.5" />
									</Button>
								</div>
							{/each}
						</div>
					<hr class="border-border" />
					{/if}
					<div>
						<p class="px-2 py-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
							Add sort column
						</p>
						{#each SORT_OPTIONS as opt (opt.key)}
							{#if !sorts.some(s => s.key === opt.key)}
								<button
									type="button"
									class="flex items-center justify-between gap-2 w-full px-2 py-1.5 text-sm text-left hover:bg-accent rounded"
									onclick={() => addSort(opt.key)}
								>
									<span>{opt.label}</span>
									<Plus class="h-3.5 w-3.5 text-muted-foreground" />
								</button>
							{/if}
						{/each}
					</div>
					<div class="pt-3 border-t">
						<button
							type="button"
							class="text-destructive flex items-center justify-between gap-2 w-full px-2 py-1.5 text-sm hover:bg-destructive/10 rounded"
							onclick={clearSorts}
						>
							<span>Clear all sorts</span>
							<X class="h-3.5 w-3.5" />
						</button>
					</div>
				</PopoverContent>
			</Popover>

			{#if hasActiveFilters()}
				<Button variant="ghost" size="sm" onclick={clearFilters} class="gap-1">
					<X class="h-4 w-4" />
					Clear filters
				</Button>
			{/if}
	</div>

		<div class="rounded-2xl border bg-card">
			{#if loading}
				<Table>
					<TableBody>
						{#each [1, 2, 3] as _}
							<TableRow>
								<TableCell><Skeleton class="h-4 w-20" /></TableCell>
								<TableCell><Skeleton class="h-4 w-24" /></TableCell>
								<TableCell><Skeleton class="h-4 w-32" /></TableCell>
								<TableCell class="text-right"><Skeleton class="h-4 w-24" /></TableCell>
								<TableCell><Skeleton class="h-4 w-28" /></TableCell>
								<TableCell class="text-right"><Skeleton class="h-4 w-16" /></TableCell>
							</TableRow>
						{/each}
					</TableBody>
				</Table>
			{:else if visibleExpenses.length === 0}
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
						<TableHead>Category</TableHead>
						<TableHead>Date</TableHead>
						<TableHead>Location / Building</TableHead>
						<TableHead class="text-right">Amount</TableHead>
						<TableHead>Notes</TableHead>
						<TableHead class="text-right">Actions</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{#each visibleExpenses as e (e.id)}
						<TableRow>
							<TableCell>
								{#if e.category}
									<Badge variant="secondary">{categoryLabel(e.category)}</Badge>
								{:else}
									<span class="text-muted-foreground">—</span>
								{/if}
							</TableCell>
							<TableCell>{e.date}</TableCell>
							<TableCell class="max-w-xs truncate text-muted-foreground">
								{e.buildings ? `${e.buildings.name} (${e.buildings.locations.name})` : e.locations?.name ?? "-"}
							</TableCell>
							<TableCell class="text-right font-medium">{idr(e.amount)}</TableCell>
							<TableCell class="text-muted-foreground">{e.notes ?? "-"}</TableCell>
							<TableCell class="text-right">
								<div class="flex justify-end gap-1">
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
	</div>
</div>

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
				<Label>Category (optional)</Label>
				<Select type="single" bind:value={form.category}>
					<SelectTrigger><SelectValue placeholder="Select category" /></SelectTrigger>
					<SelectContent>
						<SelectItem value="none">No category</SelectItem>
						{#each CATEGORIES as c}
							<SelectItem value={c.value}>{c.label}</SelectItem>
						{/each}
					</SelectContent>
				</Select>
			</div>

			<div class="grid gap-2">
				<div class="grid gap-2">
					<Label>Location (optional)</Label>
					<Select type="single" bind:value={form.location_id}>
						<SelectTrigger><SelectValue placeholder="Select location" /></SelectTrigger>
						<SelectContent>
							<SelectItem value="none">None</SelectItem>
							{#each locations as l}
							<SelectItem value={l.id} label={l.name}>{l.name}</SelectItem>
							{/each}
						</SelectContent>
					</Select>
				</div>
				<div class="grid gap-2">
					<Label>Building (optional)</Label>
					<Select type="single" bind:value={form.building_id}>
						<SelectTrigger><SelectValue placeholder="Select building" /></SelectTrigger>
						<SelectContent>
							<SelectItem value="none">None</SelectItem>
							{#each buildings as b}
							<SelectItem value={b.id} label={`${b.name} (${b.locations.name})`}>{b.name} ({b.locations.name})</SelectItem>
							{/each}
						</SelectContent>
					</Select>
				</div>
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
