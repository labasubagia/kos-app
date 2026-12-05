<script lang="ts">
	import { onMount } from "svelte";
	import { t } from "svelte-i18n";
	import {
		getCashflowBefore,
		listContractsForOverview,
		listOpenBills,
		listRooms,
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
		balanceAfter,
		contractsForPeriod,
		DASHBOARD_LIST_ROWS,
		DASHBOARD_ROW_REM,
		expiryFlag,
		occupiedRoomIds,
		overflowRowCount,
		periodEndDate,
		previousBalance,
		sortContractRows,
		sortDueRows,
		summarizeOccupancy,
		type ExpiryFlag,
		type OverviewRoom,
	} from "$lib/logic/overview";
	import MonthFilter from "$lib/components/month-filter.svelte";

	type Room = {
		id: string;
		status: OverviewRoom["status"];
		name: string;
		buildings: { name: string; locations: { name: string } | null } | null;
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
	// Cash carried into the selected month, from one aggregate query. Only shown
	// for a month: `All months` does not have a "before" to carry from.
	let previous = $state(0);
	const net = $derived(monthIncome - monthExpense);
	const balance = $derived(balanceAfter(previous, net));

	const idr = formatIDR;
	// The business day comes from the database (auth store), loaded before this page
	// mounts: "today", the default month and the occupancy snapshot are the
	// business's, not the browser's (#224).
	const todayIso = $derived($businessToday ?? "");
	const thisMonth = $derived(todayIso.slice(0, 7));

	// Month driving every widget; "" means all months (all-time / current state).
	let month = $state(($businessToday ?? "").slice(0, 7));
	const today = $derived(todayIso);
	const incomeLabel = $derived(
		!month ? "Income (all time)" : month === thisMonth ? "Income this month" : `Income ${periodLabel(month)}`,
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
			const [p, e, b, cb] = await Promise.all([
				sumPaymentsForPeriod(month || undefined),
				sumExpensesForPeriod(month || undefined),
				listOpenBills(month || undefined),
				month ? getCashflowBefore(month) : Promise.resolve({ data: null, error: null }),
			]);
			if (seq !== periodSeq) return;
			monthIncome = (p.data ?? []).reduce((sum: number, row: { amount: number }) => sum + Number(row.amount), 0);
			monthExpense = (e.data ?? []).reduce((sum: number, row: { amount: number }) => sum + Number(row.amount), 0);
			previous = cb.data ? previousBalance(Number(cb.data.income_before), Number(cb.data.expenses_before)) : 0;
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
			location: r.buildings?.locations?.name ?? null,
			building: r.buildings?.name ?? null,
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

	// Contracts covering the month (or currently active), with expiry measured
	// from the end of that month. The arrears figure is the contract's past-due
	// balance from the open bills already fetched above — one query, no join.
	const asOf = $derived(month ? periodEndDate(month) : today);
	const contractArrears = $derived(arrearsByContract(bills));
	type ContractRow = {
		id: string;
		renter: string;
		room: string;
		end_date: string | null;
		flag: ExpiryFlag | null;
		arrears: number;
	};
	const contractRows = $derived<ContractRow[]>(
		sortContractRows(
			(month ? contractsForPeriod(contracts, month) : contracts.filter((c) => c.active)).map((c) => ({
				id: c.id,
				renter: c.renters?.name ?? "Unknown renter",
				room: c.rooms?.name ?? "Unknown room",
				end_date: c.end_date,
				flag: expiryFlag(c.end_date, asOf),
				arrears: contractArrears.get(c.id) ?? 0,
			})),
		),
	);

	const flagVariant = { 30: "destructive", 60: "secondary", ended: "outline", indefinite: "outline" } as const;
	const flagLabel = { 30: "30d", 60: "60d", ended: "ended", indefinite: "indefinite" } as const;

	// Both lists cap at DASHBOARD_LIST_ROWS visible rows and scroll inside the
	// card; only then is the list a keyboard tab stop. The height is computed
	// from the constant so the CSS cap cannot drift from the row count.
	const listShell =
		"soft-scrollbar overflow-y-auto [scrollbar-gutter:stable] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
	const listCap = `${DASHBOARD_LIST_ROWS * DASHBOARD_ROW_REM}rem`;
	const hiddenDueCount = $derived(overflowRowCount(dueRows.length));
	const hiddenContractCount = $derived(overflowRowCount(contractRows.length));
</script>

<svelte:head><title>Dashboard</title></svelte:head>

<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">Dashboard</h1>
			<p class="text-sm text-muted-foreground">Overview of rooms, income, arrears, and contracts</p>
		</div>
		<MonthFilter bind:value={month} onchange={changeMonth} class="h-8" />
	</div>

	<!-- A brand-new boarding house has nothing to show in four zero cards: one
	     action is what the owner actually needs (#181). -->
	{#if !loading && totalRooms === 0}
		<Card.Root data-testid="dashboard-empty">
			<Card.Header>
				<Card.Title>Set up your boarding house</Card.Title>
				<Card.Description>
					Nothing is registered yet. Start with a location, then add its buildings and rooms — renters and contracts
					come after that.
				</Card.Description>
			</Card.Header>
			<Card.Content>
				<a href={resolve("locations")}>
					<Button>
						<MapPin class="h-4 w-4" />
						Add your first location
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
					<p class="text-xs font-medium text-muted-foreground">Occupied rooms</p>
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
					<p class="text-xs font-medium text-muted-foreground">Arrears</p>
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
					<p class="text-xs font-medium text-muted-foreground">{month ? "Contracts" : "Active contracts"}</p>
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
				<Card.Title class="flex items-center gap-2"><BedDouble class="h-4 w-4" /> Occupancy</Card.Title>
				<Card.Description>
					{month ? `Rooms with a contract in ${periodLabel(month)}` : "Current room status"}
				</Card.Description>
			</Card.Header>
			<Card.Content>
				{#if loading}
					<Skeleton class="h-10 w-2/3" /><Skeleton class="mt-2 h-4 w-1/3" />
				{:else}
					<div class="flex items-baseline gap-2">
						<span class="text-4xl font-bold tracking-tight">{occupancyPct}%</span>
						<span class="text-sm text-muted-foreground">{occupiedRooms} / {totalRooms} rooms occupied</span>
					</div>
					{#if totalRooms > 0}
						<div class="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-muted">
							<div class="h-full rounded-full bg-primary transition-all" style="width: {occupancyPct}%"></div>
						</div>
					{/if}
					<div class="mt-5 grid gap-5 sm:grid-cols-2">
						<div>
							<p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">By location</p>
							{#if locationBreakdown.length === 0}
								<p class="mt-1 text-xs text-muted-foreground">No locations</p>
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
							<p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">By building</p>
							{#if buildingBreakdown.length === 0}
								<p class="mt-1 text-xs text-muted-foreground">No buildings</p>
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
					><Wallet class="h-4 w-4" /> Cash Flow · {periodLabel(month)}</Card.Title
				>
			</Card.Header>
			<Card.Content>
				{#if loading}
					<Skeleton class="h-8 w-2/3" /><Skeleton class="mt-2 h-4 w-1/2" />
				{:else}
					<div class="space-y-3">
						<div class="flex items-center justify-between">
							<span class="flex items-center gap-2 text-sm text-muted-foreground"
								><CircleDollarSign class="h-4 w-4 text-chart-2" /> Income</span
							>
							<span class="font-semibold">{idr(monthIncome)}</span>
						</div>
						<div class="flex items-center justify-between">
							<span class="flex items-center gap-2 text-sm text-muted-foreground"
								><Wallet class="h-4 w-4 text-destructive" /> Expenses</span
							>
							<span class="font-semibold">{idr(monthExpense)}</span>
						</div>
						<div class="flex items-center justify-between border-t pt-3">
							<span class="text-sm font-medium">Net</span>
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
									<span class="text-sm text-muted-foreground">Previous Balance</span>
									<span class="font-semibold {previous < 0 ? 'text-destructive' : ''}" data-testid="cashflow-previous"
										>{idr(previous)}</span
									>
								</div>
								<div class="flex items-center justify-between">
									<span class="text-sm font-medium">Balance</span>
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
				<Card.Title class="flex items-center gap-2"><AlertTriangle class="h-4 w-4" /> Arrears</Card.Title>
				<Card.Description>
					{month ? `Bills past due on or before ${periodLabel(month)}` : "All bills past due"}
					· bills not due yet are marked incoming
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
					<p class="text-sm text-muted-foreground">No outstanding bills.</p>
				{:else}
					<div class="flex items-baseline gap-2 overflow-hidden">
						<span class="text-2xl font-bold whitespace-nowrap">{idr(totalArrears)}</span>
						<span class="min-w-0 truncate text-xs text-muted-foreground"
							>arrears ({arrearsRows.length} {arrearsRows.length === 1 ? "bill" : "bills"})</span
						>
					</div>
					<!-- A scrollable region must be focusable for keyboard scrolling. -->
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<div
						class={listShell}
						style="max-height: {listCap}"
						role="region"
						aria-label="Arrears bills"
						tabindex={dueRows.length > DASHBOARD_LIST_ROWS ? 0 : undefined}
					>
						<ul class="divide-y text-sm">
							{#each dueRows as r (r.id)}
								<li class="flex h-14 items-center justify-between gap-2">
									<div class="min-w-0">
										<p class="truncate font-medium {r.stage === 'incoming' ? 'text-muted-foreground' : ''}">
											{r.renter}
										</p>
										<p class="truncate text-xs text-muted-foreground">{r.room} · {r.period} · due {r.due_date}</p>
									</div>
									<div class="flex shrink-0 items-center gap-2">
										{#if r.stage === "incoming"}
											<Badge variant="secondary">incoming</Badge>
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
							{hiddenDueCount > 0 ? `+${hiddenDueCount} more ${hiddenDueCount === 1 ? "bill" : "bills"} · scroll` : ""}
						</span>
						{#if incomingRows.length > 0}
							<span class="shrink-0">{idr(totalIncoming)} incoming</span>
						{/if}
					</div>
				{/if}
			</Card.Content>
		</Card.Root>

		<!-- Contracts -->
		<Card.Root class="lg:col-span-5" data-testid="dashboard-contracts-card">
			<Card.Header>
				<Card.Title class="flex items-center gap-2"><CalendarClock class="h-4 w-4" /> Contracts</Card.Title>
				<Card.Description>
					{month ? `Contracts covering ${periodLabel(month)}` : "Currently active contracts"}
					· amounts are arrears (past due)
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
						{month ? `No contracts in ${periodLabel(month)}.` : "No active contracts."}
					</p>
				{:else}
					<!-- A scrollable region must be focusable for keyboard scrolling. -->
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<div
						class={listShell}
						style="max-height: {listCap}"
						role="region"
						aria-label="Contracts"
						tabindex={contractRows.length > DASHBOARD_LIST_ROWS ? 0 : undefined}
					>
						<ul class="divide-y text-sm">
							{#each contractRows as c (c.id)}
								<li class="flex h-14 items-center justify-between gap-2">
									<div class="min-w-0">
										<p class="truncate font-medium">{c.renter}</p>
										<p class="truncate text-xs text-muted-foreground">
											{c.room} · {c.end_date ?? "Indefinite"}
										</p>
									</div>
									<div class="flex shrink-0 items-center gap-2">
										<span
											class="font-medium {c.arrears > 0 ? 'text-destructive' : 'text-muted-foreground'}"
											title="Arrears">{idr(c.arrears)}</span
										>
										{#if c.flag}
											<Badge variant={flagVariant[c.flag]} class="shrink-0">
												{flagLabel[c.flag]}
											</Badge>
										{/if}
									</div>
								</li>
							{/each}
						</ul>
					</div>
					<div class="mt-1.5 h-4 truncate text-xs text-muted-foreground">
						{hiddenContractCount > 0 ? `+${hiddenContractCount} more contracts · scroll` : ""}
					</div>
				{/if}
			</Card.Content>
		</Card.Root>
	</div>
</div>
