<script lang="ts">
	import { onMount } from "svelte";
	import { createBuilding, listBuildingsPage, listLocationOptions, removeBuilding, updateBuilding } from "$lib/db";
	import { toast } from "svelte-sonner";
	import { tenant } from "$lib/stores/auth.svelte";
	import { Button } from "$lib/components/ui/button/index.js";
	import { Input } from "$lib/components/ui/input/index.js";
	import { Label } from "$lib/components/ui/label/index.js";
	import {
		Table,
		TableBody,
		TableCell,
		TableHead,
		TableHeader,
		TableRow
	} from "$lib/components/ui/table/index.js";
import { Skeleton } from "$lib/components/ui/skeleton";
 import {
		Dialog,
		DialogContent,
		DialogDescription,
		DialogFooter,
		DialogHeader,
		DialogTitle
	} from "$lib/components/ui/dialog/index.js";
	import { Pencil, Trash2, Plus, Filter, X, Info } from "@lucide/svelte";
	import { Popover, PopoverContent, PopoverTrigger } from "$lib/components/ui/popover/index.js";
	import { Badge } from "$lib/components/ui/badge/index.js";
	import { FilterCombobox, FieldCombobox } from "$lib/components/ui/combobox/index.js";
	import { type SortState } from "$lib/sorting";
	import SortMenu from "$lib/components/ui/sort-menu.svelte";
	import ColumnMenu from "$lib/components/ui/column-menu.svelte";
	import RecordDetail from "$lib/components/ui/record-detail.svelte";
	import TablePagination from "$lib/components/ui/table-pagination.svelte";
	import { DEFAULT_PAGE_SIZE, clampPage } from "$lib/list-query";
	import { debouncedValue } from "$lib/debounced.svelte";

	type Building = {
		id: string;
		name: string;
		location_id: string;
		location_name: string;
		room_count: number;
	};

	type Location = {
		id: string;
		name: string;
	};

	let buildings = $state<Building[]>([]);
	let locations = $state<Location[]>([]);
	let total = $state(0);
	let page = $state(1);
	let pageSize = $state(DEFAULT_PAGE_SIZE);
	let loading = $state(true);
	let form = $state({ id: "", name: "", location_id: "" });
	let dialogOpen = $state(false);
	let submitting = $state(false);
	let formError = $state("");
	let deletingId = $state<string | null>(null);

	// ---- filter/sort/paging ----
	type SortKey = "location" | "name";
	const SORT_OPTIONS: { key: SortKey; label: string }[] = [
		{ key: "location", label: "Location" },
		{ key: "name", label: "Name" }
	];
	let searchInput = $state("");
	const search = debouncedValue(() => searchInput);
	let filterLocation = $state("");
	let sorts = $state<SortState<SortKey>[]>([]);

	// ---- column visibility + detail ----
	const COLUMNS = [
		{ key: "name", label: "Name", locked: true },
		{ key: "location", label: "Location" },
		{ key: "rooms", label: "Rooms" }
	];
	let visible = $state<Record<string, boolean>>({ name: true, location: true, rooms: false });
	let detail = $state<Building | null>(null);
	const detailFields = (b: Building) => [
		{ label: "Name", value: b.name },
		{ label: "Location", value: b.location_name },
		{ label: "Rooms", value: b.room_count },
		{ label: "Building ID", value: b.id, mono: true, full: true }
	];

	function hasActiveFilters() {
		return search() !== "" || filterLocation !== "";
	}

	function clearFilters() {
		searchInput = "";
		filterLocation = "";
	}

	const query = $derived({ page, pageSize, name: search(), locationId: filterLocation, sorts });

	// Only the newest response may touch its state, so a slow query cannot
	// overwrite a newer one.
	let listSeq = 0;
	let locationOptionsSeq = 0;

	async function loadList(next: typeof query) {
		const seq = ++listSeq;
		try {
			const { data, count, error } = await listBuildingsPage({
				name: next.name,
				locationId: next.locationId,
				sorts: next.sorts,
				page: next.page,
				pageSize: next.pageSize,
			});
			if (seq !== listSeq) return;
			if (error) {
				toast.error("Failed to load buildings", { description: error.message });
				return;
			}
			buildings = (data ?? []) as Building[];
			total = count ?? 0;
			if (buildings.length === 0 && total > 0 && next.page > 1) {
				page = clampPage(next.page, total, next.pageSize);
			}
		} finally {
			if (seq === listSeq) loading = false;
		}
	}

	$effect(() => {
		void loadList(query);
	});

	// A filter or sort change starts again from the first page.
	const filterSignature = $derived(JSON.stringify([search(), filterLocation, sorts]));
	let lastSignature = "";
	$effect(() => {
		if (filterSignature === lastSignature) return;
		lastSignature = filterSignature;
		// Only the filter/sort inputs are read here, so paging never re-triggers this.
		page = 1;
	});

	async function loadLocations() {
		const seq = ++locationOptionsSeq;
		const { data } = await listLocationOptions();
		if (seq !== locationOptionsSeq) return;
		if (data) locations = (data ?? []) as unknown as Location[];
	}

	function openCreate() {
		form = { id: "", name: "", location_id: locations[0]?.id ?? "" };
		formError = "";
		dialogOpen = true;
	}

	function openEdit(b: Building) {
		form = { id: b.id, name: b.name, location_id: b.location_id };
		formError = "";
		dialogOpen = true;
	}

	function validate(): boolean {
		if (!form.location_id) {
			formError = "Location is required.";
			return false;
		}
		if (!form.name.trim()) {
			formError = "Building name is required.";
			return false;
		}
		return true;
	}

	async function submit() {
		formError = "";
		if (!validate()) return;
		const tenantId = $tenant?.tenantId;
		if (!form.id && !tenantId) {
			formError = "No workspace selected.";
			return;
		}
		submitting = true;
		try {
			if (form.id) {
				const { error } = await updateBuilding(form.id, { name: form.name.trim(), location_id: form.location_id });
				if (error) {
					formError = error.message;
					toast.error("Failed to update building", { description: error.message });
					return;
				}
				toast.success("Building updated");
			} else {
				const { error } = await createBuilding({
					tenant_id: tenantId as string,
					location_id: form.location_id,
					name: form.name.trim(),
				});
				if (error) {
					formError = error.message;
					toast.error("Failed to create building", { description: error.message });
					return;
				}
				toast.success("Building created");
			}
			dialogOpen = false;
			await loadList(query);
		} finally {
			submitting = false;
		}
	}

	async function deleteBuilding(b: Building) {
		deletingId = b.id;
		const { error } = await removeBuilding(b.id);
		deletingId = null;
		if (error) {
			if (error.code === "23503") {
				toast.error("Cannot delete building", {
					description: `Building "${b.name}" still has rooms and cannot be removed.`
				});
			} else {
				toast.error("Failed to delete building", { description: error.message });
			}
			return;
		}
		toast.success(`Building "${b.name}" deleted`);
		await loadList(query);
	}

	onMount(async () => {
		try {
			await loadLocations();
		} finally {
			loading = false;
		}
	});
