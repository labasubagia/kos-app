<script lang="ts">
	import { onMount } from "svelte";
	import {
		listContractsForOverview,
		listRooms,
		listUnpaidBills,
		sumExpensesForPeriod,
		sumPaymentsForPeriod,
	} from "$lib/db";
	import * as Card from "$lib/components/ui/card";
	import { Badge } from "$lib/components/ui/badge";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import { BedDouble, Wallet, AlertTriangle, CalendarClock, CircleDollarSign } from "@lucide/svelte";
	import { balanceOf, formatIDR, periodKey, periodLabel, totalPaid } from "$lib/logic/bills";
	import {
		billsDueBy,
		contractsForPeriod,
		expiryFlag,
		expiryWeight,
		occupiedRoomIds,
		periodEndDate,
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
		period: string;
		amount: number;
		status: "unpaid" | "partial" | "paid";
		contracts: { rooms: { name: string }; renters: { name: string } };
		payments: { amount: number }[] | null;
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

	const idr = formatIDR;
	const now = new Date();

	// Month driving every widget; "" means all months (all-time / current state).
	let month = $state(periodKey(now));
	const thisMonth = periodKey(now);
	const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
	const incomeLabel = $derived(
		!month ? "Income (all time)" : month === thisMonth ? "Income this month" : `Income ${periodLabel(month)}`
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
			const [p, e, b] = await Promise.all([
				sumPaymentsForPeriod(month || undefined),
				sumExpensesForPeriod(month || undefined),
				listUnpaidBills(month || undefined),
			]);
			if (seq !== periodSeq) return;
			monthIncome = (p.data ?? []).reduce((sum: number, row: { amount: number }) => sum + Number(row.amount), 0);
			monthExpense = (e.data ?? []).reduce((sum: number, row: { amount: number }) => sum + Number(row.amount), 0);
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
		}))
	);

	// A month uses contracts overlapping it; all months uses the live state.
	const occupiedIds = $derived(
		month ? occupiedRoomIds(contracts, month) : rooms.filter((r) => r.status === "occupied").map((r) => r.id)
	);
	const occupancy = $derived(summarizeOccupancy(overviewRooms, occupiedIds));
	const totalRooms = $derived(occupancy.total);
	const occupiedRooms = $derived(occupancy.occupied);
	const occupancyPct = $derived(occupancy.pct);
	const locationBreakdown = $derived(occupancy.byLocation);
	const buildingBreakdown = $derived(occupancy.byBuilding);

	type ArrearsRow = { renter: string; room: string; period: string; outstanding: number; pct: number };
	const dueBills = $derived(billsDueBy(bills, month));
	const arrearsRows = $derived(
		dueBills
			.map((b) => {
				const paid = totalPaid(b.payments);
				const outstanding = balanceOf(Number(b.amount), b.payments);
				return {
					renter: b.contracts.renters.name,
					room: b.contracts.rooms.name,
					period: b.period,
					outstanding,
					pct: Number(b.amount) > 0 ? Math.round((paid / Number(b.amount)) * 100) : 0,
				};
			})
			.toSorted((a, b) => {
				if (b.outstanding !== a.outstanding) return b.outstanding - a.outstanding;
				return a.pct - b.pct;
			})
	);

	const totalOutstanding = $derived(arrearsRows.reduce((sum, r) => sum + r.outstanding, 0));

	// Contracts covering the month (or currently active), with expiry measured
	// from the end of that month.
	const asOf = $derived(month ? periodEndDate(month) : today);
	type ContractRow = { id: string; renter: string; room: string; end_date: string | null; flag: ExpiryFlag | null };
	const contractRows = $derived<ContractRow[]>(
		(month ? contractsForPeriod(contracts, month) : contracts.filter((c) => c.active))
			.map((c) => ({
				id: c.id,
				renter: c.renters?.name ?? "Unknown renter",
				room: c.rooms?.name ?? "Unknown room",
				end_date: c.end_date,
				flag: expiryFlag(c.end_date, asOf),
			}))
			.toSorted(
				(a, b) =>
					expiryWeight(a.flag) - expiryWeight(b.flag) ||
					(a.end_date ?? "9999-12-31").localeCompare(b.end_date ?? "9999-12-31")
			)
	);

	const flagVariant = { 30: "destructive", 60: "secondary", ended: "outline", indefinite: "outline" } as const;
	const flagLabel = { 30: "30d", 60: "60d", ended: "ended", indefinite: "indefinite" } as const;
</script>

<svelte:head><title>Dashboard</title></svelte:head>

