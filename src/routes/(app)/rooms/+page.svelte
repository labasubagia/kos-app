<script lang="ts">
	import { onMount } from "svelte";
	import { createRoom, listBuildingsWithLocations, listRoomsDetailed, removeRoom, updateRoom } from "$lib/db";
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
import { Pencil, Trash2, Plus, Filter, ArrowUpDown, X, ChevronDown, ChevronUp, ArrowUp, ArrowDown } from "@lucide/svelte";

	type Room = {
		id: string;
		building_id: string;
		name: string;
		type: "regular" | "vip";
		capacity: number;
		monthly_rent: number;
		status: "available" | "reserved" | "occupied" | "maintenance";
		buildings: { id: string; name: string; locations: { name: string } } | null;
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
	let loading = $state(true);

	// Filter state
	let filterQuery = $state("");
	let filterLocation = $state("");
	let filterBuilding = $state("");

	// Sort state: ordered list of sort columns
	type SortKey = "location" | "building" | "name" | "rent" | "status" | "type" | "capacity";
	type SortDir = "asc" | "desc";
	let sorts = $state<{ key: SortKey; dir: SortDir }[]>([]);

	const emptyForm = () => ({
		id: "" as string,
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

	// Only the newest response may touch its state, so a slow mount fetch cannot
	// overwrite rows created after it.
	let roomsSeq = 0;
	let buildingsSeq = 0;

	async function loadRooms() {
		const seq = ++roomsSeq;
		const { data, error } = await listRoomsDetailed();
		if (seq !== roomsSeq) return;
		if (error) {
			toast.error("Failed to load rooms", { description: error.message });
			return;
		}
		rooms = (data ?? []) as unknown as Room[];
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
		try {
			await Promise.all([loadRooms(), loadBuildings()]);
		} finally {
			loading = false;
		}
	});

	function openCreate() {
		form = emptyForm();
		formError = "";
		dialogOpen = true;
	}

	function openEdit(room: Room) {
		form = {
			id: room.id,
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
			await loadRooms();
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
		await loadRooms();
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

function moveSort(index: number, delta: number) {
	const newIndex = index + delta;
	if (newIndex < 0 || newIndex >= sorts.length) return;
	const next = [...sorts];
	[next[index], next[newIndex]] = [next[newIndex], next[index]];
	sorts = next;
}

	// Accessor for sort keys
	function sortValue(room: Room, key: SortKey): string | number {
		switch (key) {
			case "location":
				return room.buildings?.locations?.name ?? "";
			case "building":
				return room.buildings?.name ?? "";
			case "name":
				return room.name;
			case "rent":
				return room.monthly_rent;
			case "status":
				return room.status;
			case "type":
				return room.type;
			case "capacity":
				return room.capacity;
		}
	}

	// Derived: filtered and sorted rooms
	const visibleRooms = $derived(
		rooms
			.filter((r) => {
				if (filterQuery && !r.name.toLowerCase().includes(filterQuery.toLowerCase())) return false;
				if (filterLocation && r.buildings?.locations?.name !== filterLocation) return false;
				if (filterBuilding && r.building_id !== filterBuilding) return false;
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

	function clearFilters() {
		filterQuery = "";
		filterLocation = "";
		filterBuilding = "";
	}

	function hasActiveFilters() {
		return filterQuery !== "" || filterLocation !== "" || filterBuilding !== "";
	}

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

	const SORT_OPTIONS: { key: SortKey; label: string }[] = [
		{ key: "location", label: "Location" },
		{ key: "building", label: "Building" },
		{ key: "name", label: "Name" },
		{ key: "rent", label: "Monthly rent" },
		{ key: "status", label: "Status" },
		{ key: "type", label: "Type" },
		{ key: "capacity", label: "Capacity" }
	];
</script>

<svelte:head><title>Rooms</title></svelte:head>
<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">Rooms</h1>
			<p class="text-sm text-muted-foreground">Manage rooms within buildings</p>
		</div>
		<div class="flex flex-wrap gap-2 sm:justify-end">
			<Button onclick={openCreate}><Plus class="h-4 w-4" /> Add room</Button>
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
								{ (filterQuery ? 1 : 0) + (filterLocation ? 1 : 0) + (filterBuilding ? 1 : 0) }
							</Badge>
						{/if}
					</Button>
				{/snippet}
			</PopoverTrigger>
			<PopoverContent class="w-80 p-4" side="bottom" align="end">
				<div class="space-y-4">
					<div>
						<Label for="filter-name" class="text-xs font-medium">Name</Label>
						<Input
							id="filter-name"
							bind:value={filterQuery}
							placeholder="Search rooms..."
							class="mt-1"
						/>
					</div>
					<div>
						<Label for="filter-location" class="text-xs font-medium">Location</Label>
					<Select
						type="single"
						bind:value={filterLocation}
						items={[{value: "", label: "All locations"}, ...locations.map(l => ({value: l, label: l}))]}
					>
						<SelectTrigger id="filter-location" class="w-full mt-1">
							<SelectValue placeholder="All locations" />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="">All locations</SelectItem>
							{#each locations as loc (loc)}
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
						items={[{value: "", label: "All buildings"}, ...filteredBuildings.map(b => ({value: b.id, label: b.name}))]}
					>
						<SelectTrigger id="filter-building" class="w-full mt-1">
							<SelectValue placeholder="All buildings" />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="">All buildings</SelectItem>
							{#each filteredBuildings as b (b.id)}
								<SelectItem value={b.id} label={b.name}>{b.name}</SelectItem>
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
					<!-- Active sorts (priority order) -->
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
								<!-- Direction toggle button -->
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
				<!-- Available columns to add -->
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
			{:else if rooms.length === 0}
			<div class="flex flex-col items-center gap-1 p-10 text-center">
				<p class="text-sm font-medium">No rooms yet</p>
				<p class="text-sm text-muted-foreground">Use "Add room" to create one.</p>
			</div>
			{:else if visibleRooms.length === 0}
			<div class="flex flex-col items-center gap-1 p-10 text-center">
				<p class="text-sm font-medium">No rooms match your filters</p>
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
						<TableHead>Building</TableHead>
						<TableHead>Location</TableHead>
						<TableHead>Type</TableHead>
						<TableHead>Capacity</TableHead>
						<TableHead>Monthly rent</TableHead>
						<TableHead>Status</TableHead>
						<TableHead class="text-right">Actions</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{#each visibleRooms as room (room.id)}
						<TableRow>
							<TableCell class="font-medium">{room.name}</TableCell>
							<TableCell>{room.buildings?.name ?? "—"}</TableCell>
							<TableCell>{room.buildings?.locations.name ?? "—"}</TableCell>
							<TableCell><Badge variant="outline">{room.type}</Badge></TableCell>
							<TableCell>{room.capacity}</TableCell>
							<TableCell>Rp {formatIDR(room.monthly_rent)}</TableCell>
							<TableCell><Badge>{room.status}</Badge></TableCell>
							<TableCell class="text-right">
								<div class="flex justify-end gap-1">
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
	</div>
</div>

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
				<Label for="room-building">Building *</Label>
				<Select type="single" bind:value={form.building_id}>
					<SelectTrigger id="room-building" class="w-full">
						<SelectValue placeholder="Select building" />
					</SelectTrigger>
					<SelectContent>
						{#each buildings as building (building.id)}
							<SelectItem value={building.id} label={`${building.name} (${building.locations.name})`}>
								{building.name} ({building.locations.name})
							</SelectItem>
						{/each}
					</SelectContent>
				</Select>
			</div>

			<div class="grid gap-2">
				<Label for="room-name">Name *</Label>
				<Input id="room-name" bind:value={form.name} placeholder="e.g. A-101" />
			</div>

			<div class="grid grid-cols-2 gap-4">
				<div class="grid gap-2">
					<Label for="room-type">Type *</Label>
					<Select type="single" bind:value={form.type}>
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
					<Select type="single" bind:value={form.status}>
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