</script>

<svelte:head><title>Buildings</title></svelte:head>
<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">Buildings</h1>
			<p class="text-sm text-muted-foreground">Manage buildings within locations</p>
		</div>
	</div>

	<!-- Toolbar: Filter + Sort -->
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
									{ (search() ? 1 : 0) + (filterLocation ? 1 : 0) }
								</Badge>
							{/if}
						</Button>
					{/snippet}
				</PopoverTrigger>
				<PopoverContent class="w-80 p-4" side="bottom" align="end">
					<div class="space-y-4">
						<div>
							<Label for="filter-name" class="text-sm font-medium">Name</Label>
							<Input id="filter-name" bind:value={searchInput} placeholder="Search buildings..." />
						</div>
						<div>
							<Label class="text-sm font-medium">Location</Label>
							<FilterCombobox
								bind:value={filterLocation}
								items={[{ value: "", label: "All locations" }, ...locations.map((l) => ({ value: l.id, label: l.name }))]}
								placeholder="All locations"
							/>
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
			<ColumnMenu bind:visible options={COLUMNS} storageKey="kos.columns.buildings" />
		</div>

		<Button size="sm" onclick={openCreate}><Plus class="h-4 w-4" /> Add building</Button>
	</div>

	<div class="rounded-2xl border bg-card">
		{#if loading}
			<Table>
				<TableBody>
					{#each [1, 2, 3] as _}
						<TableRow>
							{#each COLUMNS.filter((c) => visible[c.key] !== false) as col (col.key)}
								<TableCell><Skeleton class="h-4 w-28" /></TableCell>
							{/each}
							<TableCell class="text-right"><Skeleton class="ml-auto h-4 w-16" /></TableCell>
						</TableRow>
					{/each}
				</TableBody>
			</Table>
		{:else if total === 0 && hasActiveFilters()}
			<div class="flex flex-col items-center gap-1 p-10 text-center">
				<p class="text-sm font-medium">No buildings match your filters</p>
				<p class="text-sm text-muted-foreground">Try adjusting or clearing the filters.</p>
				<Button variant="outline" size="sm" class="mt-2" onclick={clearFilters}>
					<X class="h-4 w-4 mr-2" /> Clear filters
				</Button>
			</div>
		{:else if total === 0}
			<div class="flex flex-col items-center gap-1 p-10 text-center">
				<p class="text-sm font-medium">No buildings yet</p>
				<p class="text-sm text-muted-foreground">Use "Add building" to create one.</p>
			</div>
		{:else}
			<Table>
				<TableHeader>
					<TableRow>
						{#if visible.name !== false}<TableHead>Name</TableHead>{/if}
						{#if visible.location !== false}<TableHead>Location</TableHead>{/if}
						{#if visible.rooms !== false}<TableHead>Rooms</TableHead>{/if}
						<TableHead class="text-right">Actions</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{#each buildings as b (b.id)}
						<TableRow>
							{#if visible.name !== false}<TableCell class="font-medium">{b.name}</TableCell>{/if}
							{#if visible.location !== false}<TableCell>{b.location_name ?? "—"}</TableCell>{/if}
							{#if visible.rooms !== false}<TableCell>{b.room_count}</TableCell>{/if}
							<TableCell class="text-right">
								<Button variant="ghost" size="sm" onclick={() => (detail = b)} title="Details" aria-label={`Details for ${b.name}`}>
									<Info class="h-4 w-4" />
								</Button>
								<Button variant="ghost" size="sm" onclick={() => openEdit(b)} title="Edit">
									<Pencil class="h-4 w-4" />
								</Button>
								<Button
									variant="ghost"
									size="sm"
									disabled={deletingId === b.id}
									onclick={() => deleteBuilding(b)}
									title="Delete"
								>
									<Trash2 class="h-4 w-4" />
								</Button>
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
	title={detail?.name ?? "Building"}
	description="Building details"
	fields={detail ? detailFields(detail) : []}
/>

<Dialog bind:open={dialogOpen}>
	<DialogContent class="sm:max-w-md">
		<DialogHeader>
			<DialogTitle>{form.id ? "Edit building" : "Add building"}</DialogTitle>
			<DialogDescription>
				{form.id ? "Update the building details." : "Fill in the building details."}
			</DialogDescription>
		</DialogHeader>
		<div class="grid gap-4">
			<div class="grid gap-2">
				<Label for="bld-loc">Location</Label>
				<FieldCombobox
					id="bld-loc"
					bind:value={form.location_id}
					items={locations.map((l) => ({ value: l.id, label: l.name }))}
					placeholder="Select location"
					searchPlaceholder="Search locations..."
				/>
			</div>
			<div class="grid gap-2">
				<Label for="bld-name">Name</Label>
				<Input id="bld-name" bind:value={form.name} placeholder="e.g. Building A" maxlength={100} />
			</div>
			{#if formError}
				<p class="text-sm text-destructive">{formError}</p>
			{/if}
		</div>
		<DialogFooter>
			<Button variant="outline" onclick={() => (dialogOpen = false)}>Cancel</Button>
			<Button onclick={submit} disabled={submitting}>{submitting ? "Saving…" : form.id ? "Save" : "Create"}</Button>
		</DialogFooter>
	</DialogContent>
</Dialog>
