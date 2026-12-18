<script lang="ts">
	import { onMount } from "svelte";
	import { page as currentPage } from "$app/state";
	import {
		createRoom,
		generateBills,
		listBilledContractIds,
		listBuildingsWithLocations,
		listContractDetailsByIds,
		listPaymentsByIds,
		listRoomNamesInBuilding,
		listRoomPayableContracts,
		listRoomsPage,
		recordPayment,
		removeRoom,
		updateRoom,
	} from "$lib/db";
	import { existingRoomRunNames, ROOM_RUN_MAX, ROOM_RUN_MIN, roomRunNames } from "$lib/logic/room-run";
	import { toast } from "svelte-sonner";
	import { t } from "svelte-i18n";
	import { tenant, businessToday } from "$lib/stores/auth.svelte";
	import { Button } from "$lib/components/ui/button/index.js";
	import { Input } from "$lib/components/ui/input/index.js";
	import { Label } from "$lib/components/ui/label/index.js";
	import { Badge } from "$lib/components/ui/badge/index.js";
	import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "$lib/components/ui/table/index.js";
	import RowActions, { actionsColumnClass, type RowAction } from "$lib/components/app/row-actions.svelte";
	import RowActionsSkeleton from "$lib/components/app/row-actions-skeleton.svelte";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import EntityDialog from "$lib/components/app/entity-dialog.svelte";
	import ListCard from "$lib/components/app/list-card.svelte";
	import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "$lib/components/ui/select/index.js";

	import { Pencil, Trash2, Plus, Filter, X, Info, Banknote, FilePlus2 } from "@lucide/svelte";
	import { FilterCombobox, FieldCombobox } from "$lib/components/ui/combobox/index.js";
	import { type SortState } from "$lib/sorting";
	import FilterBar from "$lib/components/app/filter-bar.svelte";
	import RecordDetail from "$lib/components/app/record-detail.svelte";
	import TablePagination from "$lib/components/app/table-pagination.svelte";
	import AddBillDialog from "$lib/components/add-bill-dialog.svelte";
	import RecordPaymentDialog from "$lib/components/record-payment-dialog.svelte";
	import PaymentResultBar from "$lib/components/payment-result-bar.svelte";
	import PaymentReceiptDialog from "$lib/components/payment-receipt-dialog.svelte";
	import type { BillableContract } from "$lib/logic/bills";
	import {
		buildPayableContracts,
		type PayableContract,
		type PayableContractSource,
		type PaymentRow,
	} from "$lib/logic/payments";
	import { createListPage, type PageRequest } from "$lib/list-page.svelte";
	import { debouncedValue } from "$lib/debounced.svelte";

	type Room = {
		id: string;
		building_id: string;
		name: string;
		type: "regular" | "vip";
		capacity: number;
		monthly_rent: number;
		status: "available" | "upcoming" | "occupied" | "maintenance";
		building_name: string;
		location_name: string;
		/** The active contract of the room, from `v_rooms_list` (#433). */
		contract_id: string | null;
		renter_name: string | null;
		has_current_bill: boolean;
		has_open_bill: boolean;
	};

	type Building = {
		id: string;
		name: string;
		locations: { name: string };
	};

	const ROOM_TYPES = $derived([
		{ value: "regular", label: $t("status.roomType.regular") },
		{ value: "vip", label: $t("status.roomType.vip") },
	] as const);

	// The dialog edits what a contract cannot state. Occupancy is not editable: the
	// server derives it from the active contract (#396).
	const ROOM_SERVICE_STATES = $derived([
		{ value: "available", label: $t("rooms.serviceInService") },
		{ value: "maintenance", label: $t("rooms.serviceOutOfService") },
	] as const);

	// The race guard and page clamping live in createListPage; these are the
	// plain names the markup reads.
	const list = createListPage<Room>({
		onError: (message) => toast.error($t("rooms.errors.load"), { description: message }),
	});
	const rooms = $derived(list.rows);
	const total = $derived(list.total);
	const loading = $derived(list.loading);
	let buildings = $state<Building[]>([]);

	// Filter state
	let filterQuery = $state("");
	const searchQuery = debouncedValue(() => filterQuery);
	let filterLocation = $state("");
	let filterBuilding = $state("");

	type SortKey = "location" | "building" | "name" | "rent" | "status" | "type" | "capacity";
	let sorts = $state<SortState<SortKey>[]>([]);

	const emptyForm = () => ({
		id: "" as string,
		location_id: "" as string,
		building_id: "" as string,
		name: "" as string,
		type: "regular" as "regular" | "vip",
		capacity: "" as string,
		monthly_rent: "" as string,
		/** The service state the owner decides. Occupancy is derived (#396). */
		status: "available" as "available" | "maintenance",
	});
	let form = $state(emptyForm());
	let dialogOpen = $state(false);
	let submitting = $state(false);
	let formError = $state("");
	let deletingId = $state<string | null>(null);
	let runMode = $state(false);
	let runCount = $state("4");

	const runPreview = $derived.by(() => {
		if (!runMode) return null;
		const names = roomRunNames(form.name, Number(runCount));
		return names.length ? { first: names[0], last: names[names.length - 1], count: names.length } : null;
	});

	// The helper drops a response that a newer request has superseded.
	const loadPage = (request: PageRequest) =>
		listRoomsPage({
			name: searchQuery(),
			location: filterLocation,
			buildingId: filterBuilding,
			sorts,
			page: request.page,
			pageSize: request.pageSize,
		});

	let buildingsSeq = 0;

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
		// A building row links here with ?building=<id>&new=1, so "Add room" on the parent
		// opens this dialog with the building already chosen (#178). An unknown id is
		// ignored rather than preselected - a stale link should not invent placement.
		if (currentPage.url.searchParams.get("new") !== "1") return;
		const buildingId = currentPage.url.searchParams.get("building") ?? "";
		openCreate(buildings.some((b) => b.id === buildingId) ? buildingId : "");
	});

	$effect(() => {
		void list.load(loadPage);
	});

	// A filter or sort change starts again from the first page.
	const filterSignature = $derived(JSON.stringify([searchQuery(), filterLocation, filterBuilding, sorts]));
	let lastSignature = "";
	$effect(() => {
		if (filterSignature === lastSignature) return;
		lastSignature = filterSignature;
		// Only the filter/sort inputs are read here, so paging never re-triggers this.
		list.resetPage();
	});

	function openCreate(buildingId = "") {
		form = emptyForm();
		formError = "";
		runMode = false;
		runCount = "4";
		if (buildingId) {
			selectBuilding(buildingId);
			// Rent repeats inside a building, so the previous room's figure is the best
			// available starting point; nothing is guessed when this building has no room
			// loaded yet. The field stays editable either way.
			const sibling = list.rows.find((r) => r.building_id === buildingId);
			if (sibling) form.monthly_rent = String(sibling.monthly_rent);
		}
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
			status: room.status === "maintenance" ? "maintenance" : "available",
		};
		formError = "";
		runMode = false;
		dialogOpen = true;
	}

	function validate(): boolean {
		if (!form.building_id) {
			formError = $t("rooms.errors.buildingRequired");
			return false;
		}
		if (runMode && !form.id) {
			const count = Number(runCount);
			if (!Number.isInteger(count) || count < ROOM_RUN_MIN || count > ROOM_RUN_MAX) {
				formError = $t("rooms.errors.runCount", { values: { min: ROOM_RUN_MIN, max: ROOM_RUN_MAX } });
				return false;
			}
			if (roomRunNames(form.name, count).length === 0) {
				formError = $t("rooms.errors.pattern");
				return false;
			}
		} else if (!form.name.trim()) {
			formError = $t("rooms.errors.nameRequired");
			return false;
		}
		const capacity = Number(form.capacity);
		if (!form.capacity || !Number.isFinite(capacity) || capacity <= 0) {
			formError = $t("rooms.errors.capacity");
			return false;
		}
		const rent = Number(form.monthly_rent);
		if (!Number.isFinite(rent) || rent < 0) {
			formError = $t("rooms.errors.rent");
			return false;
		}
		return true;
	}

	// `addAnother` keeps the dialog open after a create, holding building, type,
	// capacity, rent and status: twelve rooms should cost one visit, not twelve (#178).
	async function submit(addAnother = false) {
		formError = "";
		const creating = !form.id;
		submitting = true;
		try {
			if (!validate()) return;
			const tenantId = $tenant?.tenantId;
			if (!tenantId) {
				formError = $t("rooms.errors.noTenant");
				return;
			}
			const base = {
				tenant_id: tenantId,
				building_id: form.building_id,
				type: form.type,
				capacity: Number(form.capacity),
				monthly_rent: Number(form.monthly_rent),
				status: form.status,
			};
			if (runMode && creating) {
				await createRun(base);
				return;
			}
			const payload = { ...base, name: form.name.trim() };
			const { error } = form.id ? await updateRoom(form.id, payload) : await createRoom(payload);
			if (error) {
				formError = error.message;
				toast.error(form.id ? $t("rooms.errors.update") : $t("rooms.errors.create"), {
					description: error.message,
				});
				return;
			}
			toast.success(form.id ? $t("rooms.updated") : $t("rooms.created"));
			// A batch clears the name only: it is the one field that must differ per room.
			// The fields are disabled while the request is in flight (see the markup), so a
			// keystroke cannot arrive between the save landing and this clear and vanish.
			// Editing keeps closing the dialog, because "add another" is not an edit action.
			if (addAnother && creating) {
				form = { ...form, name: "" };
				await list.load(loadPage);
				return;
			}
			dialogOpen = false;
			await list.load(loadPage);
		} finally {
			submitting = false;
		}
	}

	// N inserts, not one transaction: the report names what landed and what did not,
	// which is the honest result when row 7 hits a constraint (#200).
	async function createRun(base: Omit<Parameters<typeof createRoom>[0], "name">) {
		const names = roomRunNames(form.name, Number(runCount));
		const checked = await listRoomNamesInBuilding(form.building_id, names);
		if (checked.error) {
			formError = $t("rooms.errors.checkNames", { values: { message: checked.error.message } });
			return;
		}
		const conflicts = existingRoomRunNames(
			names,
			(checked.data ?? []).map((room) => room.name),
		);
		if (conflicts.length) {
			formError = $t("rooms.errors.conflicts", { values: { names: conflicts.join(", ") } });
			return;
		}

		const created: string[] = [];
		const failed: { name: string; reason: string }[] = [];
		for (const name of names) {
			const { error } = await createRoom({ ...base, name });
			if (!error) {
				created.push(name);
				continue;
			}
			failed.push({ name, reason: error.code === "23505" ? $t("rooms.conflictReason") : error.message });
		}
		await list.load(loadPage);

		if (failed.length === 0) {
			toast.success($t("rooms.runCreated", { values: { count: created.length } }));
			dialogOpen = false;
			return;
		}
		toast.warning(
			created.length
				? $t("rooms.runPartial", { values: { created: created.length, total: names.length } })
				: $t("rooms.runNone"),
			{
				description:
					(created.length ? $t("rooms.runCreatedList", { values: { list: created.join(", ") } }) : "") +
					$t("rooms.runFailedList", {
						values: { list: failed.map((row) => `${row.name} (${row.reason})`).join(", ") },
					}),
				duration: 15000,
			},
		);
		dialogOpen = false;
	}

	// The secondary footer action: same handler, told to keep the dialog open.
	const onsecondary = () => submit(true);

	async function deleteRoom(room: Room) {
		deletingId = room.id;
		const { error } = await removeRoom(room.id);
		deletingId = null;
		if (error) {
			if (error.code === "23503") {
				toast.error($t("rooms.errors.deleteBlocked"), {
					description: $t("rooms.errors.deleteBlockedText", { values: { name: room.name } }),
				});
			} else {
				toast.error($t("rooms.errors.delete"), { description: error.message });
			}
			return;
		}
		toast.success($t("rooms.deleted", { values: { name: room.name } }));
		await list.load(loadPage);
	}

	// ---- billing and payment from the room row (#433) ----
	// The payer names the room, not the renter. The row action opens the same
	// dialogs as the Bills and Payments pages, preset to the room's contracts.
	const currentPeriod = $derived(($businessToday ?? "").slice(0, 7));
	let payOpen = $state(false);
	let payContracts = $state<PayableContract[]>([]);
	let payPreset = $state<string | null>(null);
	let payResult = $state<{ renter: string; amount: number; payments: PaymentRow[] } | null>(null);
	let receiptPayment = $state<PaymentRow | null>(null);
	let billOpen = $state(false);
	let billContracts = $state<BillableContract[]>([]);
	let billPreset = $state<string | null>(null);

	async function openRoomPayment(room: Room) {
		const { data, error } = await listRoomPayableContracts(room.id);
		if (error) {
			toast.error($t("rooms.errors.loadRoomPayment"), { description: error.message });
			return;
		}
		// A room can hold the active contract and a closed contract that still owes
		// money. Preselect the active contract, and keep the others selectable.
		const options = buildPayableContracts((data ?? []) as unknown as PayableContractSource[], currentPeriod);
		if (options.length === 0) return;
		payContracts = options;
		payPreset = options.find((c) => c.id === room.contract_id)?.id ?? options[0].id;
		payOpen = true;
	}

	async function openRoomBill(room: Room) {
		if (!room.contract_id) return;
		const { data, error } = await listContractDetailsByIds([room.contract_id]);
		if (error) {
			toast.error($t("rooms.errors.loadRoomBill"), { description: error.message });
			return;
		}
		const row = (data ?? [])[0] as unknown as BillableContract | undefined;
		if (!row) return;
		billContracts = [row];
		billPreset = row.id;
		billOpen = true;
	}

	async function submitRoomRecord(input: {
		p_contract_id: string;
		p_amount: number;
		p_method: "cash" | "transfer";
		p_date?: string;
		p_notes: string | null;
		p_bill_id: string | null;
	}) {
		const { data: idsRaw, error } = await recordPayment(input);
		if (error) return { error: error.message, payments: [] as PaymentRow[] };
		const ids = Array.isArray(idsRaw) ? idsRaw : [];
		const { data: rows } = ids.length ? await listPaymentsByIds(ids) : { data: [] };
		const byId = new Map(((rows ?? []) as unknown as PaymentRow[]).map((p) => [p.id, p]));
		const booked = ids.map((id) => byId.get(id)).filter((p): p is PaymentRow => !!p);
		return { error: null, payments: booked };
	}

	async function onRoomBooked(result: { renter: string; amount: number; payments: PaymentRow[] }) {
		payResult = result;
		await list.load(loadPage);
	}

	async function checkRoomBilled(period: string) {
		const { data, error } = await listBilledContractIds(period);
		return error ? { ids: [], error: error.message } : { ids: data ?? [] };
	}

	async function addRoomBill(period: string, contractId: string) {
		const { error } = await generateBills({ p_period: period, p_contract_id: contractId });
		return { error: error?.message ?? null };
	}

	async function onRoomBillAdded() {
		await list.load(loadPage);
	}

	function openReceipt(p: PaymentRow) {
		receiptPayment = p;
	}

	function roomActions(room: Room): RowAction[] {
		const actions: RowAction[] = [
			{
				label: $t("action.details"),
				ariaLabel: $t("rooms.detailsAria"),
				icon: Info,
				onclick: () => (detail = room),
			},
			{
				label: $t("action.edit"),
				ariaLabel: $t("rooms.editAria"),
				icon: Pencil,
				onclick: () => openEdit(room),
			},
		];
		if (room.has_open_bill) {
			actions.push({
				label: $t("rooms.recordPayment"),
				ariaLabel: $t("rooms.recordPaymentAria", { values: { name: room.name } }),
				icon: Banknote,
				onclick: () => void openRoomPayment(room),
			});
		}
		if (room.status === "occupied" && !room.has_current_bill) {
			actions.push({
				label: $t("rooms.issueBill"),
				ariaLabel: $t("rooms.issueBillAria", { values: { name: room.name } }),
				icon: FilePlus2,
				onclick: () => void openRoomBill(room),
			});
		}
		actions.push({
			label: $t("action.delete"),
			ariaLabel: $t("rooms.deleteAria"),
			icon: Trash2,
			tone: "destructive",
			disabled: deletingId === room.id,
			onclick: () => deleteRoom(room),
		});
		return actions;
	}

	function formatIDR(n: number) {
		return n.toLocaleString("id-ID");
	}

	// When there is nowhere to put a room, the missing prerequisite is the answer:
	// "use Add room" is advice that cannot be followed yet (#178).
	const roomsEmptyText = $derived(buildings.length === 0 ? $t("rooms.emptyNoBuilding") : $t("rooms.emptyText"));

	// Derived: unique locations from buildings
	const locations = $derived(Array.from(new Set(buildings.map((b) => b.locations?.name).filter(Boolean))) as string[]);

	// Derived: buildings filtered by selected location
	const filteredBuildings = $derived(
		filterLocation ? buildings.filter((b) => b.locations?.name === filterLocation) : buildings,
	);

	$effect(() => {
		if (filterBuilding && !filteredBuildings.some((b) => b.id === filterBuilding)) filterBuilding = "";
	});

	// The location field only narrows the building list; the building decides
	// the room's real placement.
	const formLocations = $derived(
		Array.from(new Set(buildings.map((b) => b.locations?.name).filter(Boolean))) as string[],
	);
	const formBuildings = $derived(
		form.location_id ? buildings.filter((b) => b.locations?.name === form.location_id) : buildings,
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
		available:
			"border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
		upcoming:
			"border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300",
		occupied: "border-sky-300 bg-sky-100 text-sky-800 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-300",
		maintenance: "border-border bg-muted text-muted-foreground",
	};

	function clearFilters() {
		filterQuery = "";
		filterLocation = "";
		filterBuilding = "";
	}

	function hasActiveFilters() {
		return searchQuery() !== "" || filterLocation !== "" || filterBuilding !== "";
	}

	const SORT_OPTIONS = $derived<{ key: SortKey; label: string }[]>([
		{ key: "location", label: $t("field.location") },
		{ key: "building", label: $t("field.building") },
		{ key: "name", label: $t("field.name") },
		{ key: "rent", label: $t("field.monthlyRent") },
		{ key: "status", label: $t("field.status") },
		{ key: "type", label: $t("field.type") },
		{ key: "capacity", label: $t("field.capacity") },
	]);

	// ---- column visibility + detail ----
	const COLUMNS = $derived([
		{ key: "name", label: $t("field.name"), locked: true },
		{ key: "building", label: $t("field.building") },
		{ key: "location", label: $t("field.location") },
		{ key: "type", label: $t("field.type") },
		{ key: "capacity", label: $t("field.capacity") },
		{ key: "rent", label: $t("field.monthlyRent") },
		{ key: "status", label: $t("field.status") },
	]);
	let visible = $state<Record<string, boolean>>({
		name: true,
		building: true,
		location: true,
		type: true,
		capacity: true,
		rent: true,
		status: true,
	});
	let detail = $state<Room | null>(null);
	const detailFields = (r: Room) => [
		{ label: $t("field.name"), value: r.name },
		{ label: $t("field.building"), value: r.building_name },
		{ label: $t("field.location"), value: r.location_name },
		{ label: $t("field.type"), value: $t(`status.roomType.${r.type}`) },
		{ label: $t("field.capacity"), value: r.capacity },
		{ label: $t("field.monthlyRent"), value: formatIDR(r.monthly_rent) },
		{ label: $t("field.status"), value: $t(`status.room.${r.status}`) },
		{ label: $t("field.roomId"), value: r.id, mono: true, full: true },
	];
