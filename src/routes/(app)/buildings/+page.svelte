<script lang="ts">
	import { onMount } from "svelte";
	import { page as currentPage } from "$app/state";
	import { resolve } from "$app/paths";
	import { createBuilding, listBuildingsPage, listLocationOptions, removeBuilding, updateBuilding } from "$lib/db";
	import { toast } from "svelte-sonner";
	import { tenant } from "$lib/stores/auth.svelte";
	import { Button } from "$lib/components/ui/button/index.js";
	import { Input } from "$lib/components/ui/input/index.js";
	import { Label } from "$lib/components/ui/label/index.js";
	import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "$lib/components/ui/table/index.js";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import EntityDialog from "$lib/components/app/entity-dialog.svelte";
	import ListCard from "$lib/components/app/list-card.svelte";
	import { Pencil, Trash2, Plus, Info, DoorOpen } from "@lucide/svelte";
	import { t } from "svelte-i18n";

	import { FilterCombobox, FieldCombobox } from "$lib/components/ui/combobox/index.js";
	import { type SortState } from "$lib/sorting";
	import FilterBar from "$lib/components/app/filter-bar.svelte";
	import RecordDetail from "$lib/components/app/record-detail.svelte";
	import OccupancyCell from "$lib/components/occupancy-cell.svelte";
	import TablePagination from "$lib/components/app/table-pagination.svelte";
	import { createListPage, type PageRequest } from "$lib/list-page.svelte";
	import { debouncedValue } from "$lib/debounced.svelte";

	type Building = {
		id: string;
		name: string;
		location_id: string;
		location_name: string;
		room_count: number;
		occupied_room_count: number;
	};

	type Location = {
		id: string;
		name: string;
	};

	// The race guard and page clamping live in createListPage; these are the
	// plain names the markup reads.
	const list = createListPage<Building>({
		onError: (message) => toast.error($t("buildings.errors.load"), { description: message }),
	});
	const buildings = $derived(list.rows);
	const total = $derived(list.total);
	const loading = $derived(list.loading);
	let locations = $state<Location[]>([]);
	let form = $state({ id: "", name: "", location_id: "" });
	let dialogOpen = $state(false);
	let submitting = $state(false);
	let formError = $state("");
	let deletingId = $state<string | null>(null);

	// ---- filter/sort/paging ----
	type SortKey = "location" | "name" | "rooms" | "occupancy";
	const SORT_OPTIONS = $derived<{ key: SortKey; label: string }[]>([
		{ key: "location", label: $t("field.location") },
		{ key: "name", label: $t("field.name") },
		{ key: "rooms", label: $t("field.rooms") },
		{ key: "occupancy", label: $t("field.occupancy") },
	]);
	let searchInput = $state("");
	const search = debouncedValue(() => searchInput);
	let filterLocation = $state("");
	let sorts = $state<SortState<SortKey>[]>([]);

	// ---- column visibility + detail ----
	const COLUMNS = $derived([
		{ key: "name", label: $t("field.name"), locked: true },
		{ key: "location", label: $t("field.location") },
		{ key: "rooms", label: $t("field.rooms") },
		{ key: "occupancy", label: $t("field.occupancy") },
	]);
	let visible = $state<Record<string, boolean>>({ name: true, location: true, rooms: false, occupancy: true });
	let detail = $state<Building | null>(null);
	const detailFields = (b: Building) => [
		{ label: $t("field.name"), value: b.name },
		{ label: $t("field.location"), value: b.location_name },
		{ label: $t("field.rooms"), value: b.room_count },
		{
			label: $t("field.occupancy"),
			value:
				b.room_count === 0
					? "—"
					: `${Math.round((b.occupied_room_count / b.room_count) * 100)}% (${b.occupied_room_count}/${b.room_count})`,
		},
		{ label: $t("buildings.buildingId"), value: b.id, mono: true, full: true },
	];

	function hasActiveFilters() {
		return search() !== "" || filterLocation !== "";
	}

	function clearFilters() {
		searchInput = "";
		filterLocation = "";
	}

	// The helper drops a response that a newer request has superseded.
	const loadPage = ({ page, pageSize }: PageRequest) =>
		listBuildingsPage({ name: search(), locationId: filterLocation, sorts, page, pageSize });

	$effect(() => {
		void list.load(loadPage);
	});

	let locationOptionsSeq = 0;

	// A filter or sort change starts again from the first page.
	const filterSignature = $derived(JSON.stringify([search(), filterLocation, sorts]));
	let lastSignature = "";
	$effect(() => {
		if (filterSignature === lastSignature) return;
		lastSignature = filterSignature;
		// Only the filter/sort inputs are read here, so paging never re-triggers this.
		list.resetPage();
	});

	async function loadLocations() {
		const seq = ++locationOptionsSeq;
		const { data } = await listLocationOptions();
		if (seq !== locationOptionsSeq) return;
		if (data) locations = (data ?? []) as unknown as Location[];
	}

	function openCreate(locationId = "") {
		form = { id: "", name: "", location_id: locationId || (locations[0]?.id ?? "") };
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
			formError = $t("buildings.errors.locationRequired");
			return false;
		}
		if (!form.name.trim()) {
			formError = $t("buildings.errors.nameRequired");
			return false;
		}
		return true;
	}

	async function submit() {
		formError = "";
		if (!validate()) return;
		const tenantId = $tenant?.tenantId;
		if (!form.id && !tenantId) {
			formError = $t("buildings.errors.noTenant");
			return;
		}
		submitting = true;
		try {
			if (form.id) {
				const { error } = await updateBuilding(form.id, { name: form.name.trim(), location_id: form.location_id });
				if (error) {
					formError = error.message;
					toast.error($t("buildings.errors.update"), { description: error.message });
					return;
				}
				toast.success($t("buildings.updated"));
			} else {
				const { error } = await createBuilding({
					tenant_id: tenantId as string,
					location_id: form.location_id,
					name: form.name.trim(),
				});
				if (error) {
					formError = error.message;
					toast.error($t("buildings.errors.create"), { description: error.message });
					return;
				}
				toast.success($t("buildings.created"));
			}
			dialogOpen = false;
			await list.load(loadPage);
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
				toast.error($t("buildings.errors.deleteBlocked"), {
					description: $t("buildings.errors.deleteBlockedText", { values: { name: b.name } }),
				});
			} else {
				toast.error($t("buildings.errors.delete"), { description: error.message });
			}
			return;
		}
		toast.success($t("buildings.deleted", { values: { name: b.name } }));
		await list.load(loadPage);
	}

	onMount(async () => {
		await loadLocations();
		// A location row links here with ?location=<id>&new=1, so "Add building" on the
		// parent opens this dialog with the location already chosen (#178). An unknown id
		// falls back to the default rather than naming a location that is not there.
		if (currentPage.url.searchParams.get("new") !== "1") return;
		const locationId = currentPage.url.searchParams.get("location") ?? "";
		openCreate(locations.some((l) => l.id === locationId) ? locationId : "");
	});
