<script lang="ts">
	import { onMount, type ComponentProps } from "svelte";
	import {
		cancelBooking,
		checkInContract,
		checkInContractWithRenter,
		setContractEndDate,
		getTenantSettings,
		listAvailableRooms,
		listContractsPage,
		listPlacementOptions,
		listRenters,
		listRentersWithoutActiveContract,
		shiftContract,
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
	import * as Tooltip from "$lib/components/ui/tooltip/index.js";
	import DatePicker from "$lib/components/date-picker.svelte";
	import { toast } from "svelte-sonner";
	import { t } from "svelte-i18n";
	import { isValidContractDates } from "$lib/logic/contracts";
	import { MAX_GRACE_DAYS } from "$lib/logic/limits";
	import { dueDateFor, formatIDR } from "$lib/logic/bills";
	import { Popover, PopoverContent, PopoverTrigger } from "$lib/components/ui/popover/index.js";
	import { type SortState } from "$lib/sorting";
	import { debouncedValue } from "$lib/debounced.svelte";
	import { businessToday, tenant } from "$lib/stores/auth.svelte";
	import CheckoutDialog, { type CheckoutTarget } from "$lib/components/app/checkout-dialog.svelte";
	import FilterBar from "$lib/components/app/filter-bar.svelte";
	import ListCard from "$lib/components/app/list-card.svelte";
	import TablePagination from "$lib/components/app/table-pagination.svelte";
	import { createListPage, type PageRequest } from "$lib/list-page.svelte";
	import RecordDetail from "$lib/components/app/record-detail.svelte";
	import RowActions, { actionsColumnClass } from "$lib/components/app/row-actions.svelte";
	import RowActionsSkeleton from "$lib/components/app/row-actions-skeleton.svelte";
	import {
		CalendarPlus,
		CalendarRange,
		CalendarX,
		Check,
		Info,
		LogOut,
		Pencil,
		SlidersHorizontal,
	} from "@lucide/svelte";

	type Room = {
		id: string;
		name: string;
		status: string;
		monthly_rent: number;
		building_id: string;
		building_name: string;
		location_name: string;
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
		/** The day the stay really ended. Null while it runs (#390). */
		checked_out_on: string | null;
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
		onError: (message) => toast.error($t("contracts.errors.load"), { description: message }),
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

	const SORT_OPTIONS = $derived<{ key: SortKey; label: string }[]>([
		{ key: "renter", label: $t("field.renter") },
		{ key: "location", label: $t("field.location") },
		{ key: "building", label: $t("field.building") },
		{ key: "room", label: $t("field.room") },
		{ key: "start", label: $t("field.startDate") },
		{ key: "end", label: $t("field.endDate") },
		{ key: "rent", label: $t("field.rent") },
	]);

	// ---- column visibility + detail ----
	const COLUMNS = $derived([
		{ key: "renter", label: $t("field.renter"), locked: true },
		{ key: "room", label: $t("field.room") },
		{ key: "start", label: $t("field.start") },
		{ key: "end", label: $t("field.end") },
		{ key: "rent", label: $t("field.rent") },
		{ key: "deposit", label: $t("field.deposit") },
		{ key: "status", label: $t("field.status") },
	]);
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
		{ label: $t("field.renter"), value: c.renter_name },
		{ label: $t("field.location"), value: c.location_name },
		{ label: $t("field.building"), value: c.building_name },
		{ label: $t("field.room"), value: c.room_name },
		{ label: $t("field.startDate"), value: c.start_date },
		{ label: $t("field.endDate"), value: c.end_date },
		...(c.checked_out_on ? [{ label: $t("contracts.leftOn"), value: c.checked_out_on }] : []),
		{ label: $t("field.monthlyRent"), value: idr(c.monthly_rent) },
		{ label: $t("field.deposit"), value: idr(c.deposit) },
		{ label: $t("contracts.dueDayFromStart"), value: c.due_day },
		{ label: $t("contracts.graceDays"), value: c.grace_days },
		{ label: $t("contracts.lateFeePerPeriod"), value: idr(c.late_fee_per_period) },
		{ label: $t("field.status"), value: c.active ? $t("status.contract.active") : $t("status.contract.closed") },
		{ label: $t("field.contractId"), value: c.id, mono: true, full: true },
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
	const ciLocations = $derived(Array.from(new Set(rooms.map((r) => r.location_name).filter(Boolean))) as string[]);
	// Keyed by id: two buildings in different locations may share a name.
	const ciBuildings = $derived(
		Array.from(
			new Map(
				rooms
					.filter((r) => r.building_name && (!ciLocation || r.location_name === ciLocation))
					.map((r) => [r.building_id, { id: r.building_id, name: r.building_name, location: r.location_name ?? "" }]),
			).values(),
		).toSorted((a, b) => a.name.localeCompare(b.name)),
	);
	const ciRooms = $derived(
		rooms.filter(
			(r) => (!ciLocation || r.location_name === ciLocation) && (!ciBuilding || r.building_id === ciBuilding),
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
			toast.error($t("contracts.errors.newRenterRequired"));
			return;
		}
		if (ciPolicyOverride) {
			// Same range Settings enforces: the override must never widen it.
			if (!Number.isInteger(ciGrace) || ciGrace < 0 || ciGrace > MAX_GRACE_DAYS) {
				toast.error($t("contracts.errors.graceDays", { values: { max: MAX_GRACE_DAYS } }));
				return;
			}
			if (ciLateFee === null || !Number.isFinite(ciLateFee) || ciLateFee < 0) {
				toast.error($t("contracts.errors.lateFee"));
				return;
			}
		}
		if ((!ciNewRenter && !ciRenter) || !ciRoom || !ciStart || !ciRent) {
			toast.error($t("contracts.errors.required"));
			return;
		}
		if (!isValidContractDates(ciStart, ciEnd)) {
			toast.error($t("contracts.errors.endAfterStart"));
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
		toast.success($t("contracts.checkedIn"));
		openCheckIn = false;
		resetCheckIn();
		await Promise.all([list.load(loadPage), loadOptions()]);
	}

	// ---- edit the end date (#405) ----
	// The end date can move either way, so a wrong day is corrected here instead of by
	// closing the stay. The due date is not part of the edit: it follows the check-in day.
	let openEndDate = $state(false);
	let endDateTarget = $state<Contract | null>(null);
	let endDateValue = $state("");
	let endDateBusy = $state(false);

	function startEndDate(c: Contract) {
		endDateTarget = c;
		endDateValue = c.end_date ?? "";
		openEndDate = true;
	}

	function submitEndDate() {
		if (!endDateTarget) return;
		void (async () => {
			endDateBusy = true;
			const { error } = await setContractEndDate({
				p_contract_id: endDateTarget.id,
				// An empty day is the indefinite stay (#409), not a missing value.
				p_new_end: endDateValue || null,
			});
			endDateBusy = false;
			if (error) {
				toast.error(error.message);
				return;
			}
			toast.success($t("contracts.endDateSaved"));
			openEndDate = false;
			endDateTarget = null;
			await Promise.all([list.load(loadPage), loadOptions()]);
		})();
	}

	// ---- move the check-in day (#403) ----
	// The bills hang off the check-in day, so the owner corrects the day and the RPC
	// takes the periods and the due dates with it.
	let openShift = $state(false);
	let shiftTarget = $state<Contract | null>(null);
	let shiftStart = $state("");
	let shiftBusy = $state(false);

	function startShift(c: Contract) {
		shiftTarget = c;
		shiftStart = c.start_date;
		openShift = true;
	}

	function submitShift() {
		if (!shiftTarget || !shiftStart) {
			toast.error($t("contracts.errors.newStartRequired"));
			return;
		}
		void (async () => {
			shiftBusy = true;
			const { error } = await shiftContract({
				p_contract_id: shiftTarget.id,
				p_new_start: shiftStart,
			});
			shiftBusy = false;
			if (error) {
				toast.error(error.message);
				return;
			}
			toast.success($t("contracts.shifted"));
			openShift = false;
			shiftTarget = null;
			await Promise.all([list.load(loadPage), loadOptions()]);
		})();
	}

	// ---- check-out dialog ----
	// The dialog is shared with the dashboard row that passed its end date (#391), so
	// the rule that picks the day the stay ends lives in one place (#390).
	let openCheckout = $state(false);
	let checkoutTarget = $state<CheckoutTarget | null>(null);

	function startCheckout(c: Contract) {
		checkoutTarget = c;
		openCheckout = true;
	}

	// ---- cancel a booking that has not started (#392) ----
	let cancelTarget = $state<Contract | null>(null);
	let cancelling = $state(false);
	/** A stay that starts after today is a booking, so it can be cancelled. */
	const isBooking = (c: Contract) => c.active && c.start_date > ($businessToday ?? "");

	async function confirmCancel() {
		if (!cancelTarget) return;
		cancelling = true;
		const { error } = await cancelBooking(cancelTarget.id);
		cancelling = false;
		if (error) {
			toast.error(error.message);
			return;
		}
		toast.success($t("contracts.cancelled"));
		cancelTarget = null;
		await Promise.all([list.load(loadPage), loadOptions()]);
	}
</script>

<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">{$t("contracts.title")}</h1>
			<p class="text-sm text-muted-foreground">{$t("contracts.subtitle")}</p>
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
				placeholder={$t("contracts.searchPlaceholder")}
				aria-label={$t("contracts.searchAria")}
			/>
		{/snippet}
		{#snippet fields()}
			<div>
				<Label for="cf-renter" class="text-sm font-medium">{$t("field.renter")}</Label>
				<FilterCombobox
					id="cf-renter"
					bind:value={filterRenter}
					items={[{ value: "", label: $t("common.allRenters") }, ...renterNames.map((n) => ({ value: n, label: n }))]}
					placeholder={$t("common.allRenters")}
				/>
			</div>
			<div>
				<Label for="cf-location" class="text-sm font-medium">{$t("field.location")}</Label>
				<FilterCombobox
					id="cf-location"
					bind:value={filterLocation}
					items={[
						{ value: "", label: $t("common.allLocations") },
						...contractLocations.map((l) => ({ value: l, label: l })),
					]}
					placeholder={$t("common.allLocations")}
				/>
			</div>
			<div>
				<Label for="cf-building" class="text-sm font-medium">{$t("field.building")}</Label>
				<FilterCombobox
					id="cf-building"
					bind:value={filterBuilding}
					items={[
						{ value: "", label: $t("common.allBuildings") },
						...contractBuildings.map((b) => ({ value: b, label: b })),
					]}
					placeholder={$t("common.allBuildings")}
				/>
			</div>
			<div>
				<Label for="cf-room" class="text-sm font-medium">{$t("field.room")}</Label>
				<FilterCombobox
					id="cf-room"
					bind:value={filterRoom}
					items={[{ value: "", label: $t("common.allRooms") }, ...contractRooms.map((r) => ({ value: r, label: r }))]}
					placeholder={$t("common.allRooms")}
				/>
			</div>
			<div>
				<Label for="cf-startDateRange" class="text-sm font-medium">{$t("contracts.startDateRange")}</Label>
				<Popover bind:open={rangeOpen}>
					<PopoverTrigger id="cf-startDateRange">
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
									{$t("contracts.clearDates")}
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
				}}>{$t("contracts.checkIn")}</Button
			>
		{/snippet}
	</FilterBar>

	<ListCard
		{loading}
		{total}
		filtered={hasActiveFilters()}
		filteredTitle={$t("contracts.filteredTitle")}
		filteredText={$t("list.filteredText")}
		emptyTitle={$t("contracts.emptyTitle")}
		emptyText={$t("contracts.emptyText")}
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
							<Table.Cell><RowActionsSkeleton count={5} /></Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		{/snippet}
		{#snippet table()}
			<Table.Root>
				<Table.Header>
					<Table.Row>
						{#if visible.renter !== false}<Table.Head>{$t("field.renter")}</Table.Head>{/if}
						{#if visible.room !== false}<Table.Head>{$t("field.room")}</Table.Head>{/if}
						{#if visible.start !== false}<Table.Head>{$t("field.start")}</Table.Head>{/if}
						{#if visible.end !== false}<Table.Head>{$t("field.end")}</Table.Head>{/if}
						{#if visible.rent !== false}<Table.Head class="text-right">{$t("field.rent")}</Table.Head>{/if}
						{#if visible.deposit !== false}<Table.Head class="text-right">{$t("field.deposit")}</Table.Head>{/if}
						{#if visible.status !== false}<Table.Head>{$t("field.status")}</Table.Head>{/if}
						<Table.Head class={actionsColumnClass(5)}>{$t("field.actions")}</Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#each contracts as c (c.id)}
						<Table.Row>
							{#if visible.renter !== false}<Table.Cell class="font-medium">{c.renter_name}</Table.Cell>{/if}
							{#if visible.room !== false}
								<!-- Room name only, like every other table; the full
											     location – building – room path stays on hover. -->
								<Table.Cell title={contractPlace(c)}>{c.room_name}</Table.Cell>
							{/if}
							{#if visible.start !== false}<Table.Cell>{c.start_date}</Table.Cell>{/if}
							{#if visible.end !== false}
								<Table.Cell>
									{c.end_date ?? "—"}
									{#if c.checked_out_on && c.checked_out_on !== c.end_date}
										<span class="block text-xs text-muted-foreground">
											{$t("contracts.leftOn")}
											{c.checked_out_on}
										</span>
									{/if}
								</Table.Cell>
							{/if}
							{#if visible.rent !== false}<Table.Cell class="text-right">{idr(c.monthly_rent)}</Table.Cell>{/if}
							{#if visible.deposit !== false}<Table.Cell class="text-right">{idr(c.deposit)}</Table.Cell>{/if}
							{#if visible.status !== false}
								<Table.Cell>
									{#if c.active}
										<Badge>{$t("status.contract.active")}</Badge>
									{:else}
										<Badge variant="secondary">{$t("status.contract.closed")}</Badge>
									{/if}
								</Table.Cell>
							{/if}
							<Table.Cell>
								<RowActions
									actions={[
										{
											label: $t("action.details"),
											ariaLabel: $t("common.detailsAria", { values: { name: c.renter_name } }),
											icon: Info,
											onclick: () => (detail = c),
										},
										...(c.active
											? [
													{
														label: $t("contracts.editEndDate"),
														icon: CalendarPlus,
														onclick: () => startEndDate(c),
													},
													{
														label: $t("contracts.shiftDates"),
														icon: CalendarRange,
														onclick: () => startShift(c),
													},
													{
														label: $t("contracts.checkOut"),
														icon: LogOut,
														onclick: () => startCheckout(c),
													},
												]
											: []),
										...(isBooking(c)
											? [
													{
														label: $t("contracts.cancelBooking"),
														icon: CalendarX,
														tone: "destructive" as const,
														onclick: () => (cancelTarget = c),
													},
												]
											: []),
									]}
								/>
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
		title={detail?.renter_name ?? $t("contracts.detailTitle")}
		description={$t("contracts.detailsDescription")}
		fields={detail ? detailFields(detail) : []}
	/>

	<!-- Check-in dialog -->
	<Dialog.Root bind:open={openCheckIn}>
		<Dialog.Content class="max-h-[calc(100dvh-2rem)] overflow-y-auto">
			<Dialog.Header>
				<Dialog.Title>{$t("contracts.checkInTitle")}</Dialog.Title>
				<Dialog.Description>{$t("contracts.checkInDescription")}</Dialog.Description>
			</Dialog.Header>
			<div class="grid gap-4 py-4">
				<div class="grid gap-2">
					<Label for="ci-renter">{$t("field.renter")}</Label>
					<FieldCombobox
						id="ci-renter"
						bind:value={ciRenter}
						items={[
							...renters.map((r) => ({ value: r.id, label: r.name })),
							{ value: "new", label: $t("contracts.addNewRenter") },
						]}
						placeholder={$t("contracts.selectRenter")}
						searchPlaceholder={$t("contracts.searchRenters")}
						emptyText={renters.length === 0 ? $t("contracts.allHaveContract") : $t("contracts.noRenterFound")}
						onchange={selectCheckInRenter}
					/>
					<p class="text-muted-foreground text-xs">{$t("contracts.onlyWithoutContract")}</p>
					{#if ciNewRenter}
						<div class="grid gap-2">
							<Label for="ci-renter-name">{$t("contracts.newRenterName")}</Label>
							<Input.Root
								id="ci-renter-name"
								autocomplete="name"
								bind:value={ciRenterName}
								placeholder={$t("contracts.fullNamePlaceholder")}
							/>
						</div>
						<div class="grid gap-2">
							<Label for="ci-renter-phone">{$t("contracts.newRenterPhone")}</Label>
							<Input.Root
								id="ci-renter-phone"
								autocomplete="tel"
								bind:value={ciRenterPhone}
								placeholder={$t("contracts.phonePlaceholder")}
							/>
						</div>
						<div class="grid grid-cols-2 gap-4">
							<div class="grid content-start gap-2">
								<Label for="ci-renter-email"
									>{$t("field.email")} <span class="text-muted-foreground">{$t("common.optional")}</span></Label
								>
								<Input.Root id="ci-renter-email" type="email" autocomplete="email" bind:value={ciRenterEmail} />
							</div>
							<div class="grid content-start gap-2">
								<Label for="ci-renter-nik"
									>{$t("field.nik")} <span class="text-muted-foreground">{$t("common.optional")}</span></Label
								>
								<Input.Root id="ci-renter-nik" bind:value={ciRenterNik} />
							</div>
						</div>
						<p class="text-muted-foreground text-xs">
							{$t("contracts.newRenterNote")}
						</p>
					{/if}
				</div>
				<div class="grid grid-cols-2 gap-4">
					<div class="grid content-start gap-2">
						<Label for="ci-location">{$t("field.location")}</Label>
						<FieldCombobox
							id="ci-location"
							bind:value={ciLocation}
							items={[
								{ value: "", label: $t("common.allLocations") },
								...ciLocations.map((name) => ({ value: name, label: name })),
							]}
							placeholder={$t("common.allLocations")}
							searchPlaceholder={$t("buildings.searchLocations")}
						/>
					</div>
					<div class="grid content-start gap-2">
						<Label for="ci-building">{$t("field.building")}</Label>
						<FieldCombobox
							id="ci-building"
							bind:value={ciBuilding}
							items={[
								{ value: "", label: $t("common.allBuildings") },
								...ciBuildings.map((b) => ({ value: b.id, label: b.name, hint: b.location })),
							]}
							placeholder={$t("common.allBuildings")}
							searchPlaceholder={$t("buildings.searchAria")}
						/>
					</div>
				</div>
				<div class="grid gap-2">
					<Label for="ci-room">{$t("field.room")}</Label>
					<FieldCombobox
						id="ci-room"
						value={ciRoom}
						items={ciRooms.map((r) => ({
							value: r.id,
							label: r.name,
							hint: [r.building_name, r.location_name].filter(Boolean).join(" · "),
						}))}
						placeholder={$t("contracts.selectAvailableRoom")}
						searchPlaceholder={$t("contracts.searchRooms")}
						emptyText={$t("contracts.noAvailableRoom")}
						onchange={selectCheckInRoom}
					/>
				</div>
				<div class="grid grid-cols-2 gap-4">
					<div class="grid content-start gap-2">
						<Label for="ci-start">{$t("field.startDate")}</Label>
						<DatePicker id="ci-start" bind:value={ciStart} placeholder={$t("contracts.selectStartDate")} />
						{#if ciStart}
							<p class="text-muted-foreground text-xs">
								{$t("contracts.firstBillDue", { values: { date: ciFirstDue, day: ciDueDay } })}
							</p>
						{/if}
					</div>
					<div class="grid content-start gap-2">
						<Label for="ci-end">{$t("contracts.endDateOptional")}</Label>
						<DatePicker id="ci-end" bind:value={ciEnd} placeholder={$t("contracts.selectEndDate")} />
						<p class="text-xs text-muted-foreground">{$t("field.endDateHelp")}</p>
					</div>
				</div>
				<!-- The rent/deposit and grace/fee boxes share one shape: a bordered
				     summary row with an edit icon that flips to a check while the
				     fields are open, and the fields render inside the box. -->
				<div class="rounded border p-3 text-sm">
					<div class="flex items-center justify-between gap-2">
						<span>
							{$t("contracts.rentDepositSummary", {
								values: { rent: idr(ciRent ?? 0), deposit: idr(ciDeposit ?? 0) },
							})}
						</span>
						<Tooltip.Root>
							<Tooltip.Trigger>
								{#snippet child({ props })}
									<Button
										{...props}
										variant="outline"
										size="icon-sm"
										aria-label={$t(ciTermsOpen ? "contracts.doneEditingTerms" : "contracts.changeRentDeposit")}
										onclick={() => (ciTermsOpen = !ciTermsOpen)}
									>
										{#if ciTermsOpen}
											<Check class="h-4 w-4" />
										{:else}
											<Pencil class="h-4 w-4" />
										{/if}
									</Button>
								{/snippet}
							</Tooltip.Trigger>
							<Tooltip.Content>
								{$t(ciTermsOpen ? "contracts.doneEditingTerms" : "contracts.changeRentDeposit")}
							</Tooltip.Content>
						</Tooltip.Root>
					</div>
					{#if ciTermsOpen}
						<div class="mt-3 grid grid-cols-2 gap-4">
							<div class="grid content-start gap-2">
								<Label for="ci-rent">{$t("contracts.monthlyRentIdr")}</Label>
								<Input.Root id="ci-rent" type="number" min="0" bind:value={ciRent} placeholder="0" />
							</div>
							<div class="grid content-start gap-2">
								<Label for="ci-deposit">{$t("contracts.depositIdr")}</Label>
								<Input.Root id="ci-deposit" type="number" min="0" bind:value={ciDeposit} placeholder="0" />
							</div>
						</div>
					{/if}
				</div>
				<div class="rounded border p-3 text-sm">
					<div class="flex items-center justify-between gap-2">
						<span>
							{$t("contracts.graceSummary", { values: { days: ciGrace, fee: idr(Number(ciLateFee ?? 0)) } })}
						</span>
						<!-- Same edit icon and behaviour as the rent/deposit box above. -->
						<Tooltip.Root>
							<Tooltip.Trigger>
								{#snippet child({ props })}
									<Button
										{...props}
										variant="outline"
										size="icon-sm"
										aria-label={$t(ciPolicyOpen ? "contracts.doneEditingTerms" : "contracts.change")}
										onclick={() => (ciPolicyOpen = !ciPolicyOpen)}
									>
										{#if ciPolicyOpen}
											<Check class="h-4 w-4" />
										{:else}
											<Pencil class="h-4 w-4" />
										{/if}
									</Button>
								{/snippet}
							</Tooltip.Trigger>
							<Tooltip.Content>
								{$t(ciPolicyOpen ? "contracts.doneEditingTerms" : "contracts.change")}
							</Tooltip.Content>
						</Tooltip.Root>
					</div>
					{#if ciPolicyOpen}
						<div class="mt-3 grid grid-cols-2 gap-4">
							<div class="grid content-start gap-2">
								<Label for="ci-grace">{$t("contracts.graceDays")}</Label>
								<Input.Root
									id="ci-grace"
									type="number"
									min="0"
									max={MAX_GRACE_DAYS}
									bind:value={ciGrace}
									oninput={() => (ciPolicyOverride = true)}
								/>
							</div>
							<div class="grid content-start gap-2">
								<Label for="ci-late-fee">{$t("contracts.lateFeeIdr")}</Label>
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
							{$t("contracts.workspaceDefault", {
								values: { days: workspaceDefaults.graceDays, fee: idr(workspaceDefaults.lateFee) },
							})}
						</p>
					{/if}
				</div>
			</div>
			<Dialog.Footer>
				<Button variant="outline" onclick={() => (openCheckIn = false)}>{$t("common.cancel")}</Button>
				<Button onclick={submitCheckIn} disabled={ciBusy}
					>{ciBusy ? $t("common.saving") : $t("contracts.checkInSubmit")}</Button
				>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>

	<!-- Edit the end date (#405) -->
	<Dialog.Root bind:open={openEndDate}>
		<Dialog.Content>
			<Dialog.Header>
				<Dialog.Title>{$t("contracts.endDateTitle")}</Dialog.Title>
				<Dialog.Description>{$t("contracts.endDateDescription")}</Dialog.Description>
			</Dialog.Header>
			<div class="grid gap-2 py-4">
				<Label for="end-date">{$t("field.endDate")}</Label>
				<div class="flex items-center gap-2">
					<div class="flex-1">
						<DatePicker id="end-date" bind:value={endDateValue} placeholder={$t("contracts.endDateIndefinite")} />
					</div>
					{#if endDateValue}
						<Button variant="outline" size="sm" onclick={() => (endDateValue = "")}>
							{$t("contracts.clearEndDate")}
						</Button>
					{/if}
				</div>
				<p class="text-muted-foreground text-xs">{$t("contracts.endDateHelp")}</p>
			</div>
			<Dialog.Footer>
				<Button
					variant="outline"
					onclick={() => {
						openEndDate = false;
						endDateTarget = null;
					}}>{$t("common.cancel")}</Button
				>
				<Button onclick={submitEndDate} disabled={endDateBusy}
					>{endDateBusy ? $t("common.saving") : $t("contracts.editEndDate")}</Button
				>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>

	<!-- Move the check-in day (#403) -->
	<Dialog.Root bind:open={openShift}>
		<Dialog.Content>
			<Dialog.Header>
				<Dialog.Title>{$t("contracts.shiftTitle")}</Dialog.Title>
				<Dialog.Description>{$t("contracts.shiftDescription")}</Dialog.Description>
			</Dialog.Header>
			<div class="grid gap-2 py-4">
				<Label for="shift-start">{$t("contracts.newStartDate")}</Label>
				<DatePicker id="shift-start" bind:value={shiftStart} placeholder={$t("contracts.selectNewStartDate")} />
				<p class="text-xs text-muted-foreground">{$t("contracts.shiftHelp")}</p>
			</div>
			<Dialog.Footer>
				<Button
					variant="outline"
					onclick={() => {
						openShift = false;
						shiftTarget = null;
					}}>{$t("common.cancel")}</Button
				>
				<Button onclick={submitShift} disabled={shiftBusy}
					>{shiftBusy ? $t("common.saving") : $t("contracts.shiftDates")}</Button
				>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>

	<!-- Check-out dialog, shared with the dashboard row past its end date (#391) -->
	<CheckoutDialog
		bind:open={openCheckout}
		contract={checkoutTarget}
		onClosed={() => {
			checkoutTarget = null;
			list.load(loadPage);
			loadOptions();
		}}
	/>

	<!-- Cancel a booking that has not started (#392) -->
	<Dialog.Root
		open={cancelTarget !== null}
		onOpenChange={(o) => {
			if (!o) cancelTarget = null;
		}}
	>
		<Dialog.Content class="sm:max-w-sm">
			<Dialog.Header>
				<Dialog.Title>{$t("contracts.cancelTitle")}</Dialog.Title>
				<Dialog.Description>
					{$t("contracts.cancelBody", {
						values: { room: cancelTarget?.room_name ?? "", date: cancelTarget?.start_date ?? "" },
					})}
				</Dialog.Description>
			</Dialog.Header>
			<Dialog.Footer>
				<Button variant="outline" onclick={() => (cancelTarget = null)}>{$t("common.cancel")}</Button>
				<Button variant="destructive" onclick={confirmCancel} disabled={cancelling}
					>{cancelling ? $t("common.saving") : $t("contracts.cancelBooking")}</Button
				>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>
</div>
