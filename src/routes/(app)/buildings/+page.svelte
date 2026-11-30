<script lang="ts">
	import { onMount } from "svelte";
	import { createBuilding, listBuildings, listLocationOptions, removeBuilding, updateBuilding } from "$lib/db";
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
	import {
		Select,
		SelectContent,
		SelectItem,
		SelectTrigger,
		SelectValue
	} from "$lib/components/ui/select/index.js";
	import { Pencil, Trash2, Plus, Filter, X } from "@lucide/svelte";
	import { Popover, PopoverContent, PopoverTrigger } from "$lib/components/ui/popover/index.js";
	import { Badge } from "$lib/components/ui/badge/index.js";
	import { FilterCombobox } from "$lib/components/ui/combobox/index.js";
	import { makeComparator, type SortState } from "$lib/sorting";
	import SortMenu from "$lib/components/ui/sort-menu.svelte";

	type Building = {
		id: string;
		name: string;
		locations: { id: string; name: string } | null;
	};

	type Location = {
		id: string;
		name: string;
	};

	let buildings = $state<Building[]>([]);
	let locations = $state<Location[]>([]);
	let loading = $state(true);
	let form = $state({ id: "", name: "", location_id: "" });
	let dialogOpen = $state(false);
	let submitting = $state(false);
	let formError = $state("");
	let deletingId = $state<string | null>(null);

	// ---- filter/sort ----
	type SortKey = "location" | "name";
	const SORT_OPTIONS: { key: SortKey; label: string }[] = [
		{ key: "location", label: "Location" },
		{ key: "name", label: "Name" }
	];
	let filterName = $state("");
	let filterLocation = $state("");
	let sorts = $state<SortState<SortKey>[]>([]);

	function hasActiveFilters() {
		return filterName !== "" || filterLocation !== "";
	}

	function clearFilters() {
		filterName = "";
		filterLocation = "";
	}

	const visibleBuildings = $derived(
		buildings
			.filter((b) => !filterName || b.name.toLowerCase().includes(filterName.trim().toLowerCase()))
			.filter((b) => !filterLocation || b.locations?.id === filterLocation)
			.toSorted(
				makeComparator(sorts, (b, key) => (key === "location" ? (b.locations?.name ?? "") : b.name))
			)
	);

	// Only the newest response may touch its state, so a slow mount fetch cannot
	// overwrite rows created after it.
	let buildingsSeq = 0;
	let locationOptionsSeq = 0;

	async function loadBuildings() {
		const seq = ++buildingsSeq;
		const { data, error } = await listBuildings();
		if (seq !== buildingsSeq) return;
		if (error) {
			toast.error("Failed to load buildings", { description: error.message });
			return;
		}
		buildings = (data ?? []) as unknown as Building[];
	}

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
		form = { id: b.id, name: b.name, location_id: b.locations?.id ?? "" };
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
					tenant_id: $tenant?.tenantId,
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
			await loadBuildings();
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
		await loadBuildings();
	}

	onMount(async () => {
		try {
			await Promise.all([loadBuildings(), loadLocations()]);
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
									{ (filterName ? 1 : 0) + (filterLocation ? 1 : 0) }
								</Badge>
							{/if}
						</Button>
					{/snippet}
				</PopoverTrigger>
				<PopoverContent class="w-80 p-4" side="bottom" align="end">
					<div class="space-y-4">
						<div>
							<Label for="filter-name" class="text-sm font-medium">Name</Label>
							<Input id="filter-name" bind:value={filterName} placeholder="Search buildings..." />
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
		</div>

		<Button size="sm" onclick={openCreate}><Plus class="h-4 w-4" /> Add building</Button>
	</div>

	<div class="rounded-2xl border bg-card">
		{#if loading}
			<Table>
				<TableBody>
					{#each [1, 2, 3] as _}
						<TableRow>
							<TableCell><Skeleton class="h-4 w-32" /></TableCell>
							<TableCell><Skeleton class="h-4 w-28" /></TableCell>
							<TableCell class="text-right"><Skeleton class="h-4 w-16" /></TableCell>
						</TableRow>
					{/each}
				</TableBody>
			</Table>
		{:else if buildings.length === 0}
			<div class="flex flex-col items-center gap-1 p-10 text-center">
				<p class="text-sm font-medium">No buildings yet</p>
				<p class="text-sm text-muted-foreground">Use "Add building" to create one.</p>
			</div>
		{:else if visibleBuildings.length === 0}
			<div class="flex flex-col items-center gap-1 p-10 text-center">
				<p class="text-sm font-medium">No buildings match your filters</p>
				<p class="text-sm text-muted-foreground">Try adjusting or clearing the filters.</p>
				<Button variant="outline" size="sm" class="mt-2" onclick={clearFilters}>
					<X class="h-4 w-4 mr-2" /> Clear filters
				</Button>
			</div>
		{:else}
			<Table>
				<TableHeader>
					<TableRow>
						<TableHead>Name</TableHead>
						<TableHead>Location</TableHead>
						<TableHead class="text-right">Actions</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{#each visibleBuildings as b (b.id)}
						<TableRow>
							<TableCell class="font-medium">{b.name}</TableCell>
							<TableCell>{b.locations?.name ?? "—"}</TableCell>
							<TableCell class="text-right">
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
	</div>
</div>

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
				<Select type="single" bind:value={form.location_id}>
					<SelectTrigger id="bld-loc" class="w-full">
						<SelectValue placeholder="Select location">
							{#snippet children({ selection })}
								{selection.type === "single"
									? (locations.find((l) => l.id === selection.selected?.value)?.name ?? "")
									: selection.selected.map((s) => locations.find((l) => l.id === s.value)?.name ?? "").join(", ")}
							{/snippet}
						</SelectValue>
					</SelectTrigger>
					<SelectContent>
						{#each locations as loc}
							<SelectItem value={loc.id}>{loc.name}</SelectItem>
						{/each}
					</SelectContent>
				</Select>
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
