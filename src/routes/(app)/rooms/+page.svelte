<script lang="ts">
	import { onMount } from "svelte";
	import { createRoom, listBuildingsWithLocations, listRoomsPage, removeRoom, updateRoom } from "$lib/db";
	import { toast } from "svelte-sonner";
	import { tenant } from "$lib/stores/auth.svelte";
	import { Button } from "$lib/components/ui/button/index.js";
	import { Input } from "$lib/components/ui/input/index.js";
	import { Label } from "$lib/components/ui/label/index.js";
	import { Badge } from "$lib/components/ui/badge/index.js";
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
	import {
		Popover,
		PopoverContent,
		PopoverTrigger
	} from "$lib/components/ui/popover/index.js";
import { Pencil, Trash2, Plus, Filter, X, Info } from "@lucide/svelte";
import { FilterCombobox, FieldCombobox } from "$lib/components/ui/combobox/index.js";
import { type SortState } from "$lib/sorting";
import SortMenu from "$lib/components/ui/sort-menu.svelte";
import ColumnMenu from "$lib/components/ui/column-menu.svelte";
import RecordDetail from "$lib/components/ui/record-detail.svelte";
import TablePagination from "$lib/components/ui/table-pagination.svelte";
import { DEFAULT_PAGE_SIZE, clampPage } from "$lib/list-query";
import { debouncedValue } from "$lib/debounced.svelte";

	type Room = {
		id: string;
		building_id: string;
		name: string;
		type: "regular" | "vip";
		capacity: number;
		monthly_rent: number;
		status: "available" | "reserved" | "occupied" | "maintenance";
		building_name: string;
		location_name: string;
	};

	type Building = {
		id: string;
		name: string;
		locations: { name: string };
	};

	const ROOM_TYPES = [
		{ value: "regular", label: "Regular" },
		{ value: "vip", label: "VIP" }
	] as const;

	const ROOM_STATUSES = [
		{ value: "available", label: "Available" },
		{ value: "reserved", label: "Reserved" },
		{ value: "occupied", label: "Occupied" },
		{ value: "maintenance", label: "Maintenance" }
	] as const;

	let rooms = $state<Room[]>([]);
	let buildings = $state<Building[]>([]);
	let total = $state(0);
	let page = $state(1);
	let pageSize = $state(DEFAULT_PAGE_SIZE);
	let loading = $state(true);

	// Filter state
	let filterQuery = $state("");
	const searchQuery = debouncedValue(() => filterQuery);
	let filterLocation = $state("");
	let filterBuilding = $state("");

