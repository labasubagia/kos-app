<script lang="ts">
	import { onMount } from "svelte";
	import { t, locale } from "svelte-i18n";
	import {
		getCashflowBefore,
		listContractsForOverview,
		listOpenBills,
		listRooms,
		sumAdjustmentsForPeriod,
		sumExpensesForPeriod,
		sumPaymentsForPeriod,
	} from "$lib/db";
	import * as Card from "$lib/components/ui/card";
	import { Badge } from "$lib/components/ui/badge";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import { BedDouble, Wallet, AlertTriangle, CalendarClock, CircleDollarSign, MapPin } from "@lucide/svelte";
	import { Button } from "$lib/components/ui/button";
	import { resolve } from "$app/paths";
	import { formatIDR, periodLabel } from "$lib/logic/bills";
	import { businessToday } from "$lib/stores/auth.svelte.ts";
	import {
		arrearsByContract,
		badgeFor,
		balanceAfter,
		DASHBOARD_LIST_ROWS,
		DASHBOARD_ROW_REM,
		occupiedRoomIds,
		overflowRowCount,
		previousBalance,
		rowsForMonth,
		sortContractRows,
		sortDueRows,
		summarizeOccupancy,
		type ExpiryFlag,
		type OverviewRoom,
	} from "$lib/logic/overview";
	import MonthFilter from "$lib/components/month-filter.svelte";
	import CheckoutDialog, { type CheckoutTarget } from "$lib/components/app/checkout-dialog.svelte";

	type Room = {
		id: string;
		status: OverviewRoom["status"];
		name: string;
		building_name: string;
		location_name: string;
	};

	type Bill = {
		id: string;
		contract_id: string | null;
		period: string;
		due_date: string;
		amount: number;
		paid: number;
		balance: number;
		status: "unpaid" | "partial" | "paid";
		/** Computed in Postgres from the due date and the tenant's incoming window. */
		due_stage: "paid" | "upcoming" | "incoming" | "arrears";
		renter_name: string;
		room_name: string;
	};

	type Contract = {
		id: string;
		room_id: string;
		start_date: string;
		end_date: string | null;
		checked_out_on: string | null;
		deposit: number;
		active: boolean;
		rooms: { name: string } | null;
		renters: { name: string } | null;
	};

	let loading = $state(true);
	let rooms = $state<Room[]>([]);
	let contracts = $state<Contract[]>([]);
	let bills = $state<Bill[]>([]);
	let monthIncome = $state(0);
	let monthExpense = $state(0);
	// Signed manual balance adjustments of the selected period; never income.
	let monthAdjustment = $state(0);
	// Cash carried into the selected month, from one aggregate query. Only shown
	// for a month: `All months` does not have a "before" to carry from.
	let previous = $state(0);
	const net = $derived(monthIncome - monthExpense);
	const balance = $derived(balanceAfter(previous, net + monthAdjustment));

	const idr = formatIDR;
	// The business day comes from the database (auth store), loaded before this page
	// mounts: "today", the default month and the occupancy snapshot are the
	// business's, not the browser's (#224).
	const todayIso = $derived($businessToday ?? "");
	const thisMonth = $derived(todayIso.slice(0, 7));

	// The month name in the active language, with "All months" from the catalog.
	const periodText = (p: string) => periodLabel(p, $locale, $t("common.allMonths"));

	// Month driving every widget; "" means all months (all-time / current state).
	let month = $state(($businessToday ?? "").slice(0, 7));
	const today = $derived(todayIso);
	const incomeLabel = $derived(
		!month
			? $t("dashboard.incomeAllTime")
			: month === thisMonth
				? $t("dashboard.incomeThisMonth")
				: $t("dashboard.incomeForPeriod", { values: { period: periodText(month) } }),
	);

	// Cash flow, expenses and arrears are bound to the selected month; occupancy
	// and contracts are evaluated "as of" it from the contract stay windows.
	// Only the newest response may touch the period aggregates: switching months
	// quickly (or a slow mount fetch) must not overwrite fresher data.
	let periodSeq = 0;

	async function loadPeriodData() {
		const seq = ++periodSeq;
		loading = true;
		try {
			const [p, e, adj, b, cb] = await Promise.all([
				sumPaymentsForPeriod(month || undefined),
				sumExpensesForPeriod(month || undefined),
				sumAdjustmentsForPeriod(month || undefined),
				listOpenBills(month || undefined),
				month ? getCashflowBefore(month) : Promise.resolve({ data: null, error: null }),
			]);
			if (seq !== periodSeq) return;
			monthIncome = (p.data ?? []).reduce((sum: number, row: { amount: number }) => sum + Number(row.amount), 0);
			monthExpense = (e.data ?? []).reduce((sum: number, row: { amount: number }) => sum + Number(row.amount), 0);
			monthAdjustment = (adj.data ?? []).reduce((sum: number, row: { amount: number }) => sum + Number(row.amount), 0);
			previous = cb.data
				? previousBalance(
						Number(cb.data.income_before),
						Number(cb.data.expenses_before),
						Number(cb.data.adjustments_before ?? 0),
					)
				: 0;
			bills = (b.data ?? []) as unknown as Bill[];
		} finally {
			// The newest load owns the flag, so a superseded response cannot clear it.
			if (seq === periodSeq) loading = false;
		}
	}

	async function changeMonth() {
		await loadPeriodData();
	}

	onMount(async () => {
		try {
			const [r, c] = await Promise.all([listRooms(), listContractsForOverview()]);
			rooms = (r.data ?? []) as unknown as Room[];
			contracts = (c.data ?? []) as unknown as Contract[];
			await loadPeriodData();
		} finally {
			loading = false;
		}
	});

	const overviewRooms = $derived<OverviewRoom[]>(
		rooms.map((r) => ({
			id: r.id,
			status: r.status,
			location: r.location_name ?? null,
			building: r.building_name ?? null,
		})),
	);

	// A month uses contracts overlapping it; all months uses the live state.
	const occupiedIds = $derived(
		month ? occupiedRoomIds(contracts, month) : rooms.filter((r) => r.status === "occupied").map((r) => r.id),
	);
	const occupancy = $derived(summarizeOccupancy(overviewRooms, occupiedIds));
	const totalRooms = $derived(occupancy.total);
	const occupiedRooms = $derived(occupancy.occupied);
	const occupancyPct = $derived(occupancy.pct);
	const locationBreakdown = $derived(occupancy.byLocation);
	const buildingBreakdown = $derived(occupancy.byBuilding);

	// A bill that is not due yet is current billing, never an arrear: the stage is
	// decided in Postgres, here we only split arrears from incoming (`upcoming`
	// bills are not owed yet and are not listed).
	type DueRow = {
		/** Keyed by bill id: a renter can have two unpaid bills for one room and
		 * period (closed contract + new one), so renter+room+period is not unique. */
		id: string;
		renter: string;
		room: string;
		period: string;
		due_date: string;
		outstanding: number;
		stage: "arrears" | "incoming";
	};
	const dueRows = $derived<DueRow[]>(
		sortDueRows(
			bills
				.filter((b) => b.due_stage === "arrears" || b.due_stage === "incoming")
				.map((b) => ({
					id: b.id,
					renter: b.renter_name,
					room: b.room_name,
					period: b.period,
					due_date: b.due_date,
					outstanding: Number(b.balance),
					stage: b.due_stage as "arrears" | "incoming",
				})),
		),
	);
	const arrearsRows = $derived(dueRows.filter((r) => r.stage === "arrears"));
	const incomingRows = $derived(dueRows.filter((r) => r.stage === "incoming"));
	const totalArrears = $derived(arrearsRows.reduce((sum, r) => sum + r.outstanding, 0));
	const totalIncoming = $derived(incomingRows.reduce((sum, r) => sum + r.outstanding, 0));

	// Contracts covering the month (or currently active), plus the open stay that passed
	// its end date and holds a room (#391). The badge counts against today, never
	// against the month on screen. The arrears figure is the contract's past-due
	// balance from the open bills already fetched above — one query, no join.
	const contractArrears = $derived(arrearsByContract(bills));
	type ContractRow = {
		id: string;
		renter: string;
		room: string;
		start_date: string;
		end_date: string | null;
		deposit: number;
		active: boolean;
		flag: ExpiryFlag | null;
		arrears: number;
	};
	const contractRows = $derived<ContractRow[]>(
		sortContractRows(
			(month ? rowsForMonth(contracts, month, today) : contracts.filter((c) => c.active)).map((c) => ({
				id: c.id,
				renter: c.renters?.name ?? "Unknown renter",
				room: c.rooms?.name ?? "Unknown room",
				start_date: c.start_date,
				end_date: c.end_date,
				deposit: c.deposit,
				active: c.active,
				flag: badgeFor(c, today),
				arrears: contractArrears.get(c.id) ?? 0,
			})),
		),
	);

	// A row that passed its end date opens the same check-out the Contracts page uses.
	let checkoutTarget = $state<CheckoutTarget | null>(null);
	let openCheckout = $state(false);
	function startCheckout(c: ContractRow) {
		checkoutTarget = {
			id: c.id,
			renter_name: c.renter,
			room_name: c.room,
			deposit: c.deposit,
			start_date: c.start_date,
			end_date: c.end_date,
		};
		openCheckout = true;
	}
	async function afterCheckout() {
		const [r, c] = await Promise.all([listRooms(), listContractsForOverview()]);
		rooms = (r.data ?? []) as unknown as Room[];
		contracts = (c.data ?? []) as unknown as Contract[];
		await loadPeriodData();
	}

	const flagVariant = { 30: "destructive", 60: "secondary", ended: "outline", indefinite: "outline" } as const;
	const flagLabel = $derived({
		30: $t("dashboard.flag30"),
		60: $t("dashboard.flag60"),
		ended: $t("dashboard.flagEnded"),
		indefinite: $t("dashboard.flagIndefinite"),
	});

	// Both lists cap at DASHBOARD_LIST_ROWS visible rows and scroll inside the
	// card; only then is the list a keyboard tab stop. The height is computed
	// from the constant so the CSS cap cannot drift from the row count.
	const listShell =
		"soft-scrollbar overflow-y-auto [scrollbar-gutter:stable] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
	const listCap = `${DASHBOARD_LIST_ROWS * DASHBOARD_ROW_REM}rem`;
	const hiddenDueCount = $derived(overflowRowCount(dueRows.length));
	const hiddenContractCount = $derived(overflowRowCount(contractRows.length));
