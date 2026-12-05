<script lang="ts">
	import { onMount, type ComponentProps } from "svelte";
	import {
		checkInContract,
		checkInContractWithRenter,
		checkOutContract,
		extendContract,
		getTenantSettings,
		listAvailableRooms,
		listContractsPage,
		listPlacementOptions,
		listRenters,
		listRentersWithoutActiveContract,
	} from "$lib/db";
	import * as Table from "$lib/components/ui/table";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import * as Dialog from "$lib/components/ui/dialog";
	import * as Input from "$lib/components/ui/input";
	import { Label } from "$lib/components/ui/label/index.js";
	import { FilterCombobox, FieldCombobox } from "$lib/components/ui/combobox/index.js";
	import { RangeCalendar } from "$lib/components/ui/range-calendar/index.js";
	import { Button } from "$lib/components/ui/button/index.js";
	import { Badge } from "$lib/components/ui/badge/index.js";
	import DatePicker from "$lib/components/date-picker.svelte";
	import { toast } from "svelte-sonner";
	import { t } from "svelte-i18n";
	import { depositRefund, isValidContractDates } from "$lib/logic/contracts";
	import { dueDateFor, formatIDR } from "$lib/logic/bills";
	import { Popover, PopoverContent, PopoverTrigger } from "$lib/components/ui/popover/index.js";
	import { type SortState } from "$lib/sorting";
	import { debouncedValue } from "$lib/debounced.svelte";
	import { tenant } from "$lib/stores/auth.svelte";
	import FilterBar from "$lib/components/app/filter-bar.svelte";
	import ListCard from "$lib/components/app/list-card.svelte";
	import TablePagination from "$lib/components/app/table-pagination.svelte";
	import { createListPage, type PageRequest } from "$lib/list-page.svelte";
	import RecordDetail from "$lib/components/app/record-detail.svelte";
	import { CalendarRange, Info } from "@lucide/svelte";

	type Building = { name: string; locations: { name: string } };
	type Room = {
		id: string;
		name: string;
		status: string;
		monthly_rent: number;
		building_id: string;
		buildings: Building | null;
	};
	type Renter = { id: string; name: string };
	type Placement = {
		id: string;
		name: string;
		building_id: string;
		building_name: string;
		location_name: string;
	};
	type Contract = {
		id: string;
		start_date: string;
		end_date: string | null;
		monthly_rent: number;
		deposit: number;
		due_day: number;
		grace_days: number;
		late_fee_per_period: number;
		active: boolean;
		renter_name: string;
		room_name: string;
		building_name: string;
		location_name: string;
	};

	// The race guard and page clamping live in createListPage; these are the
	// plain names the markup and query read.
	const list = createListPage<Contract>({
		onError: (message) => toast.error("Failed to load contracts", { description: message }),
	});
	const contracts = $derived(list.rows);
	const total = $derived(list.total);
	const page = $derived(list.page);
	const pageSize = $derived(list.pageSize);
	const loading = $derived(list.loading);
	let rooms = $state<Room[]>([]);
	let renters = $state<Renter[]>([]);
	let allRenters = $state<Renter[]>([]);
	let placements = $state<Placement[]>([]);
	// Contract policy the check-in dialog inherits unless the owner changes it.
	let workspaceDefaults = $state({ graceDays: 0, lateFee: 0 });

	const idr = formatIDR;
	const contractPlace = (c: Contract) => [c.location_name, c.building_name, c.room_name].filter(Boolean).join(" – ");

	type SortKey = "renter" | "location" | "building" | "room" | "start" | "end" | "rent";
	// ---- filter/sort ----
	let filterRenter = $state("");
	let filterLocation = $state("");
	let filterBuilding = $state("");
	let filterRoom = $state("");
	let filterSearch = $state("");
	const searchQuery = debouncedValue(() => filterSearch);
	let dateRange = $state<ComponentProps<typeof RangeCalendar>["value"]>(undefined);
	let rangeOpen = $state(false);
	const rangeFrom = $derived(dateRange?.start ? dateRange.start.toString() : "");
	const rangeTo = $derived(dateRange?.end ? dateRange.end.toString() : "");
	const dateRangeLabel = $derived.by(() => {
		const start = dateRange?.start?.toString();
		const end = dateRange?.end?.toString();
		if (start && end) return `${start} – ${end}`;
		if (start) return `From ${start}`;
		if (end) return `Until ${end}`;
		return "Any start date";
	});

	let sorts = $state<SortState<SortKey>[]>([]);

	const query = $derived({
		page,
		pageSize,
		search: searchQuery(),
		renter: filterRenter,
		location: filterLocation,
		building: filterBuilding,
		room: filterRoom,
		from: rangeFrom,
		to: rangeTo,
		sorts,
	});

	// The filter lists every renter of the tenant; the check-in dialog needs the
	// without-active-contract subset, which must not feed the filter menu.
	const renterNames = $derived([...new Set(allRenters.map((r) => r.name))].toSorted());
	const contractLocations = $derived([...new Set(placements.map((p) => p.location_name))].toSorted());
	const contractBuildings = $derived(
		[
			...new Set(
				placements.filter((p) => !filterLocation || p.location_name === filterLocation).map((p) => p.building_name),
			),
		].toSorted(),
	);
	const contractRooms = $derived(
		[
			...new Set(
				placements
					.filter(
						(p) =>
							(!filterLocation || p.location_name === filterLocation) &&
							(!filterBuilding || p.building_name === filterBuilding),
					)
					.map((p) => p.name),
			),
		].toSorted(),
	);

	const loadPage = (request: PageRequest) =>
		listContractsPage({ ...query, page: request.page, pageSize: request.pageSize });

	async function loadWorkspaceDefaults() {
		const tenantId = $tenant?.tenantId;
		if (!tenantId) return;
		const { data, error } = await getTenantSettings(tenantId);
		if (!error && data) {
			workspaceDefaults = { graceDays: data.grace_days, lateFee: Number(data.late_fee_per_period) };
		}
	}

	async function loadOptions() {
		const [r, rn, p, ar] = await Promise.all([
			listAvailableRooms(),
			listRentersWithoutActiveContract(),
			listPlacementOptions(),
			listRenters(),
		]);
		rooms = (r.data ?? []) as unknown as Room[];
		renters = (rn.data ?? []) as Renter[];
		allRenters = (ar.data ?? []) as Renter[];
		placements = (p.data ?? []) as unknown as Placement[];
	}

	$effect(() => {
		void list.load(loadPage);
	});

	// A filter or sort change starts again from the first page.
	const filterSignature = $derived(
		JSON.stringify([
			searchQuery(),
			filterRenter,
			filterLocation,
			filterBuilding,
			filterRoom,
			rangeFrom,
			rangeTo,
			sorts,
		]),
	);
	let lastSignature = "";
	$effect(() => {
		if (filterSignature === lastSignature) return;
		lastSignature = filterSignature;
		// Only the filter/sort inputs are read here, so paging never re-triggers this.
		list.resetPage();
	});

	onMount(() => {
		void Promise.all([loadOptions(), loadWorkspaceDefaults()]);
	});

	// A parent filter can remove a child's option. Clear the stale child so the
	// trigger never reads "All ..." while an invisible value still narrows the list.
	$effect(() => {
		if (filterBuilding && !contractBuildings.includes(filterBuilding)) {
			filterBuilding = "";
			filterRoom = "";
		} else if (filterRoom && !contractRooms.includes(filterRoom)) {
			filterRoom = "";
		}
	});

	const SORT_OPTIONS: { key: SortKey; label: string }[] = [
		{ key: "renter", label: "Renter" },
		{ key: "location", label: "Location" },
		{ key: "building", label: "Building" },
		{ key: "room", label: "Room" },
		{ key: "start", label: "Start date" },
		{ key: "end", label: "End date" },
		{ key: "rent", label: "Rent" },
	];

	// ---- column visibility + detail ----
	const COLUMNS = [
		{ key: "renter", label: "Renter", locked: true },
		{ key: "room", label: "Room" },
		{ key: "start", label: "Start" },
		{ key: "end", label: "End" },
		{ key: "rent", label: "Rent" },
		{ key: "deposit", label: "Deposit" },
		{ key: "status", label: "Status" },
	];
	let visible = $state<Record<string, boolean>>({
		renter: true,
		room: true,
		start: true,
		end: true,
		rent: true,
		deposit: true,
		status: true,
	});
	let detail = $state<Contract | null>(null);
	const detailFields = (c: Contract) => [
		{ label: "Renter", value: c.renter_name },
		{ label: "Location", value: c.location_name },
		{ label: "Building", value: c.building_name },
		{ label: "Room", value: c.room_name },
		{ label: "Start date", value: c.start_date },
		{ label: "End date", value: c.end_date },
		{ label: "Monthly rent", value: idr(c.monthly_rent) },
		{ label: "Deposit", value: idr(c.deposit) },
		{ label: "Due day (from start date)", value: c.due_day },
		{ label: "Grace days", value: c.grace_days },
		{ label: "Late fee per period", value: idr(c.late_fee_per_period) },
		{ label: "Status", value: c.active ? "Active" : "Closed" },
		{ label: "Contract ID", value: c.id, mono: true, full: true },
	];

	function clearFilters() {
		filterSearch = "";
		filterRenter = "";
		filterLocation = "";
		filterBuilding = "";
		filterRoom = "";
		dateRange = undefined;
	}

	function hasActiveFilters() {
		return (
			filterSearch !== "" ||
			filterRenter !== "" ||
			filterLocation !== "" ||
			filterBuilding !== "" ||
			filterRoom !== "" ||
			rangeFrom !== "" ||
			rangeTo !== ""
		);
	}

	// ---- check-in dialog ----
	let openCheckIn = $state(false);
	let ciRenter = $state("");
	let ciNewRenter = $state(false);
	let ciRenterName = $state("");
	let ciRenterPhone = $state("");
	let ciRenterEmail = $state("");
	let ciRenterNik = $state("");
	let ciLocation = $state("");
	let ciBuilding = $state("");
	let ciRoom = $state("");
	let ciStart = $state("");
	let ciEnd = $state("");
	let ciRent = $state<number | null>(null);
	let ciDeposit = $state<number | null>(null);
	let ciGrace = $state(0);
	let ciLateFee = $state<number | null>(null);
	let ciTermsOpen = $state(false);
	let ciPolicyOpen = $state(false);
	let ciPolicyOverride = $state(false);
	let ciBusy = $state(false);
	const ciFirstDue = $derived(ciStart ? dueDateFor(ciStart.slice(0, 7), ciStart) : "");
	const ciDueDay = $derived(ciStart ? Number(ciStart.slice(8, 10)) : null);

	// Placement pickers narrow top-down: location -> building -> room. Leaving a
	// level empty keeps every option of the level below it.
	const ciLocations = $derived(
		Array.from(new Set(rooms.map((r) => r.buildings?.locations?.name).filter(Boolean))) as string[],
	);
	// Keyed by id: two buildings in different locations may share a name.
	const ciBuildings = $derived(
		Array.from(
			new Map(
				rooms
					.filter((r) => r.buildings && (!ciLocation || r.buildings.locations?.name === ciLocation))
					.map((r) => [
						r.building_id,
						{ id: r.building_id, name: r.buildings!.name, location: r.buildings!.locations?.name ?? "" },
					]),
			).values(),
		).toSorted((a, b) => a.name.localeCompare(b.name)),
	);
	const ciRooms = $derived(
		rooms.filter(
			(r) =>
				(!ciLocation || r.buildings?.locations?.name === ciLocation) && (!ciBuilding || r.building_id === ciBuilding),
		),
	);

	// A parent choice can hide the current child; drop it so the trigger never
	// shows a value that is no longer in the list.
	$effect(() => {
		if (ciBuilding && !ciBuildings.some((b) => b.id === ciBuilding)) ciBuilding = "";
		if (ciRoom && !ciRooms.some((r) => r.id === ciRoom)) ciRoom = "";
	});

	function selectCheckInRoom(roomId: string) {
		ciRoom = roomId;
		const room = rooms.find((r) => r.id === roomId);
		if (room) ciRent = room.monthly_rent;
	}

	function selectCheckInRenter(value: string) {
		if (value === "new") {
			ciNewRenter = true;
			ciRenter = "";
			return;
		}
		ciNewRenter = false;
		ciRenter = value;
	}

	function resetCheckIn() {
		ciRenter = ciRoom = ciStart = ciEnd = "";
		ciLocation = ciBuilding = "";
		ciRent = ciDeposit = null;
		ciGrace = workspaceDefaults.graceDays;
		ciLateFee = workspaceDefaults.lateFee;
		ciTermsOpen = false;
		ciPolicyOpen = false;
		ciPolicyOverride = false;
		ciNewRenter = false;
		ciRenterName = ciRenterPhone = ciRenterEmail = ciRenterNik = "";
	}

	async function submitCheckIn() {
		if (ciNewRenter && (!ciRenterName.trim() || !ciRenterPhone.trim())) {
			toast.error("Renter name and phone are required");
			return;
		}
		if ((!ciNewRenter && !ciRenter) || !ciRoom || !ciStart || !ciRent) {
			toast.error("Renter, room, start date and rent are required");
			return;
		}
		if (!isValidContractDates(ciStart, ciEnd)) {
			toast.error("End date must be after start date");
			return;
		}
		ciBusy = true;
		const { error } = ciNewRenter
			? await checkInContractWithRenter({
					p_renter_name: ciRenterName.trim(),
					p_renter_phone: ciRenterPhone.trim(),
					p_renter_email: ciRenterEmail.trim() || null,
					p_renter_nik: ciRenterNik.trim() || null,
					p_room_id: ciRoom,
					p_start_date: ciStart,
					p_end_date: ciEnd || null,
					p_monthly_rent: Number(ciRent),
					p_deposit: Number(ciDeposit ?? 0),
					p_grace_days: ciPolicyOverride ? ciGrace : null,
					p_late_fee_per_period: ciPolicyOverride ? Number(ciLateFee ?? 0) : null,
				})
			: await checkInContract({
					p_renter_id: ciRenter,
					p_room_id: ciRoom,
					p_start_date: ciStart,
					p_end_date: ciEnd || null,
					p_monthly_rent: Number(ciRent),
					p_deposit: Number(ciDeposit ?? 0),
					p_grace_days: ciPolicyOverride ? ciGrace : null,
					p_late_fee_per_period: ciPolicyOverride ? Number(ciLateFee ?? 0) : null,
				});
		ciBusy = false;
		if (error) {
			toast.error(error.message);
			return;
		}
		toast.success("Checked in");
		openCheckIn = false;
		resetCheckIn();
		await Promise.all([list.load(loadPage), loadOptions()]);
	}

	// ---- extend dialog ----
	let openExtend = $state(false);
	let extendTarget = $state<Contract | null>(null);
	let extEnd = $state("");
	let extBusy = $state(false);

	function startExtend(c: Contract) {
		extendTarget = c;
		extEnd = "";
		openExtend = true;
	}

	function submitExtend() {
		if (!extendTarget || !extEnd) {
			toast.error("New end date required");
			return;
		}
		void (async () => {
			extBusy = true;
			const { error } = await extendContract({
				p_contract_id: extendTarget.id,
				p_new_end_date: extEnd,
			});
			extBusy = false;
			if (error) {
				toast.error(error.message);
				return;
			}
			toast.success("Contract extended");
			openExtend = false;
			extendTarget = null;
			await Promise.all([list.load(loadPage), loadOptions()]);
		})();
	}

	// ---- check-out dialog ----
	let openCheckout = $state(false);
	let checkoutTarget = $state<Contract | null>(null);
	let coDeductions = $state<number | null>(null);
	let coBusy = $state(false);

	function startCheckout(c: Contract) {
		checkoutTarget = c;
		coDeductions = null;
		openCheckout = true;
	}

	function submitCheckout() {
		if (!checkoutTarget) return;
		void (async () => {
			coBusy = true;
			const { data, error } = await checkOutContract({
				p_contract_id: checkoutTarget.id,
				p_deductions: Number(coDeductions ?? 0),
			});
			coBusy = false;
			if (error) {
				toast.error(error.message);
				return;
			}
			toast.success(`Checked out — deposit refund ${idr(Number(data))}`);
			openCheckout = false;
			checkoutTarget = null;
			await Promise.all([list.load(loadPage), loadOptions()]);
		})();
	}