type SortKey = "location" | "building" | "name" | "rent" | "status" | "type" | "capacity";
let sorts = $state<SortState<SortKey>[]>([]);

	const query = $derived({
		page,
		pageSize,
		name: searchQuery(),
		location: filterLocation,
		buildingId: filterBuilding,
		sorts
	});

	const emptyForm = () => ({
		id: "" as string,
		location_id: "" as string,
		building_id: "" as string,
		name: "" as string,
		type: "regular" as "regular" | "vip",
		capacity: "" as string,
		monthly_rent: "" as string,
		status: "available" as "available" | "reserved" | "occupied" | "maintenance"
	});
	let form = $state(emptyForm());
	let dialogOpen = $state(false);
	let submitting = $state(false);
	let formError = $state("");
	let deletingId = $state<string | null>(null);

	// Only the newest response may touch its state, so a slow query cannot
	// overwrite a newer one.
	let listSeq = 0;
	let buildingsSeq = 0;

	async function loadList(next: typeof query) {
		const seq = ++listSeq;
		try {
			const { data, count, error } = await listRoomsPage({
				name: next.name,
				location: next.location,
				buildingId: next.buildingId,
				sorts: next.sorts,
				page: next.page,
				pageSize: next.pageSize
			});
			if (seq !== listSeq) return;
			if (error) {
				toast.error("Failed to load rooms", { description: error.message });
				return;
			}
			rooms = (data ?? []) as unknown as Room[];
			total = count ?? 0;
			if (rooms.length === 0 && total > 0 && next.page > 1) {
				page = clampPage(next.page, total, next.pageSize);
			}
		} finally {
			if (seq === listSeq) loading = false;
		}
	}

	async function loadBuildings() {
		const seq = ++buildingsSeq;
		const { data, error } = await listBuildingsWithLocations();
		if (seq !== buildingsSeq) return;
		if (!error && data) {
			buildings = (data ?? []) as unknown as Building[];
		}
	}

	onMount(async () => {
		await loadBuildings();
	});

	$effect(() => {
		void loadList(query);
	});

	// A filter or sort change starts again from the first page.
	const filterSignature = $derived(JSON.stringify([searchQuery(), filterLocation, filterBuilding, sorts]));
	let lastSignature = "";
	$effect(() => {
		if (filterSignature === lastSignature) return;
		lastSignature = filterSignature;
		// Only the filter/sort inputs are read here, so paging never re-triggers this.
		page = 1;
	});

	function openCreate() {
		form = emptyForm();
		formError = "";
		dialogOpen = true;
	}

	function openEdit(room: Room) {
		form = {
			id: room.id,
			location_id: buildings.find((b) => b.id === room.building_id)?.locations?.name ?? "",
			building_id: room.building_id,
			name: room.name,
			type: room.type,
			capacity: String(room.capacity),
			monthly_rent: String(room.monthly_rent),
			status: room.status
		};
		formError = "";
		dialogOpen = true;
	}

	function validate(): boolean {
		if (!form.building_id) {
			formError = "Building is required.";
			return false;
		}
		if (!form.name.trim()) {
			formError = "Room name is required.";
			return false;
		}
		const capacity = Number(form.capacity);
		if (!form.capacity || !Number.isFinite(capacity) || capacity <= 0) {
			formError = "Capacity must be a number greater than 0.";
			return false;
		}
		const rent = Number(form.monthly_rent);
		if (!Number.isFinite(rent) || rent < 0) {
			formError = "Monthly rent must be a number greater than or equal to 0.";
			return false;
		}
		return true;
	}

	async function submit() {
		formError = "";
		submitting = true;
		try {
			if (!validate()) return;
			const payload = {
				tenant_id: $tenant?.tenantId,
				building_id: form.building_id,
				name: form.name.trim(),
				type: form.type,
				capacity: Number(form.capacity),
				monthly_rent: Number(form.monthly_rent),
				status: form.status
			};
			const { error } = form.id
				? await updateRoom(form.id, payload)
				: await createRoom(payload);
			if (error) {
				formError = error.message;
				toast.error(form.id ? "Failed to update room" : "Failed to create room", {
					description: error.message
				});
				return;
			}
			toast.success(form.id ? "Room updated" : "Room created");
			dialogOpen = false;
			await loadList(query);
		} finally {
			submitting = false;
		}
	}

	async function deleteRoom(room: Room) {
		deletingId = room.id;
		const { error } = await removeRoom(room.id);
		deletingId = null;
		if (error) {
			if (error.code === "23503") {
				toast.error("Cannot delete room", {
					description: `Room "${room.name}" is referenced by other data (e.g. contracts or bills) and cannot be removed.`
				});
			} else {
				toast.error("Failed to delete room", { description: error.message });
			}
			return;
		}
		toast.success(`Room "${room.name}" deleted`);
		await loadList(query);
	}

	function formatIDR(n: number) {
		return n.toLocaleString("id-ID");
	}

	// Derived: unique locations from buildings
	const locations = $derived(
		Array.from(new Set(buildings.map((b) => b.locations?.name).filter(Boolean))) as string[]
	);

	// Derived: buildings filtered by selected location
	const filteredBuildings = $derived(
		filterLocation
			? buildings.filter((b) => b.locations?.name === filterLocation)
			: buildings
	);

	$effect(() => {
		if (filterBuilding && !filteredBuildings.some((b) => b.id === filterBuilding)) filterBuilding = "";
	});

	// The location field only narrows the building list; the building decides
	// the room's real placement.
	const formLocations = $derived(
		Array.from(new Set(buildings.map((b) => b.locations?.name).filter(Boolean))) as string[]
	);
	const formBuildings = $derived(
		form.location_id ? buildings.filter((b) => b.locations?.name === form.location_id) : buildings
	);

	// A location change can hide the chosen building, so drop it rather than
	// keeping a value the user can no longer see.
	$effect(() => {
		if (form.building_id && !formBuildings.some((b) => b.id === form.building_id)) form.building_id = "";
	});

	function selectBuilding(buildingId: string) {
		form.building_id = buildingId;
		form.location_id = buildings.find((b) => b.id === buildingId)?.locations?.name ?? form.location_id;
	}

	const ROOM_STATUS_BADGE: Record<Room["status"], string> = {
		available: "border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
		reserved: "border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300",
		occupied: "border-sky-300 bg-sky-100 text-sky-800 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-300",
		maintenance: "border-border bg-muted text-muted-foreground"
	};

	function clearFilters() {
		filterQuery = "";
		filterLocation = "";
		filterBuilding = "";
	}

	function hasActiveFilters() {
		return searchQuery() !== "" || filterLocation !== "" || filterBuilding !== "";
	}

	const SORT_OPTIONS: { key: SortKey; label: string }[] = [
		{ key: "location", label: "Location" },
		{ key: "building", label: "Building" },
		{ key: "name", label: "Name" },
		{ key: "rent", label: "Monthly rent" },
		{ key: "status", label: "Status" },
		{ key: "type", label: "Type" },
		{ key: "capacity", label: "Capacity" }
	];

	// ---- column visibility + detail ----
	const COLUMNS = [
		{ key: "name", label: "Name", locked: true },
		{ key: "building", label: "Building" },
		{ key: "location", label: "Location" },
		{ key: "type", label: "Type" },
		{ key: "capacity", label: "Capacity" },
		{ key: "rent", label: "Monthly rent" },
		{ key: "status", label: "Status" }
	];
	let visible = $state<Record<string, boolean>>({
		name: true,
		building: true,
		location: true,
		type: true,
		capacity: true,
		rent: true,
		status: true
	});
	let detail = $state<Room | null>(null);
	const detailFields = (r: Room) => [
		{ label: "Name", value: r.name },
		{ label: "Building", value: r.building_name },
		{ label: "Location", value: r.location_name },
		{ label: "Type", value: r.type },
		{ label: "Capacity", value: r.capacity },
		{ label: "Monthly rent", value: `Rp ${formatIDR(r.monthly_rent)}` },
		{ label: "Status", value: r.status },
		{ label: "Room ID", value: r.id, mono: true, full: true }
	];
