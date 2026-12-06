<script lang="ts">
	import { createLocation, listLocationsPage, removeLocation, updateLocation } from "$lib/db";
	import { resolve } from "$app/paths";
	import { toast } from "svelte-sonner";
	import { tenant } from "$lib/stores/auth.svelte";
	import { Button } from "$lib/components/ui/button/index.js";
	import { Input } from "$lib/components/ui/input/index.js";
	import { Label } from "$lib/components/ui/label/index.js";
	import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "$lib/components/ui/table/index.js";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import EntityDialog from "$lib/components/app/entity-dialog.svelte";
	import ListCard from "$lib/components/app/list-card.svelte";
	import { Pencil, Trash2, Plus, Info, Building2 } from "@lucide/svelte";
	import { t } from "svelte-i18n";

	import { type SortState } from "$lib/sorting";
	import FilterBar from "$lib/components/app/filter-bar.svelte";
	import RecordDetail from "$lib/components/app/record-detail.svelte";
	import OccupancyCell from "$lib/components/occupancy-cell.svelte";
	import TablePagination from "$lib/components/app/table-pagination.svelte";
	import { createListPage, type PageRequest } from "$lib/list-page.svelte";
	import { debouncedValue } from "$lib/debounced.svelte";

	type Location = {
		id: string;
		name: string;
		building_count: number;
		room_count: number;
		occupied_room_count: number;
	};

	// The race guard and page clamping live in createListPage; these are the
	// plain names the markup reads.
	const list = createListPage<Location>({
		onError: (message) => toast.error($t("locations.errors.load"), { description: message }),
	});
	const locations = $derived(list.rows);
	const total = $derived(list.total);
	const loading = $derived(list.loading);
	let form = $state({ id: "", name: "" });
	let dialogOpen = $state(false);
	let submitting = $state(false);
	let formError = $state("");
	let deletingId = $state<string | null>(null);

	// ---- filter/sort/paging ----
	type SortKey = "name" | "buildings" | "occupancy";
	const SORT_OPTIONS = $derived<{ key: SortKey; label: string }[]>([
		{ key: "name", label: $t("field.name") },
		{ key: "buildings", label: $t("field.buildings") },
		{ key: "occupancy", label: $t("field.occupancy") },
	]);

	// ---- column visibility + detail ----
	const COLUMNS = $derived([
		{ key: "name", label: $t("field.name"), locked: true },
		{ key: "buildings", label: $t("field.buildings") },
		{ key: "occupancy", label: $t("field.occupancy") },
	]);
	let visible = $state<Record<string, boolean>>({ name: true, buildings: true, occupancy: true });
	let detail = $state<Location | null>(null);
	const detailFields = (l: Location) => [
		{ label: $t("field.name"), value: l.name },
		{ label: $t("field.buildings"), value: l.building_count },
		{ label: $t("field.rooms"), value: l.room_count },
		{
			label: $t("field.occupancy"),
			value:
				l.room_count === 0
					? "—"
					: `${Math.round((l.occupied_room_count / l.room_count) * 100)}% (${l.occupied_room_count}/${l.room_count})`,
		},
		{ label: $t("field.locationId"), value: l.id, mono: true, full: true },
	];
	let searchInput = $state("");
	const search = debouncedValue(() => searchInput);
	let sorts = $state<SortState<SortKey>[]>([]);

	function hasActiveFilters() {
		return search() !== "";
	}

	function clearFilters() {
		searchInput = "";
	}

	// One page is fetched per filter/sort/page change; the helper drops a response
	// that a newer request has superseded.
	const loadPage = (request: PageRequest) =>
		listLocationsPage({ name: search(), sorts, page: request.page, pageSize: request.pageSize });

	$effect(() => {
		void list.load(loadPage);
	});

	// A filter or sort change starts again from the first page.
	const filterSignature = $derived(JSON.stringify([search(), sorts]));
	let lastSignature = "";
	$effect(() => {
		if (filterSignature === lastSignature) return;
		lastSignature = filterSignature;
		// Only the filter/sort inputs are read here, so paging never re-triggers this.
		list.resetPage();
	});

	function openCreate() {
		form = { id: "", name: "" };
		formError = "";
		dialogOpen = true;
	}

	function openEdit(loc: Location) {
		form = { id: loc.id, name: loc.name };
		formError = "";
		dialogOpen = true;
	}

	function validate(): boolean {
		if (!form.name.trim()) {
			formError = $t("locations.errors.nameRequired");
			return false;
		}
		return true;
	}

	async function submit() {
		formError = "";
		if (!validate()) return;
		const tenantId = $tenant?.tenantId;
		if (!form.id && !tenantId) {
			formError = $t("locations.errors.noTenant");
			return;
		}
		submitting = true;
		try {
			if (form.id) {
				const { error } = await updateLocation(form.id, { name: form.name.trim() });
				if (error) {
					formError = error.message;
					toast.error($t("locations.errors.update"), { description: error.message });
					return;
				}
				toast.success($t("locations.updated"));
			} else {
				const { error } = await createLocation({
					tenant_id: tenantId as string,
					name: form.name.trim(),
				});
				if (error) {
					formError = error.message;
					toast.error($t("locations.errors.create"), { description: error.message });
					return;
				}
				toast.success($t("locations.created"));
			}
			dialogOpen = false;
			await list.load(loadPage);
		} finally {
			submitting = false;
		}
	}

	async function deleteLocation(loc: Location) {
		deletingId = loc.id;
		const { error } = await removeLocation(loc.id);
		deletingId = null;
		if (error) {
			if (error.code === "23503") {
				toast.error($t("locations.errors.deleteBlocked"), {
					description: $t("locations.errors.deleteBlockedText", { values: { name: loc.name } }),
				});
			} else {
				toast.error($t("locations.errors.delete"), { description: error.message });
			}
			return;
		}
		toast.success($t("locations.deleted", { values: { name: loc.name } }));
		await list.load(loadPage);
	}

	// The first fetch is driven by the query effect; this only clears the skeleton.
