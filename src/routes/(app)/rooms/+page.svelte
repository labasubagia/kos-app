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
	import { Pencil, Trash2, Plus } from "@lucide/svelte";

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
					{#each rooms as room (room.id)}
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