</script>

<svelte:head><title>Rooms</title></svelte:head>
<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">Rooms</h1>
			<p class="text-sm text-muted-foreground">Manage rooms within buildings</p>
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
									{ (searchQuery() ? 1 : 0) + (filterLocation ? 1 : 0) + (filterBuilding ? 1 : 0) }
								</Badge>
							{/if}
						</Button>
					{/snippet}
				</PopoverTrigger>
				<PopoverContent class="w-80 p-4" side="bottom" align="end">
					<div class="space-y-4">
						<div>
							<Label for="filter-name" class="text-sm font-medium">Name</Label>
							<Input
								id="filter-name"
								bind:value={filterQuery}
								placeholder="Search rooms..."
							/>
						</div>
						<div>
							<Label class="text-sm font-medium">Location</Label>
							<FilterCombobox bind:value={filterLocation} items={[{value: "", label: "All locations"}, ...locations.map(l => ({value: l, label: l}))]} placeholder="All locations" />
						</div>
						<div>
							<Label class="text-sm font-medium">Building</Label>
							<FilterCombobox bind:value={filterBuilding} items={[{value: "", label: "All buildings"}, ...filteredBuildings.map(b => ({value: b.id, label: b.name}))]} placeholder="All buildings" />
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
			<ColumnMenu bind:visible options={COLUMNS} storageKey="kos.columns.rooms" />
		</div>

		<Button size="sm" onclick={openCreate}><Plus class="h-4 w-4" /> Add room</Button>
	</div>

	<div class="rounded-2xl border bg-card">
		{#if loading}
				<Table>
					<TableBody>
						{#each [1, 2, 3] as _}
							<TableRow>
								<TableCell><Skeleton class="h-4 w-20" /></TableCell>
								<TableCell><Skeleton class="h-4 w-24" /></TableCell>
								<TableCell><Skeleton class="h-4 w-20" /></TableCell>
								<TableCell><Skeleton class="h-4 w-16" /></TableCell>
								<TableCell><Skeleton class="h-4 w-12" /></TableCell>
								<TableCell><Skeleton class="h-4 w-24" /></TableCell>
								<TableCell><Skeleton class="h-4 w-20" /></TableCell>
								<TableCell class="text-right"><Skeleton class="h-4 w-16" /></TableCell>
							</TableRow>
						{/each}
					</TableBody>
				</Table>
			{:else if total === 0 && hasActiveFilters()}
			<div class="flex flex-col items-center gap-1 p-10 text-center">
				<p class="text-sm font-medium">No rooms match your filters</p>
				<p class="text-sm text-muted-foreground">Try adjusting or clearing the filters.</p>
				<Button variant="outline" size="sm" class="mt-2" onclick={clearFilters}>
					<X class="h-4 w-4 mr-2" /> Clear filters
				</Button>
			</div>
		{:else if total === 0}
			<div class="flex flex-col items-center gap-1 p-10 text-center">
				<p class="text-sm font-medium">No rooms yet</p>
				<p class="text-sm text-muted-foreground">Use "Add room" to create one.</p>
			</div>
		{:else}
			<Table>
				<TableHeader>
					<TableRow>
						{#if visible.name !== false}<TableHead>Name</TableHead>{/if}
						{#if visible.building !== false}<TableHead>Building</TableHead>{/if}
						{#if visible.location !== false}<TableHead>Location</TableHead>{/if}
						{#if visible.type !== false}<TableHead>Type</TableHead>{/if}
						{#if visible.capacity !== false}<TableHead>Capacity</TableHead>{/if}
						{#if visible.rent !== false}<TableHead>Monthly rent</TableHead>{/if}
						{#if visible.status !== false}<TableHead>Status</TableHead>{/if}
						<TableHead class="text-right">Actions</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{#each rooms as room (room.id)}
						<TableRow>
							{#if visible.name !== false}<TableCell class="font-medium">{room.name}</TableCell>{/if}
							{#if visible.building !== false}<TableCell>{room.building_name ?? "—"}</TableCell>{/if}
							{#if visible.location !== false}<TableCell>{room.location_name ?? "—"}</TableCell>{/if}
							{#if visible.type !== false}<TableCell><Badge variant="outline">{room.type}</Badge></TableCell>{/if}
							{#if visible.capacity !== false}<TableCell>{room.capacity}</TableCell>{/if}
							{#if visible.rent !== false}<TableCell>Rp {formatIDR(room.monthly_rent)}</TableCell>{/if}
							{#if visible.status !== false}
								<TableCell>
									<Badge variant="outline" class={ROOM_STATUS_BADGE[room.status]}>{room.status}</Badge>
								</TableCell>
							{/if}
							<TableCell class="text-right">
								<div class="flex justify-end gap-1">
									<Button variant="ghost" size="icon-sm" onclick={() => (detail = room)} aria-label="Room details">
										<Info />
									</Button>
									<Button variant="ghost" size="icon-sm" onclick={() => openEdit(room)} aria-label="Edit room">
										<Pencil />
									</Button>
									<Button
										variant="ghost"
										size="icon-sm"
										onclick={() => deleteRoom(room)}
										disabled={deletingId === room.id}
										aria-label="Delete room"
									>
										<Trash2 />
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
	title={detail?.name ?? "Room"}
	description="Room details"
	fields={detail ? detailFields(detail) : []}
/>

<Dialog bind:open={dialogOpen}>
	<DialogContent class="sm:max-w-lg">
		<DialogHeader>
			<DialogTitle>{form.id ? "Edit room" : "Add room"}</DialogTitle>
			<DialogDescription>
				{form.id ? "Update the room details below." : "Fill in the details to create a new room."}
			</DialogDescription>
		</DialogHeader>

		<div class="grid gap-4">
			<div class="grid gap-2">
				<Label for="room-location">Location</Label>
				<FieldCombobox
					id="room-location"
					bind:value={form.location_id}
					items={[
						{ value: "", label: "All locations" },
						...formLocations.map((name) => ({ value: name, label: name }))
					]}
					placeholder="All locations"
					searchPlaceholder="Search locations..."
				/>
			</div>

			<div class="grid gap-2">
				<Label for="room-building">Building *</Label>
				<FieldCombobox
					id="room-building"
					value={form.building_id}
					items={formBuildings.map((b) => ({ value: b.id, label: b.name, hint: b.locations?.name }))}
					placeholder="Select building"
					searchPlaceholder="Search buildings..."
					onchange={selectBuilding}
				/>
			</div>

			<div class="grid gap-2">
				<Label for="room-name">Name *</Label>
				<Input id="room-name" bind:value={form.name} placeholder="e.g. A-101" />
			</div>

			<div class="grid grid-cols-2 gap-4">
				<div class="grid gap-2">
					<Label for="room-type">Type *</Label>
					<Select type="single" bind:value={form.type} items={[...ROOM_TYPES]}>
						<SelectTrigger id="room-type" class="w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{#each ROOM_TYPES as t (t.value)}
								<SelectItem value={t.value} label={t.label}>{t.label}</SelectItem>
							{/each}
						</SelectContent>
					</Select>
				</div>
				<div class="grid gap-2">
					<Label for="room-status">Status *</Label>
					<Select type="single" bind:value={form.status} items={[...ROOM_STATUSES]}>
						<SelectTrigger id="room-status" class="w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{#each ROOM_STATUSES as s (s.value)}
								<SelectItem value={s.value} label={s.label}>{s.label}</SelectItem>
							{/each}
						</SelectContent>
					</Select>
				</div>
			</div>

			<div class="grid grid-cols-2 gap-4">
				<div class="grid gap-2">
					<Label for="room-capacity">Capacity *</Label>
					<Input id="room-capacity" type="number" min="1" bind:value={form.capacity} placeholder="0" />
				</div>
				<div class="grid gap-2">
					<Label for="room-rent">Monthly rent (IDR)</Label>
					<Input id="room-rent" type="number" min="0" step="any" bind:value={form.monthly_rent} placeholder="0" />
				</div>
			</div>

			{#if formError}
				<p class="text-sm text-destructive">{formError}</p>
			{/if}
		</div>

		<DialogFooter>
			<Button variant="outline" onclick={() => (dialogOpen = false)} disabled={submitting}>Cancel</Button>
			<Button onclick={submit} disabled={submitting}>
				{submitting ? "Saving…" : form.id ? "Save changes" : "Create room"}
			</Button>
		</DialogFooter>
	</DialogContent>
</Dialog>