</script>

<svelte:head><title>{$t("locations.title")}</title></svelte:head>
<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">{$t("locations.title")}</h1>
			<p class="text-sm text-muted-foreground">{$t("locations.subtitle")}</p>
		</div>
	</div>

	<FilterBar
		onClear={clearFilters}
		bind:sorts
		sortOptions={SORT_OPTIONS}
		bind:visible
		columns={COLUMNS}
		storageKey="kos.columns.locations"
	>
		{#snippet searchField()}
			<Input
				id="filter-name"
				bind:value={searchInput}
				placeholder={$t("locations.searchPlaceholder")}
				aria-label={$t("locations.searchAria")}
			/>
		{/snippet}
		{#snippet actions()}
			<Button size="sm" onclick={openCreate}><Plus class="h-4 w-4" /> {$t("locations.add")}</Button>
		{/snippet}
	</FilterBar>

	<ListCard
		{loading}
		{total}
		filtered={hasActiveFilters()}
		filteredTitle={$t("locations.filteredTitle")}
		filteredText={$t("list.filteredText")}
		emptyTitle={$t("locations.emptyTitle")}
		emptyText={$t("locations.emptyText")}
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
								<TableCell><Skeleton class="h-4 w-24" /></TableCell>
							{/each}
							<TableCell class="text-right"><Skeleton class="ml-auto h-4 w-16" /></TableCell>
						</TableRow>
					{/each}
				</TableBody>
			</Table>
		{/snippet}
		{#snippet table()}
			<Table>
				<TableHeader>
					<TableRow>
						{#if visible.name !== false}<TableHead>{$t("field.name")}</TableHead>{/if}
						{#if visible.buildings !== false}<TableHead>{$t("field.buildings")}</TableHead>{/if}
						{#if visible.occupancy !== false}<TableHead>{$t("field.occupancy")}</TableHead>{/if}
						<TableHead class="text-right">{$t("field.actions")}</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{#each locations as loc (loc.id)}
						<TableRow>
							{#if visible.name !== false}<TableCell class="font-medium">{loc.name}</TableCell>{/if}
							{#if visible.buildings !== false}<TableCell>{loc.building_count}</TableCell>{/if}
							{#if visible.occupancy !== false}
								<TableCell>
									{#if loc.room_count === 0}
										<span class="text-sm text-muted-foreground">{$t("common.noRooms")}</span>
									{:else}
										<OccupancyCell occupied={loc.occupied_room_count} total={loc.room_count} />
									{/if}
								</TableCell>
							{/if}
							<TableCell class="text-right">
								<Button
									variant="ghost"
									size="sm"
									onclick={() => (detail = loc)}
									title={$t("action.details")}
									aria-label={$t("locations.detailsAria", { values: { name: loc.name } })}
								>
									<Info class="h-4 w-4" />
								</Button>
								<Button variant="ghost" size="sm" onclick={() => openEdit(loc)} title={$t("action.edit")}>
									<Pencil class="h-4 w-4" />
								</Button>
								<!-- Child action on the parent row: the building dialog opens with this
								     location already chosen (#178). -->
								<a
									href={`${resolve("buildings")}?location=${encodeURIComponent(loc.id)}&new=1`}
									title={$t("locations.building")}
									aria-label={$t("locations.addBuildingAria", { values: { name: loc.name } })}
									class="hover:bg-muted inline-flex h-8 items-center gap-1 px-2 text-sm"
								>
									<Building2 class="h-4 w-4" />
									{$t("locations.building")}
								</a>
								<Button
									variant="ghost"
									size="sm"
									disabled={deletingId === loc.id}
									onclick={() => deleteLocation(loc)}
									title={$t("action.delete")}
								>
									<Trash2 class="h-4 w-4" />
								</Button>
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
	title={detail?.name ?? $t("locations.detailTitle")}
	description={$t("locations.detailDescription")}
	fields={detail ? detailFields(detail) : []}
/>

<EntityDialog
	bind:open={dialogOpen}
	title={form.id ? $t("locations.edit") : $t("locations.add")}
	description={form.id ? $t("locations.editDescription") : $t("locations.addDescription")}
	error={formError}
	{submitting}
	isEdit={!!form.id}
	onsubmit={submit}
>
	{#snippet fields()}
		<div class="grid gap-2">
			<Label for="loc-name">{$t("field.name")}</Label>
			<Input id="loc-name" bind:value={form.name} placeholder={$t("locations.namePlaceholder")} maxlength={255} />
		</div>
	{/snippet}
</EntityDialog>