</script>

<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">Contracts</h1>
			<p class="text-sm text-muted-foreground">Check-in, extend, and check-out</p>
		</div>
	</div>

	<FilterBar
		activeFilters={hasActiveFilters()}
		activeCount={(filterSearch ? 1 : 0) +
			(filterRenter ? 1 : 0) +
			(filterLocation ? 1 : 0) +
			(filterBuilding ? 1 : 0) +
			(filterRoom ? 1 : 0) +
			(dateRange ? 1 : 0)}
		onClear={clearFilters}
		bind:sorts
		sortOptions={SORT_OPTIONS}
		bind:visible
		columns={COLUMNS}
		storageKey="kos.columns.contracts"
	>
		{#snippet searchField()}
			<Input.Root
				id="filter-search"
				bind:value={filterSearch}
				placeholder="Search contracts..."
				aria-label="Search contracts"
			/>
		{/snippet}
		{#snippet fields()}
			<div>
				<Label class="text-sm font-medium">Renter</Label>
				<FilterCombobox
					bind:value={filterRenter}
					items={[{ value: "", label: "All renters" }, ...renterNames.map((n) => ({ value: n, label: n }))]}
					placeholder="All renters"
				/>
			</div>
			<div>
				<Label class="text-sm font-medium">Location</Label>
				<FilterCombobox
					bind:value={filterLocation}
					items={[{ value: "", label: "All locations" }, ...contractLocations.map((l) => ({ value: l, label: l }))]}
					placeholder="All locations"
				/>
			</div>
			<div>
				<Label class="text-sm font-medium">Building</Label>
				<FilterCombobox
					bind:value={filterBuilding}
					items={[{ value: "", label: "All buildings" }, ...contractBuildings.map((b) => ({ value: b, label: b }))]}
					placeholder="All buildings"
				/>
			</div>
			<div>
				<Label class="text-sm font-medium">Room</Label>
				<FilterCombobox
					bind:value={filterRoom}
					items={[{ value: "", label: "All rooms" }, ...contractRooms.map((r) => ({ value: r, label: r }))]}
					placeholder="All rooms"
				/>
			</div>
			<div>
				<Label class="text-sm font-medium">Start date range</Label>
				<Popover bind:open={rangeOpen}>
					<PopoverTrigger>
						{#snippet child({ props })}
							<Button variant="outline" {...props} class="h-10 w-full justify-start gap-2 font-normal">
								<CalendarRange class="h-4 w-4 shrink-0 opacity-60" />
								<span class="truncate">{dateRangeLabel}</span>
							</Button>
						{/snippet}
					</PopoverTrigger>
					<PopoverContent class="w-auto p-0" side="bottom" align="start">
						<RangeCalendar
							bind:value={dateRange}
							onValueChange={(next) => {
								if (next?.start && next?.end) rangeOpen = false;
							}}
						/>
						{#if dateRange}
							<div class="border-t p-2">
								<Button variant="ghost" size="sm" class="w-full" onclick={() => (dateRange = undefined)}>
									Clear dates
								</Button>
							</div>
						{/if}
					</PopoverContent>
				</Popover>
			</div>
		{/snippet}
		{#snippet actions()}
			<Button
				size="sm"
				onclick={() => {
					resetCheckIn();
					openCheckIn = true;
				}}>Check-in</Button
			>
		{/snippet}
	</FilterBar>

	<ListCard
		{loading}
		{total}
		filtered={hasActiveFilters()}
		filteredTitle="No contracts match your filters"
		filteredText="Try adjusting or clearing the filters."
		emptyTitle="No contracts yet"
		emptyText="Create your first contract to get started."
		onClear={clearFilters}
		bind:page={list.page}
		bind:pageSize={list.pageSize}
	>
		{#snippet skeleton()}
			<Table.Root>
				<Table.Body>
					{#each [1, 2, 3] as _}
						<Table.Row>
							{#each COLUMNS.filter((c) => visible[c.key] !== false) as col (col.key)}
								<Table.Cell class={col.key === "rent" || col.key === "deposit" ? "text-right" : ""}>
									<Skeleton class="ml-auto h-4 w-20" />
								</Table.Cell>
							{/each}
							<Table.Cell class="text-right"><Skeleton class="ml-auto h-4 w-20" /></Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		{/snippet}
		{#snippet table()}
			<Table.Root>
				<Table.Header>
					<Table.Row>
						{#if visible.renter !== false}<Table.Head>Renter</Table.Head>{/if}
						{#if visible.room !== false}<Table.Head>Room</Table.Head>{/if}
						{#if visible.start !== false}<Table.Head>Start</Table.Head>{/if}
						{#if visible.end !== false}<Table.Head>End</Table.Head>{/if}
						{#if visible.rent !== false}<Table.Head class="text-right">Rent</Table.Head>{/if}
						{#if visible.deposit !== false}<Table.Head class="text-right">Deposit</Table.Head>{/if}
						{#if visible.status !== false}<Table.Head>Status</Table.Head>{/if}
						<Table.Head class="text-right">Actions</Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#each contracts as c (c.id)}
						<Table.Row>
							{#if visible.renter !== false}<Table.Cell class="font-medium">{c.renter_name}</Table.Cell>{/if}
							{#if visible.room !== false}<Table.Cell>{contractPlace(c)}</Table.Cell>{/if}
							{#if visible.start !== false}<Table.Cell>{c.start_date}</Table.Cell>{/if}
							{#if visible.end !== false}<Table.Cell>{c.end_date ?? "—"}</Table.Cell>{/if}
							{#if visible.rent !== false}<Table.Cell class="text-right">{idr(c.monthly_rent)}</Table.Cell>{/if}
							{#if visible.deposit !== false}<Table.Cell class="text-right">{idr(c.deposit)}</Table.Cell>{/if}
							{#if visible.status !== false}
								<Table.Cell>
									{#if c.active}
										<Badge>Active</Badge>
									{:else}
										<Badge variant="secondary">Closed</Badge>
									{/if}
								</Table.Cell>
							{/if}
							<Table.Cell class="text-right">
								<Button
									variant="ghost"
									size="sm"
									onclick={() => (detail = c)}
									title="Details"
									aria-label={`Details for ${c.renter_name}`}
								>
									<Info class="h-4 w-4" />
								</Button>
								{#if c.active}
									<Button variant="ghost" size="sm" onclick={() => startExtend(c)}>Extend</Button>
									<Button variant="ghost" size="sm" onclick={() => startCheckout(c)}>Check out</Button>
								{/if}
							</Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		{/snippet}
	</ListCard>

	<!-- Detail dialog -->
	<RecordDetail
		open={detail !== null}
		onOpenChange={(o) => {
			if (!o) detail = null;
		}}
		title={detail?.renter_name ?? "Contract"}
		description="Contract details"
		fields={detail ? detailFields(detail) : []}
	/>

	<!-- Check-in dialog -->
	<Dialog.Root bind:open={openCheckIn}>
		<Dialog.Content class="max-h-[calc(100dvh-2rem)] overflow-y-auto">
			<Dialog.Header>
				<Dialog.Title>Check-in</Dialog.Title>
				<Dialog.Description>Create a new active contract</Dialog.Description>
			</Dialog.Header>
			<div class="grid gap-4 py-4">
				<div class="grid gap-2">
					<Label for="ci-renter">Renter</Label>
					<FieldCombobox
						id="ci-renter"
						bind:value={ciRenter}
						items={[
							...renters.map((r) => ({ value: r.id, label: r.name })),
							{ value: "new", label: "Add new renter…" },
						]}
						placeholder="Select renter"
						searchPlaceholder="Search renters..."
						emptyText={renters.length === 0 ? "Every renter already has a contract." : "No renter found."}
						onchange={selectCheckInRenter}
					/>
					<p class="text-muted-foreground text-xs">Only renters without an active contract are listed.</p>
					{#if ciNewRenter}
						<div class="grid gap-2">
							<Label for="ci-renter-name">New renter name</Label>
							<Input.Root id="ci-renter-name" bind:value={ciRenterName} placeholder="Full name" />
						</div>
						<div class="grid gap-2">
							<Label for="ci-renter-phone">New renter phone</Label>
							<Input.Root id="ci-renter-phone" bind:value={ciRenterPhone} placeholder="08..." />
						</div>
						<div class="grid grid-cols-2 gap-4">
							<div class="grid gap-2">
								<Label for="ci-renter-email">Email (optional)</Label>
								<Input.Root id="ci-renter-email" type="email" bind:value={ciRenterEmail} />
							</div>
							<div class="grid gap-2">
								<Label for="ci-renter-nik">NIK (optional)</Label>
								<Input.Root id="ci-renter-nik" bind:value={ciRenterNik} />
							</div>
						</div>
						<p class="text-muted-foreground text-xs">
							The renter is created when you check in; Cancel leaves no row behind.
						</p>
					{/if}
				</div>
				<div class="grid grid-cols-2 gap-4">
					<div class="grid gap-2">
						<Label for="ci-location">Location</Label>
						<FieldCombobox
							id="ci-location"
							bind:value={ciLocation}
							items={[
								{ value: "", label: "All locations" },
								...ciLocations.map((name) => ({ value: name, label: name })),
							]}
							placeholder="All locations"
							searchPlaceholder="Search locations..."
						/>
					</div>
					<div class="grid gap-2">
						<Label for="ci-building">Building</Label>
						<FieldCombobox
							id="ci-building"
							bind:value={ciBuilding}
							items={[
								{ value: "", label: "All buildings" },
								...ciBuildings.map((b) => ({ value: b.id, label: b.name, hint: b.location })),
							]}
							placeholder="All buildings"
							searchPlaceholder="Search buildings..."
						/>
					</div>
				</div>
				<div class="grid gap-2">
					<Label for="ci-room">Room</Label>
					<FieldCombobox
						id="ci-room"
						value={ciRoom}
						items={ciRooms.map((r) => ({
							value: r.id,
							label: r.name,
							hint: [r.buildings?.name, r.buildings?.locations?.name].filter(Boolean).join(" · "),
						}))}
						placeholder="Select available room"
						searchPlaceholder="Search rooms..."
						emptyText="No available room matches."
						onchange={selectCheckInRoom}
					/>
				</div>
				<div class="grid grid-cols-2 gap-4">
					<div class="grid gap-2">
						<Label>Start date</Label>
						<DatePicker bind:value={ciStart} placeholder="Select start date" />
						{#if ciStart}
							<p class="text-muted-foreground text-xs">
								First bill due {ciFirstDue} · due day {ciDueDay}
							</p>
						{/if}
					</div>
					<div class="grid gap-2">
						<Label>End date (optional)</Label>
						<DatePicker bind:value={ciEnd} placeholder="Select end date" />
					</div>
				</div>
				{#if !ciTermsOpen}
					<div class="flex items-center justify-between gap-2 rounded border p-3 text-sm">
						<span>Rent {idr(ciRent ?? 0)} · Deposit {idr(ciDeposit ?? 0)}</span>
						<Button variant="ghost" size="sm" onclick={() => (ciTermsOpen = true)}>Change rent/deposit</Button>
					</div>
				{:else}
					<div class="grid grid-cols-2 gap-4">
						<div class="grid gap-2">
							<Label for="ci-rent">Monthly rent (IDR)</Label>
							<Input.Root id="ci-rent" type="number" min="0" bind:value={ciRent} placeholder="0" />
						</div>
						<div class="grid gap-2">
							<Label for="ci-deposit">Deposit (IDR)</Label>
							<Input.Root id="ci-deposit" type="number" min="0" bind:value={ciDeposit} placeholder="0" />
						</div>
					</div>
					<Button variant="ghost" size="sm" class="self-start" onclick={() => (ciTermsOpen = false)}>
						Done editing terms
					</Button>
				{/if}
				<div class="rounded border p-3 text-sm">
					<div class="flex items-center justify-between gap-2">
						<span>
							Grace {ciGrace} days · Late fee {idr(Number(ciLateFee ?? 0))}
						</span>
						<Button variant="ghost" size="sm" onclick={() => (ciPolicyOpen = !ciPolicyOpen)}>Change</Button>
					</div>
					{#if ciPolicyOpen}
						<div class="mt-3 grid grid-cols-2 gap-4">
							<div class="grid gap-2">
								<Label for="ci-grace">Grace days</Label>
								<Input.Root
									id="ci-grace"
									type="number"
									min="0"
									bind:value={ciGrace}
									oninput={() => (ciPolicyOverride = true)}
								/>
							</div>
							<div class="grid gap-2">
								<Label for="ci-late-fee">Late fee (IDR)</Label>
								<Input.Root
									id="ci-late-fee"
									type="number"
									min="0"
									bind:value={ciLateFee}
									oninput={() => (ciPolicyOverride = true)}
								/>
							</div>
						</div>
						<p class="text-muted-foreground mt-2 text-xs">
							Workspace default: {workspaceDefaults.graceDays} grace days · {idr(workspaceDefaults.lateFee)} late fee.
						</p>
					{/if}
				</div>
			</div>
			<Dialog.Footer>
				<Button variant="outline" onclick={() => (openCheckIn = false)}>Cancel</Button>
				<Button onclick={submitCheckIn} disabled={ciBusy}>{ciBusy ? "Saving…" : "Check in"}</Button>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>

	<!-- Extend dialog -->
	<Dialog.Root bind:open={openExtend}>
		<Dialog.Content>
			<Dialog.Header>
				<Dialog.Title>Extend contract</Dialog.Title>
				<Dialog.Description>Set the new end date</Dialog.Description>
			</Dialog.Header>
			<div class="grid gap-2 py-4">
				<Label>New end date</Label>
				<DatePicker bind:value={extEnd} placeholder="Select new end date" />
			</div>
			<Dialog.Footer>
				<Button
					variant="outline"
					onclick={() => {
						openExtend = false;
						extendTarget = null;
					}}>Cancel</Button
				>
				<Button onclick={submitExtend} disabled={extBusy}>{extBusy ? "Saving…" : "Extend"}</Button>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>

	<!-- Check-out dialog -->
	<Dialog.Root bind:open={openCheckout}>
		<Dialog.Content>
			<Dialog.Header>
				<Dialog.Title>Check out</Dialog.Title>
				<Dialog.Description>Close the contract and return the room</Dialog.Description>
			</Dialog.Header>
			{#if checkoutTarget}
				<div class="space-y-2 py-4 text-sm">
					<div class="flex justify-between">
						<span class="text-muted-foreground">Deposit</span><span>{idr(checkoutTarget.deposit)}</span>
					</div>
					<div class="flex justify-between">
						<span class="text-muted-foreground">Est. refund (no arrears/deductions)</span><span
							>{idr(depositRefund(checkoutTarget.deposit, 0, 0))}</span
						>
					</div>
					<div class="grid gap-2 pt-2">
						<Label>Deductions (IDR)</Label>
						<Input.Root type="number" min="0" bind:value={coDeductions} placeholder="0" />
					</div>
				</div>
			{/if}
			<Dialog.Footer>
				<Button
					variant="outline"
					onclick={() => {
						openCheckout = false;
						checkoutTarget = null;
					}}>Cancel</Button
				>
				<Button variant="destructive" onclick={submitCheckout} disabled={coBusy}
					>{coBusy ? "Saving…" : "Check out"}</Button
				>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>
</div>