</script>

<svelte:head><title>{$t("buildings.title")}</title></svelte:head>
<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">{$t("buildings.title")}</h1>
			<p class="text-sm text-muted-foreground">{$t("buildings.subtitle")}</p>
		</div>
	</div>

	<FilterBar
		activeFilters={hasActiveFilters()}
		activeCount={(search() ? 1 : 0) + (filterLocation ? 1 : 0)}
		onClear={clearFilters}
		bind:sorts
		sortOptions={SORT_OPTIONS}
		bind:visible
		columns={COLUMNS}
		storageKey="kos.columns.buildings"
	>
		{#snippet searchField()}
			<Input
				id="filter-name"
				bind:value={searchInput}
				placeholder={$t("buildings.searchPlaceholder")}
				aria-label={$t("buildings.searchAria")}
			/>
		{/snippet}
		{#snippet fields()}
			<div>
				<Label class="text-sm font-medium">{$t("field.location")}</Label>
				<FilterCombobox
					bind:value={filterLocation}
					items={[
						{ value: "", label: $t("common.allLocations") },
						...locations.map((l) => ({ value: l.id, label: l.name })),
					]}
					placeholder={$t("common.allLocations")}
				/>
			</div>
		{/snippet}
		{#snippet actions()}
			<Button size="sm" onclick={() => openCreate()}><Plus class="h-4 w-4" /> {$t("buildings.add")}</Button>
		{/snippet}
	</FilterBar>

	<ListCard
		{loading}
		{total}
		filtered={hasActiveFilters()}
		filteredTitle={$t("buildings.filteredTitle")}
		filteredText={$t("list.filteredText")}
		emptyTitle={$t("buildings.emptyTitle")}
		emptyText={$t("buildings.emptyText")}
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
								<TableCell><Skeleton class="h-4 w-28" /></TableCell>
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
						{#if visible.location !== false}<TableHead>{$t("field.location")}</TableHead>{/if}
						{#if visible.rooms !== false}<TableHead>{$t("field.rooms")}</TableHead>{/if}
						{#if visible.occupancy !== false}<TableHead>{$t("field.occupancy")}</TableHead>{/if}
						<TableHead class="text-right">{$t("field.actions")}</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{#each buildings as b (b.id)}
						<TableRow>
							{#if visible.name !== false}<TableCell class="font-medium">{b.name}</TableCell>{/if}
							{#if visible.location !== false}<TableCell>{b.location_name ?? "—"}</TableCell>{/if}
							{#if visible.rooms !== false}<TableCell>{b.room_count}</TableCell>{/if}
							{#if visible.occupancy !== false}
								<TableCell>
									{#if b.room_count === 0}
										<span class="text-sm text-muted-foreground">{$t("common.noRooms")}</span>
									{:else}
										<OccupancyCell occupied={b.occupied_room_count} total={b.room_count} />
									{/if}
								</TableCell>
							{/if}
							<TableCell class="text-right">
								<Button
									variant="ghost"
									size="sm"
									onclick={() => (detail = b)}
									title={$t("action.details")}
									aria-label={$t("locations.detailsAria", { values: { name: b.name } })}
								>
									<Info class="h-4 w-4" />
								</Button>
								<Button variant="ghost" size="sm" onclick={() => openEdit(b)} title={$t("action.edit")}>
									<Pencil class="h-4 w-4" />
								</Button>
								<!-- Child action on the parent row: the room dialog opens with this
								     building already chosen, so twelve rooms cost one visit (#178). -->
								<a
									href={`${resolve("rooms")}?building=${encodeURIComponent(b.id)}&new=1`}
									title={$t("buildings.addRoom")}
									aria-label={$t("buildings.addRoom") + ": " + b.name}
									class="hover:bg-muted inline-flex h-8 items-center gap-1 px-2 text-sm"
								>
									<DoorOpen class="h-4 w-4" />
									{$t("field.room")}
								</a>
								<Button
									variant="ghost"
									size="sm"
									disabled={deletingId === b.id}
									onclick={() => deleteBuilding(b)}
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
	title={detail?.name ?? $t("buildings.detailTitle")}
	description={$t("buildings.detailDescription")}
	fields={detail ? detailFields(detail) : []}
/>

<EntityDialog
	bind:open={dialogOpen}
	title={form.id ? $t("buildings.edit") : $t("buildings.add")}
	description={form.id ? $t("buildings.editDescription") : $t("buildings.addDescription")}
	error={formError}
	{submitting}
	isEdit={!!form.id}
	size="md"
	layout="grid"
	onsubmit={submit}
>
	{#snippet fields()}
		<div class="grid gap-2">
			<Label for="bld-loc">{$t("field.location")}</Label>
			<FieldCombobox
				id="bld-loc"
				bind:value={form.location_id}
				items={locations.map((l) => ({ value: l.id, label: l.name }))}
				placeholder={$t("buildings.selectLocation")}
				searchPlaceholder={$t("buildings.searchLocations")}
			/>
		</div>
		<div class="grid gap-2">
			<Label for="bld-name">{$t("field.name")}</Label>
			<Input id="bld-name" bind:value={form.name} placeholder={$t("buildings.namePlaceholder")} maxlength={100} />
		</div>
	{/snippet}
</EntityDialog>