</script>

<svelte:head><title>{$t("dashboard.title")}</title></svelte:head>

<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">{$t("dashboard.title")}</h1>
			<p class="text-sm text-muted-foreground">{$t("dashboard.subtitle")}</p>
		</div>
		<MonthFilter bind:value={month} onchange={changeMonth} class="h-8" />
	</div>

	<!-- A brand-new boarding house has nothing to show in four zero cards: one
	     action is what the owner actually needs (#181). -->
	{#if !loading && totalRooms === 0}
		<Card.Root data-testid="dashboard-empty">
			<Card.Header>
				<Card.Title>{$t("dashboard.setupTitle")}</Card.Title>
				<Card.Description>{$t("dashboard.setupBody")}</Card.Description>
			</Card.Header>
			<Card.Content>
				<a href={resolve("locations")}>
					<Button>
						<MapPin class="h-4 w-4" />
						{$t("dashboard.setupAction")}
					</Button>
				</a>
			</Card.Content>
		</Card.Root>
	{/if}

	<!-- Quick stats -->
	<div class="grid grid-cols-2 gap-4 lg:grid-cols-4">
		<Card.Root size="sm">
			<Card.Content class="flex flex-col items-center text-center gap-2">
				<div class="flex h-11 w-11 shrink-0 items-center justify-center bg-primary/10 text-primary">
					<BedDouble class="h-5 w-5" />
				</div>
				<div class="min-w-0">
					<p class="text-xs font-medium text-muted-foreground">{$t("dashboard.occupiedRooms")}</p>
					{#if loading}
						<Skeleton class="mt-1 h-5 w-16" />
					{:else}
						<p class="truncate text-lg font-bold">
							{occupiedRooms} <span class="text-sm font-medium text-muted-foreground">/ {totalRooms}</span>
						</p>
					{/if}
				</div>
			</Card.Content>
		</Card.Root>

		<Card.Root size="sm">
			<Card.Content class="flex flex-col items-center text-center gap-2">
				<div class="flex h-11 w-11 shrink-0 items-center justify-center bg-chart-3/15 text-chart-3">
					<CircleDollarSign class="h-5 w-5" />
				</div>
				<div class="min-w-0">
					<p class="text-xs font-medium text-muted-foreground">{incomeLabel}</p>
					{#if loading}
						<Skeleton class="mt-1 h-5 w-20" />
					{:else}
						<p class="truncate text-lg font-bold">{idr(monthIncome)}</p>
					{/if}
				</div>
			</Card.Content>
		</Card.Root>

		<Card.Root size="sm">
			<Card.Content class="flex flex-col items-center text-center gap-2">
				<div class="flex h-11 w-11 shrink-0 items-center justify-center bg-destructive/10 text-destructive">
					<AlertTriangle class="h-5 w-5" />
				</div>
				<div class="min-w-0">
					<p class="text-xs font-medium text-muted-foreground">{$t("billing.arrears")}</p>
					{#if loading}
						<Skeleton class="mt-1 h-5 w-20" />
					{:else}
						<p class="truncate text-lg font-bold">{idr(totalArrears)}</p>
					{/if}
				</div>
			</Card.Content>
		</Card.Root>

		<Card.Root size="sm">
			<Card.Content class="flex flex-col items-center text-center gap-2">
				<div class="flex h-11 w-11 shrink-0 items-center justify-center bg-chart-2/15 text-chart-2">
					<CalendarClock class="h-5 w-5" />
				</div>
				<div class="min-w-0">
					<p class="text-xs font-medium text-muted-foreground">
						{month ? $t("dashboard.contractsFor") : $t("dashboard.activeContracts")}
					</p>
					{#if loading}
						<Skeleton class="mt-1 h-5 w-12" />
					{:else}
						<p class="truncate text-lg font-bold">{contractRows.length}</p>
					{/if}
				</div>
			</Card.Content>
		</Card.Root>
	</div>

	<!-- Bento grid -->
	<div class="grid grid-cols-1 gap-4 lg:grid-cols-12">
		<!-- Occupancy -->
		<Card.Root class="lg:col-span-8">
			<Card.Header>
				<Card.Title class="flex items-center gap-2"
					><BedDouble class="h-4 w-4" /> {$t("dashboard.occupancy")}</Card.Title
				>
				<Card.Description>
					{month
						? $t("dashboard.roomsWithContract", { values: { period: periodText(month) } })
						: $t("dashboard.currentRoomStatus")}
				</Card.Description>
			</Card.Header>
			<Card.Content>
				{#if loading}
					<Skeleton class="h-10 w-2/3" /><Skeleton class="mt-2 h-4 w-1/3" />
				{:else}
					<div class="flex items-baseline gap-2">
						<span class="text-4xl font-bold tracking-tight">{occupancyPct}%</span>
						<span class="text-sm text-muted-foreground">
							{$t("dashboard.roomsOccupied", { values: { occupied: occupiedRooms, total: totalRooms } })}
						</span>
					</div>
					{#if totalRooms > 0}
						<div class="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-muted">
							<div class="h-full rounded-full bg-primary transition-all" style="width: {occupancyPct}%"></div>
						</div>
					{/if}
					<div class="mt-5 grid gap-5 sm:grid-cols-2">
						<div>
							<p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
								{$t("dashboard.byLocation")}
							</p>
							{#if locationBreakdown.length === 0}
								<p class="mt-1 text-xs text-muted-foreground">{$t("dashboard.noLocations")}</p>
							{:else}
								<ul class="mt-2 space-y-1.5 text-sm">
									{#each locationBreakdown as g (g.name)}
										<li class="flex justify-between gap-2">
											<span class="truncate">{g.name}</span>
											<span class="shrink-0 font-medium text-muted-foreground">{g.occupied}/{g.total}</span>
										</li>
									{/each}
								</ul>
							{/if}
						</div>
						<div>
							<p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
								{$t("dashboard.byBuilding")}
							</p>
							{#if buildingBreakdown.length === 0}
								<p class="mt-1 text-xs text-muted-foreground">{$t("dashboard.noBuildings")}</p>
							{:else}
								<ul class="mt-2 space-y-1.5 text-sm">
									{#each buildingBreakdown as g (g.name)}
										<li class="flex justify-between gap-2">
											<span class="truncate">{g.name}</span>
											<span class="shrink-0 font-medium text-muted-foreground">{g.occupied}/{g.total}</span>
										</li>
									{/each}
								</ul>
							{/if}
						</div>
					</div>
				{/if}
			</Card.Content>
		</Card.Root>

		<!-- Cash flow -->
		<Card.Root class="lg:col-span-4">
			<Card.Header>
				<Card.Title class="flex items-center gap-2"
					><Wallet class="h-4 w-4" />
					{month
						? $t("dashboard.cashFlow", { values: { period: periodText(month) } })
						: $t("dashboard.cashFlowAll")}</Card.Title
				>
			</Card.Header>
			<Card.Content>
				{#if loading}
					<Skeleton class="h-8 w-2/3" /><Skeleton class="mt-2 h-4 w-1/2" />
				{:else}
					<div class="space-y-3">
						<div class="flex items-center justify-between">
							<span class="flex items-center gap-2 text-sm text-muted-foreground"
								><CircleDollarSign class="h-4 w-4 text-chart-2" /> {$t("dashboard.income")}</span
							>
							<span class="font-semibold">{idr(monthIncome)}</span>
						</div>
						<div class="flex items-center justify-between">
							<span class="flex items-center gap-2 text-sm text-muted-foreground"
								><Wallet class="h-4 w-4 text-destructive" /> {$t("dashboard.expenses")}</span
							>
							<span class="font-semibold">{idr(monthExpense)}</span>
						</div>
						{#if monthAdjustment !== 0}
							<div class="flex items-center justify-between" data-testid="cashflow-adjustment">
								<span class="text-sm text-muted-foreground">{$t("dashboard.adjustment")}</span>
								<span class="font-semibold {monthAdjustment < 0 ? 'text-destructive' : 'text-chart-2'}"
									>{monthAdjustment < 0 ? "−" : "+"}{idr(Math.abs(monthAdjustment))}</span
								>
							</div>
						{/if}
						<div class="flex items-center justify-between border-t pt-3">
							<span class="text-sm font-medium">{$t("dashboard.net")}</span>
							<span
								class="text-2xl font-bold {net < 0 ? 'text-destructive' : 'text-chart-2'}"
								data-testid="cashflow-net">{idr(net)}</span
							>
						</div>
						<!-- Carried-in and carried-out positions: only a specific month has
						     months before it, `All months` already covers the whole history. -->
						{#if month}
							<div class="space-y-2 border-t pt-3" data-testid="cashflow-balances">
								<div class="flex items-center justify-between">
									<span class="text-sm text-muted-foreground">{$t("dashboard.previousBalance")}</span>
									<span class="font-semibold {previous < 0 ? 'text-destructive' : ''}" data-testid="cashflow-previous"
										>{idr(previous)}</span
									>
								</div>
								<div class="flex items-center justify-between">
									<span class="text-sm font-medium">{$t("dashboard.balance")}</span>
									<span class="text-lg font-bold {balance < 0 ? 'text-destructive' : ''}" data-testid="cashflow-balance"
										>{idr(balance)}</span
									>
								</div>
							</div>
						{/if}
					</div>
				{/if}
			</Card.Content>
		</Card.Root>

		<!-- Arrears -->
		<Card.Root class="lg:col-span-7" data-testid="dashboard-arrears-card">
			<Card.Header>
				<Card.Title class="flex items-center gap-2"
					><AlertTriangle class="h-4 w-4" /> {$t("dashboard.arrearsTitle")}</Card.Title
				>
				<Card.Description>
					{month
						? $t("dashboard.arrearsPastDueBefore", { values: { period: periodText(month) } })
						: $t("dashboard.arrearsAllPastDue")}{$t("dashboard.arrearsIncomingNote")}
				</Card.Description>
			</Card.Header>
			<Card.Content>
				{#if loading}
					<Skeleton class="h-8 w-2/3" />
					<div class="divide-y">
						{#each { length: DASHBOARD_LIST_ROWS } as _, i (i)}
							<div class="flex h-14 items-center justify-between gap-2">
								<div class="space-y-1.5">
									<Skeleton class="h-4 w-32" />
									<Skeleton class="h-3 w-24" />
								</div>
								<Skeleton class="h-4 w-16 shrink-0" />
							</div>
						{/each}
					</div>
					<Skeleton class="mt-1.5 h-4 w-24" />
				{:else if dueRows.length === 0}
					<p class="text-sm text-muted-foreground">{$t("dashboard.noOutstanding")}</p>
				{:else}
					<div class="flex items-baseline gap-2 overflow-hidden">
						<span class="text-2xl font-bold whitespace-nowrap">{idr(totalArrears)}</span>
						<span class="min-w-0 truncate text-xs text-muted-foreground">
							{$t("dashboard.arrearsCount", { values: { count: arrearsRows.length } })}
						</span>
					</div>
					<!-- A scrollable region must be focusable for keyboard scrolling. -->
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<div
						class={listShell}
						style="max-height: {listCap}"
						role="region"
						aria-label={$t("dashboard.arrearsBillsAria")}
						tabindex={dueRows.length > DASHBOARD_LIST_ROWS ? 0 : undefined}
					>
						<ul class="divide-y text-sm">
							{#each dueRows as r (r.id)}
								<li class="flex h-14 items-center justify-between gap-2">
									<div class="min-w-0">
										<p class="truncate font-medium {r.stage === 'incoming' ? 'text-muted-foreground' : ''}">
											{r.renter}
										</p>
										<p class="truncate text-xs text-muted-foreground">
											{r.room} · {r.period} · {$t("billing.dueOn", { values: { date: r.due_date } })}
										</p>
									</div>
									<div class="flex shrink-0 items-center gap-2">
										{#if r.stage === "incoming"}
											<Badge variant="secondary">{$t("billing.incoming")}</Badge>
										{/if}
										<span class="font-medium">{idr(r.outstanding)}</span>
									</div>
								</li>
							{/each}
						</ul>
					</div>
					<!-- Fixed-height footer: the scroll hint on the left, the incoming
					     total (never part of the arrears total) on the right. -->
					<div class="mt-1.5 flex h-4 items-center justify-between gap-2 text-xs text-muted-foreground">
						<span class="min-w-0 truncate">
							{hiddenDueCount > 0 ? $t("dashboard.moreHidden", { values: { count: hiddenDueCount } }) : ""}
						</span>
						{#if incomingRows.length > 0}
							<span class="shrink-0">{$t("dashboard.incomingTotal", { values: { amount: idr(totalIncoming) } })}</span>
						{/if}
					</div>
				{/if}
			</Card.Content>
		</Card.Root>

		<!-- Contracts -->
		<Card.Root class="lg:col-span-5" data-testid="dashboard-contracts-card">
			<Card.Header>
				<Card.Title class="flex items-center gap-2"
					><CalendarClock class="h-4 w-4" /> {$t("dashboard.contractsTitle")}</Card.Title
				>
				<Card.Description>
					{month
						? $t("dashboard.contractsCovering", { values: { period: periodText(month) } })
						: $t("dashboard.currentlyActive")}{$t("dashboard.amountsAreArrears")}
				</Card.Description>
			</Card.Header>
			<Card.Content>
				{#if loading}
					<div class="divide-y">
						{#each { length: DASHBOARD_LIST_ROWS } as _, i (i)}
							<div class="flex h-14 items-center justify-between gap-2">
								<div class="space-y-1.5">
									<Skeleton class="h-4 w-32" />
									<Skeleton class="h-3 w-24" />
								</div>
								<Skeleton class="h-4 w-16 shrink-0" />
							</div>
						{/each}
					</div>
					<Skeleton class="mt-1.5 h-4 w-24" />
				{:else if contractRows.length === 0}
					<p class="text-sm text-muted-foreground">
						{month
							? $t("dashboard.noContractsIn", { values: { period: periodText(month) } })
							: $t("dashboard.noActiveContracts")}
					</p>
				{:else}
					<!-- A scrollable region must be focusable for keyboard scrolling. -->
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<div
						class={listShell}
						style="max-height: {listCap}"
						role="region"
						aria-label={$t("dashboard.contractsTitle")}
						tabindex={contractRows.length > DASHBOARD_LIST_ROWS ? 0 : undefined}
					>
						<ul class="divide-y text-sm">
							{#each contractRows as c (c.id)}
								<li class="flex h-14 items-center justify-between gap-2">
									<div class="min-w-0">
										<p class="truncate font-medium">{c.renter}</p>
										<p class="truncate text-xs text-muted-foreground">
											{c.room} · {c.end_date ?? $t("dashboard.indefinite")}
											{#if c.flag === "ended"}
												· {$t("dashboard.roomLocked")}
											{/if}
										</p>
									</div>
									<div class="flex shrink-0 items-center gap-2">
										<span
											class="font-medium {c.arrears > 0 ? 'text-destructive' : 'text-muted-foreground'}"
											title={$t("billing.arrears")}>{idr(c.arrears)}</span
										>
										{#if c.flag}
											<Badge variant={flagVariant[c.flag]} class="shrink-0">
												{flagLabel[c.flag]}
											</Badge>
										{/if}
										{#if c.flag === "ended"}
											<Button size="sm" variant="outline" class="h-7 px-2 text-xs" onclick={() => startCheckout(c)}
												>{$t("contracts.closeStay")}</Button
											>
										{/if}
									</div>
								</li>
							{/each}
						</ul>
					</div>
					<div class="mt-1.5 h-4 truncate text-xs text-muted-foreground">
						{hiddenContractCount > 0
							? $t("dashboard.moreContractsHidden", { values: { count: hiddenContractCount } })
							: ""}
					</div>
				{/if}
			</Card.Content>
		</Card.Root>
	</div>

	<CheckoutDialog bind:open={openCheckout} contract={checkoutTarget} onClosed={afterCheckout} />
</div>