</script>

<svelte:head><title>{$t("rooms.title")}</title></svelte:head>
<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">{$t("rooms.title")}</h1>
			<p class="text-sm text-muted-foreground">{$t("rooms.subtitle")}</p>
		</div>
	</div>

	{#if payResult}
		<PaymentResultBar result={payResult} onDismiss={() => (payResult = null)} onPrint={openReceipt} />
	{/if}

	<FilterBar
		activeFilters={hasActiveFilters()}
		activeCount={(searchQuery() ? 1 : 0) + (filterLocation ? 1 : 0) + (filterBuilding ? 1 : 0)}
		onClear={clearFilters}
		bind:sorts
		sortOptions={SORT_OPTIONS}
		bind:visible
		columns={COLUMNS}
		storageKey="kos.columns.rooms"
	>
		{#snippet searchField()}
			<Input
				id="filter-name"
				bind:value={filterQuery}
				placeholder={$t("rooms.searchPlaceholder")}
				aria-label={$t("rooms.searchAria")}
			/>
		{/snippet}
		{#snippet fields()}
			<div>
				<Label for="rm-location" class="text-sm font-medium">{$t("field.location")}</Label>
				<FilterCombobox
					id="rm-location"
					bind:value={filterLocation}
					items={[{ value: "", label: $t("common.allLocations") }, ...locations.map((l) => ({ value: l, label: l }))]}
					placeholder={$t("common.allLocations")}
				/>
			</div>
			<div>
				<Label for="rm-building" class="text-sm font-medium">{$t("field.building")}</Label>
				<FilterCombobox
					id="rm-building"
					bind:value={filterBuilding}
					items={[
						{ value: "", label: $t("common.allBuildings") },
						...filteredBuildings.map((b) => ({ value: b.id, label: b.name })),
					]}
					placeholder={$t("common.allBuildings")}
				/>
			</div>
		{/snippet}
		{#snippet actions()}
			<Button size="sm" onclick={() => openCreate()}><Plus class="h-4 w-4" /> {$t("rooms.add")}</Button>
		{/snippet}
	</FilterBar>

	<ListCard
		{loading}
		{total}
		filtered={hasActiveFilters()}
		filteredTitle={$t("rooms.filteredTitle")}
		filteredText={$t("list.filteredText")}
		emptyTitle={$t("rooms.emptyTitle")}
		emptyText={roomsEmptyText}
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
								<TableCell><Skeleton class="h-4 w-20" /></TableCell>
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
						{#if visible.name !== false}<TableHead>{$t("field.name")}</TableHead>{/if}
						{#if visible.building !== false}<TableHead>{$t("field.building")}</TableHead>{/if}
						{#if visible.location !== false}<TableHead>{$t("field.location")}</TableHead>{/if}
						{#if visible.type !== false}<TableHead>{$t("field.type")}</TableHead>{/if}
						{#if visible.capacity !== false}<TableHead>{$t("field.capacity")}</TableHead>{/if}
						{#if visible.rent !== false}<TableHead>{$t("field.monthlyRent")}</TableHead>{/if}
						{#if visible.status !== false}<TableHead>{$t("field.status")}</TableHead>{/if}
						<TableHead class={actionsColumnClass(5)}>{$t("field.actions")}</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{#each rooms as room (room.id)}
						<TableRow>
							{#if visible.name !== false}<TableCell class="font-medium">{room.name}</TableCell>{/if}
							{#if visible.building !== false}<TableCell>{room.building_name ?? "—"}</TableCell>{/if}
							{#if visible.location !== false}<TableCell>{room.location_name ?? "—"}</TableCell>{/if}
							{#if visible.type !== false}<TableCell
									><Badge variant="outline">{$t(`status.roomType.${room.type}`)}</Badge></TableCell
								>{/if}
							{#if visible.capacity !== false}<TableCell>{room.capacity}</TableCell>{/if}
							{#if visible.rent !== false}<TableCell>{formatIDR(room.monthly_rent)}</TableCell>{/if}
							{#if visible.status !== false}
								<TableCell>
									<Badge variant="outline" class={ROOM_STATUS_BADGE[room.status]}
										>{$t(`status.room.${room.status}`)}</Badge
									>
								</TableCell>
							{/if}
							<TableCell>
								<RowActions actions={roomActions(room)} />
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
	title={detail?.name ?? $t("field.room")}
	description={$t("rooms.detailDescription")}
	fields={detail ? detailFields(detail) : []}
/>

<RecordPaymentDialog
	bind:open={payOpen}
	contracts={payContracts}
	mode="room"
	presetContractId={payPreset}
	defaultDate={$businessToday ?? ""}
	onRecord={submitRoomRecord}
	onBooked={onRoomBooked}
/>
<PaymentReceiptDialog payment={receiptPayment} onClose={() => (receiptPayment = null)} />

<AddBillDialog
	bind:open={billOpen}
	contracts={billContracts}
	presetContractId={billPreset}
	initialPeriod={currentPeriod}
	onCheckBilled={checkRoomBilled}
	onAddBill={addRoomBill}
	onAdded={onRoomBillAdded}
/>

<EntityDialog
	bind:open={dialogOpen}
	title={form.id ? $t("rooms.edit") : runMode ? $t("rooms.addRooms") : $t("rooms.add")}
	description={form.id
		? $t("rooms.editDescription")
		: runMode
			? $t("rooms.runDescription")
			: $t("rooms.addDescription")}
	error={formError}
	{submitting}
	isEdit={!!form.id}
	size="lg"
	layout="grid"
	saveLabel={$t("rooms.saveLabel")}
	createLabel={runMode ? $t("rooms.createRoomsLabel") : $t("rooms.createLabel")}
	secondaryLabel={form.id || runMode ? "" : $t("common.saveAndAddAnother")}
	{onsecondary}
	onsubmit={() => submit()}
>
	{#snippet fields()}
		<div class="grid gap-2">
			<Label for="room-location">{$t("field.location")}</Label>
			<FieldCombobox
				id="room-location"
				bind:value={form.location_id}
				items={[
					{ value: "", label: $t("common.allLocations") },
					...formLocations.map((name) => ({ value: name, label: name })),
				]}
				placeholder={$t("common.allLocations")}
				searchPlaceholder={$t("buildings.searchLocations")}
			/>
		</div>

		<div class="grid gap-2">
			<Label for="room-building">{$t("rooms.buildingLabel")}</Label>
			<FieldCombobox
				id="room-building"
				value={form.building_id}
				items={formBuildings.map((b) => ({ value: b.id, label: b.name, hint: b.locations?.name }))}
				placeholder={$t("rooms.selectBuilding")}
				searchPlaceholder={$t("buildings.searchAria")}
				onchange={selectBuilding}
			/>
		</div>

		<div class="grid gap-2">
			<div class="flex items-center justify-between gap-2">
				<Label for="room-name">{runMode ? $t("rooms.namePatternLabel") : $t("rooms.nameLabel")}</Label>
				{#if !form.id}
					<Button
						type="button"
						variant="link"
						size="sm"
						class="h-auto p-0 text-xs"
						disabled={submitting}
						onclick={() => {
							runMode = !runMode;
							formError = "";
						}}
					>
						{runMode ? $t("rooms.switchToSingle") : $t("rooms.switchToRun")}
					</Button>
				{/if}
			</div>
			<Input id="room-name" bind:value={form.name} placeholder={$t("rooms.namePlaceholder")} disabled={submitting} />
			{#if runMode}
				<p class="text-xs text-muted-foreground">{$t("rooms.namePatternHint")}</p>
			{/if}
		</div>

		{#if runMode}
			<div class="grid gap-2">
				<Label for="room-run-count">{$t("rooms.runCountLabel")}</Label>
				<Input
					id="room-run-count"
					type="number"
					min={ROOM_RUN_MIN}
					max={ROOM_RUN_MAX}
					bind:value={runCount}
					disabled={submitting}
				/>
				{#if runPreview}
					<p class="text-xs text-muted-foreground" data-testid="room-run-preview">
						{$t("rooms.runPreview", {
							values: { first: runPreview.first, last: runPreview.last, count: runPreview.count },
						})}
					</p>
				{/if}
			</div>
		{/if}

		<div class="grid grid-cols-2 gap-4">
			<div class="grid content-start gap-2">
				<Label for="room-type">{$t("rooms.typeLabel")}</Label>
				<Select type="single" bind:value={form.type} items={[...ROOM_TYPES]} disabled={submitting}>
					<SelectTrigger id="room-type" class="w-full">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{#each ROOM_TYPES as option (option.value)}
							<SelectItem value={option.value} label={option.label}>{option.label}</SelectItem>
						{/each}
					</SelectContent>
				</Select>
			</div>
			<div class="grid content-start gap-2">
				<Label for="room-status">{$t("rooms.statusLabel")}</Label>
				<Select type="single" bind:value={form.status} items={[...ROOM_SERVICE_STATES]} disabled={submitting}>
					<SelectTrigger id="room-status" class="w-full">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{#each ROOM_SERVICE_STATES as option (option.value)}
							<SelectItem value={option.value} label={option.label}>{option.label}</SelectItem>
						{/each}
					</SelectContent>
				</Select>
				<p class="text-xs text-muted-foreground">{$t("rooms.occupancyNote")}</p>
			</div>
		</div>

		<div class="grid grid-cols-2 gap-4">
			<div class="grid content-start gap-2">
				<Label for="room-capacity">{$t("rooms.capacityLabel")}</Label>
				<Input
					id="room-capacity"
					type="number"
					min="1"
					bind:value={form.capacity}
					placeholder="1"
					disabled={submitting}
				/>
			</div>
			<div class="grid content-start gap-2">
				<Label for="room-rent">{$t("rooms.rentLabel")}</Label>
				<Input
					id="room-rent"
					type="number"
					min="0"
					step="any"
					bind:value={form.monthly_rent}
					placeholder="0"
					disabled={submitting}
				/>
			</div>
		</div>
	{/snippet}
</EntityDialog>