<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">Dashboard</h1>
			<p class="text-sm text-muted-foreground">Overview of rooms, income, arrears, and contracts</p>
		</div>
		<MonthFilter bind:value={month} onchange={changeMonth} />
	</div>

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
						<p class="truncate text-lg font-bold">{occupiedRooms} <span class="text-sm font-medium text-muted-foreground">/ {totalRooms}</span></p>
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
					<p class="text-xs font-medium text-muted-foreground">Outstanding</p>
					{#if loading}
						<Skeleton class="mt-1 h-5 w-20" />
					{:else}
						<p class="truncate text-lg font-bold">{idr(totalOutstanding)}</p>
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
				<Card.Title class="flex items-center gap-2"><Wallet class="h-4 w-4" /> Cash flow · {periodLabel(month)}</Card.Title>
			</Card.Header>
			<Card.Content>
				{#if loading}
					<Skeleton class="h-8 w-2/3" /><Skeleton class="mt-2 h-4 w-1/2" />
				{:else}
					<div class="space-y-3">
						<div class="flex items-center justify-between">
							<span class="flex items-center gap-2 text-sm text-muted-foreground"><CircleDollarSign class="h-4 w-4 text-chart-2" /> Income</span>
							<span class="font-semibold">{idr(monthIncome)}</span>
						</div>
						<div class="flex items-center justify-between">
							<span class="flex items-center gap-2 text-sm text-muted-foreground"><Wallet class="h-4 w-4 text-destructive" /> Expenses</span>
							<span class="font-semibold">{idr(monthExpense)}</span>
						</div>
						<div class="flex items-center justify-between border-t pt-3">
							<span class="text-sm font-medium">Net</span>
							<span class="text-2xl font-bold {monthIncome - monthExpense < 0 ? 'text-destructive' : 'text-chart-2'}">{idr(monthIncome - monthExpense)}</span>
						</div>
					</div>
				{/if}
			</Card.Content>
		</Card.Root>

		<!-- Arrears -->
		<Card.Root class="lg:col-span-7">
			<Card.Header>
				<Card.Title class="flex items-center gap-2"><AlertTriangle class="h-4 w-4" /> Arrears</Card.Title>
				<Card.Description>
					{month ? `Unpaid bills for ${periodLabel(month)} and earlier` : "All unpaid bills"}
				</Card.Description>
			</Card.Header>
			<Card.Content>
				{#if loading}
					<Skeleton class="h-8 w-1/2" /><Skeleton class="mt-2 h-4 w-2/3" /><Skeleton class="mt-2 h-4 w-3/4" />
				{:else if dueBills.length === 0}
					<p class="text-sm text-muted-foreground">No outstanding bills.</p>
				{:else}
					<div class="flex items-baseline gap-2">
						<span class="text-2xl font-bold">{idr(totalOutstanding)}</span>
						<span class="text-sm text-muted-foreground">outstanding ({dueBills.length} {dueBills.length === 1 ? "bill" : "bills"})</span>
					</div>
					<ul class="mt-4 space-y-2.5 text-sm">
						{#each arrearsRows as r (r.renter + r.room + r.period)}
							<li class="flex items-center justify-between gap-2">
								<div class="min-w-0">
									<p class="truncate font-medium">{r.renter}</p>
									<p class="truncate text-xs text-muted-foreground">{r.room} · {r.period}</p>
								</div>
								<span class="shrink-0 font-medium">{idr(r.outstanding)}</span>
							</li>
						{/each}
					</ul>
				{/if}
			</Card.Content>
		</Card.Root>

		<!-- Contracts -->
		<Card.Root class="lg:col-span-5">
			<Card.Header>
				<Card.Title class="flex items-center gap-2"><CalendarClock class="h-4 w-4" /> Contracts</Card.Title>
				<Card.Description>
					{month ? `Contracts covering ${periodLabel(month)}` : "Currently active contracts"}
				</Card.Description>
			</Card.Header>
			<Card.Content>
				{#if loading}
					<Skeleton class="h-4 w-full" /><Skeleton class="mt-2 h-4 w-3/4" /><Skeleton class="mt-2 h-4 w-5/6" />
				{:else if contractRows.length === 0}
					<p class="text-sm text-muted-foreground">
						{month ? `No contracts in ${periodLabel(month)}.` : "No active contracts."}
					</p>
				{:else}
					<ul class="space-y-2.5 text-sm">
						{#each contractRows as c (c.id)}
							<li class="flex items-center justify-between gap-2">
								<div class="min-w-0">
									<p class="truncate font-medium">{c.renter}</p>
									<p class="truncate text-xs text-muted-foreground">
										{c.room} · {c.end_date ?? "Indefinite"}
									</p>
								</div>
								{#if c.flag}
									<Badge variant={flagVariant[c.flag]} class="shrink-0">
										{flagLabel[c.flag]}
									</Badge>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
			</Card.Content>
		</Card.Root>
	</div>
</div>
