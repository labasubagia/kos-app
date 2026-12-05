<script lang="ts">
	import { onMount } from "svelte";
	import { resolve } from "$app/paths";
	import {
		getCashflowBeforeDate,
		getDailyCashflow,
		getMonthlyCashflow,
		listCashflowEntriesPage,
		type CashflowEntry,
		type DailyCashflowRow,
		type MonthlyCashflowRow,
	} from "$lib/db";
	import * as Card from "$lib/components/ui/card";
	import { Badge } from "$lib/components/ui/badge";
	import { Button } from "$lib/components/ui/button";
	import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "$lib/components/ui/select/index.js";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "$lib/components/ui/table/index.js";
	import { CalendarRange, Scale, TrendingDown, TrendingUp, Wallet } from "@lucide/svelte";
	import { toast } from "svelte-sonner";
	import { t } from "svelte-i18n";
	import { formatIDR } from "$lib/logic/bills";
	import {
		clampDayWindow,
		fillDailyGaps,
		financeTotals,
		isEmptyCashflow,
		runningBalance,
		shiftMonth,
	} from "$lib/logic/finance";
	import { businessToday } from "$lib/stores/auth.svelte";
	import LineChart, { type ChartSeries } from "$lib/components/line-chart.svelte";
	import DateRangePicker from "$lib/components/date-range-picker.svelte";
	import TablePagination from "$lib/components/app/table-pagination.svelte";
	import { createListPage, type PageRequest } from "$lib/list-page.svelte";

	type QuickRange = "3" | "6" | "12" | "24";

	// The business day comes from the database (auth store), loaded before this page
	// mounts: the month and the day the presets end on are the business's, not the
	// browser's (#224).
	const todayIso = $derived($businessToday ?? "");
	const currentMonth = $derived(todayIso.slice(0, 7));

	/** First day of the month `count - 1` months back, through today. */
	function presetRange(count: number): { from: string; to: string } {
		return { from: `${shiftMonth(currentMonth, -(count - 1))}-01`, to: todayIso };
	}

	const QUICK_RANGES: { value: QuickRange; label: string }[] = [
		{ value: "3", label: "3 months" },
		{ value: "6", label: "6 months" },
		{ value: "12", label: "12 months" },
		{ value: "24", label: "24 months" },
	];

	// The quick ranges plus the calendar's custom range, as one compact menu instead
	// of a row of buttons that grows with every preset.
	const RANGE_ITEMS = [...QUICK_RANGES, { value: "custom", label: "Custom range" }];

	// All-time rows, loaded once: the lifetime tiles need every month and never
	// follow the chart range.
	let rows = $state<MonthlyCashflowRow[]>([]);
	let loading = $state(true);

	// Chart window. The quick buttons only move these two dates; the calendar
	// changes them directly, so the active quick range is derived, not stored.
	const initial = presetRange(3);
	let from = $state(initial.from);
	let to = $state(initial.to);

	// Chart window, ordered and capped at 24 months (a longer pick would plot years
	// of days). `syncedWindow` below also pushes the cap back into the two dates, so
	// the calendar trigger can never show a window the chart is not drawing.
	const window = $derived(clampDayWindow(from, to));
	$effect(() => {
		if (window.from === from && window.to === to) return;
		from = window.from;
		to = window.to;
	});

	let datePickerOpen = $state(false);
	const activeRange = $derived(
		QUICK_RANGES.find(
			(r) => presetRange(Number(r.value)).from === window.from && presetRange(Number(r.value)).to === window.to,
		)?.value ?? "custom",
	);

	const totals = $derived(financeTotals(rows));
	const empty = $derived(isEmptyCashflow(rows));
	const idr = formatIDR;
	const netClass = $derived(totals.net < 0 ? "text-destructive" : "text-foreground");

	// ---- balance chart ----
	let dailyRows = $state<DailyCashflowRow[]>([]);
	let opening = $state(0);
	let chartLoading = $state(true);
	// Only the newest range may set the series, so dragging the calendar quickly
	// cannot leave an older range's line on screen.
	let chartSeq = 0;

	async function loadChart(nextFrom: string, nextTo: string) {
		const seq = ++chartSeq;
		chartLoading = true;
		try {
			const [daily, before] = await Promise.all([getDailyCashflow(nextFrom, nextTo), getCashflowBeforeDate(nextFrom)]);
			if (seq !== chartSeq) return;
			if (daily.error) {
				toast.error("Failed to load the balance", { description: daily.error.message });
				dailyRows = [];
				return;
			}
			if (before.error) {
				// The day rows are still worth showing; only the starting point is unknown.
				toast.error("Failed to load the opening balance", { description: before.error.message });
			}
			dailyRows = (daily.data ?? []) as DailyCashflowRow[];
			opening = before.data ? Number(before.data.income_before) - Number(before.data.expenses_before) : 0;
		} finally {
			if (seq === chartSeq) chartLoading = false;
		}
	}

	$effect(() => {
		void loadChart(window.from, window.to);
	});

	const points = $derived(runningBalance(fillDailyGaps(dailyRows, window.from, window.to), opening));
	// A window that crosses a year boundary would repeat day + month (``01 Jan``
	// for two different years), so those labels carry the year.
	const spansYears = $derived(window.from.slice(0, 4) !== window.to.slice(0, 4));
	const labels = $derived(points.map((p) => shortDay(p.day, spansYears)));
	const chartSeries = $derived<ChartSeries[]>([
		{
			key: "balance",
			label: "Balance",
			color: "var(--chart-2)",
			values: points.map((p) => p.balance),
			emphasize: true,
			// Positive cash is green, a negative balance red, and exactly zero grey.
			signColors: {
				positive: "var(--chart-2)",
				negative: "var(--chart-4)",
				zero: "var(--muted-foreground)",
			},
		},
	]);

	const fmtDay = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" });
	const fmtDayShort = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short" });
	const fmtDayYear = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "2-digit" });

	function shortDay(day: string, withYear = false): string {
		const date = new Date(`${day}T00:00:00`);
		return (withYear ? fmtDayYear : fmtDayShort).format(date);
	}

	function longDay(day: string): string {
		return fmtDay.format(new Date(`${day}T00:00:00`));
	}

	const rangeLabel = $derived(`${longDay(window.from)} – ${longDay(window.to)}`);

	function chooseRange(next: string) {
		// "custom" has no preset dates: it opens the calendar, which is where a
		// custom range is actually picked.
		if (next === "custom") {
			datePickerOpen = true;
			return;
		}
		const preset = presetRange(Number(next));
		from = preset.from;
		to = preset.to;
	}

	// ---- history ledger ----
	// The same date range as the chart, one row per payment or expense, newest
	// first. Paged in PostgREST so a long history never loads in full.
	const ledger = createListPage<CashflowEntry>({
		onError: (message) => toast.error("Failed to load the cash flow history", { description: message }),
	});
	const entries = $derived(ledger.rows);
	const entriesTotal = $derived(ledger.total);
	const entriesLoading = $derived(ledger.loading);

	const loadEntries = (request: PageRequest) =>
		listCashflowEntriesPage({
			from: window.from,
			to: window.to,
			page: request.page,
			pageSize: request.pageSize,
		});

	$effect(() => {
		void ledger.load(loadEntries);
	});

	// A new range starts the ledger again from its first page.
	let lastWindow = "";
	$effect(() => {
		const key = `${window.from}|${window.to}`;
		if (key === lastWindow) return;
		lastWindow = key;
		ledger.resetPage();
	});

	const kindTone = { income: "var(--chart-2)", expense: "var(--chart-4)" } as const;
	const signed = (entry: CashflowEntry) => `${entry.kind === "income" ? "+" : "−"}${idr(entry.amount)}`;

	onMount(async () => {
		try {
			// One function call covers every month that has a payment or an
			// expense; empty months are not needed for the lifetime totals.
			const { data, error } = await getMonthlyCashflow("1900-01-01", `${currentMonth}-01`);
			if (error) {
				toast.error("Failed to load cash flow", { description: error.message });
				return;
			}
			rows = (data ?? []) as MonthlyCashflowRow[];
		} finally {
			loading = false;
		}
	});
</script>

<svelte:head><title>Finance</title></svelte:head>

<div class="space-y-6">
	<div>
		<h1 class="text-3xl font-bold tracking-tight">Finance</h1>
		<p class="text-sm text-muted-foreground">Lifetime totals and how the balance moves</p>
	</div>

	{#if loading}
		<div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
			{#each [1, 2, 3, 4] as _}
				<Card.Root size="sm">
					<Card.Content class="space-y-2">
						<Skeleton class="h-4 w-24" />
						<Skeleton class="h-6 w-32" />
					</Card.Content>
				</Card.Root>
			{/each}
		</div>
		<Card.Root>
			<Card.Content class="space-y-3 py-4">
				<Skeleton class="h-4 w-40" />
				<Skeleton class="h-56 w-full" />
			</Card.Content>
		</Card.Root>
	{:else if empty}
		<Card.Root>
			<Card.Content class="flex flex-col items-center gap-2 py-14 text-center">
				<div class="flex h-11 w-11 items-center justify-center bg-primary/10 text-primary">
					<Wallet class="h-5 w-5" />
				</div>
				<p class="text-base font-medium">No cash flow yet</p>
				<p class="max-w-md text-sm text-muted-foreground">
					Record a payment or an expense and the lifetime totals and the balance chart will appear here.
				</p>
				<div class="mt-2 flex flex-wrap justify-center gap-2">
					<Button href={resolve("payments")} size="sm">Go to Payments</Button>
					<Button href={resolve("expenses")} variant="outline" size="sm">Go to Expenses</Button>
				</div>
			</Card.Content>
		</Card.Root>
	{:else}
		<!-- Lifetime tiles -->
		<div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
			<Card.Root size="sm">
				<Card.Content class="space-y-2">
					<div class="flex items-center gap-2 text-xs font-medium text-muted-foreground">
						<TrendingUp class="h-4 w-4 text-chart-2" /> Total income
					</div>
					<p class="truncate text-2xl font-bold tabular-nums" data-testid="finance-income">{idr(totals.income)}</p>
					<p class="text-xs text-muted-foreground">All payments, all time</p>
				</Card.Content>
			</Card.Root>

			<Card.Root size="sm">
				<Card.Content class="space-y-2">
					<div class="flex items-center gap-2 text-xs font-medium text-muted-foreground">
						<TrendingDown class="h-4 w-4 text-chart-4" /> Total expenses
					</div>
					<p class="truncate text-2xl font-bold tabular-nums" data-testid="finance-expenses">{idr(totals.expenses)}</p>
					<p class="text-xs text-muted-foreground">All expenses, all time</p>
				</Card.Content>
			</Card.Root>

			<Card.Root size="sm">
				<Card.Content class="space-y-2">
					<div class="flex items-center gap-2 text-xs font-medium text-muted-foreground">
						<Scale class="h-4 w-4 text-chart-1" /> Net
					</div>
					<p class="truncate text-2xl font-bold tabular-nums {netClass}" data-testid="finance-net">{idr(totals.net)}</p>
					<p class="text-xs text-muted-foreground">Income minus expenses</p>
				</Card.Content>
			</Card.Root>

			<Card.Root size="sm">
				<Card.Content class="space-y-2">
					<div class="flex items-center gap-2 text-xs font-medium text-muted-foreground">
						<CalendarRange class="h-4 w-4 text-chart-3" /> Months with data
					</div>
					<p class="text-2xl font-bold tabular-nums" data-testid="finance-months">{totals.months}</p>
					<p class="text-xs text-muted-foreground">Months with a payment or expense</p>
				</Card.Content>
			</Card.Root>
		</div>

		<!-- Balance over the selected range -->
		<Card.Root>
			<Card.Header class="gap-3">
				<div class="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
					<div>
						<Card.Title>Balance</Card.Title>
						<Card.Description data-testid="finance-range">{rangeLabel}</Card.Description>
					</div>
					<div class="flex flex-wrap items-center gap-2">
						<Select type="single" value={activeRange} onValueChange={chooseRange} items={RANGE_ITEMS}>
							<SelectTrigger size="sm" class="h-8 w-[9.5rem] bg-background" aria-label="Chart range">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{#each RANGE_ITEMS as option (option.value)}
									<SelectItem value={option.value} label={option.label}>{option.label}</SelectItem>
								{/each}
							</SelectContent>
						</Select>
						<DateRangePicker bind:from bind:to bind:open={datePickerOpen} />
					</div>
				</div>
			</Card.Header>
			<Card.Content>
				{#if chartLoading}
					<div class="space-y-3">
						<Skeleton class="h-4 w-40" />
						<Skeleton class="h-56 w-full" />
					</div>
				{:else}
					<LineChart
						{labels}
						series={chartSeries}
						ariaLabel="Daily balance from {longDay(window.from)} to {longDay(window.to)}"
					/>
					<p class="mt-2 text-xs text-muted-foreground">
						Every payment adds to the balance and every expense takes away from it; a day without money movement keeps
						the previous balance. The line is green above zero, grey at zero and red below it. Use the arrow keys to
						step through days; the longest range is 24 months.
					</p>
				{/if}
			</Card.Content>
		</Card.Root>

		<!-- Income and expense history behind the same range -->
		<Card.Root>
			<Card.Header>
				<Card.Title>Cash flow history</Card.Title>
				<Card.Description data-testid="finance-history-range">
					Income and expenses from {rangeLabel}
				</Card.Description>
			</Card.Header>
			<Card.Content class="px-0">
				{#if entriesLoading}
					<Table>
						<TableBody>
							{#each [1, 2, 3] as _}
								<TableRow>
									<TableCell><Skeleton class="h-4 w-24" /></TableCell>
									<TableCell><Skeleton class="h-4 w-20" /></TableCell>
									<TableCell><Skeleton class="h-4 w-40" /></TableCell>
									<TableCell class="text-right"><Skeleton class="ml-auto h-4 w-24" /></TableCell>
								</TableRow>
							{/each}
						</TableBody>
					</Table>
				{:else if entriesTotal === 0}
					<div class="flex h-24 items-center justify-center px-4 text-center text-sm text-muted-foreground">
						No income or expense in this range.
					</div>
				{:else}
					<Table data-testid="finance-history">
						<TableHeader>
							<TableRow>
								<TableHead class="w-28">Date</TableHead>
								<TableHead class="w-28">Type</TableHead>
								<TableHead>Description</TableHead>
								<TableHead class="text-right">Amount</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{#each entries as entry (entry.id)}
								<TableRow>
									<TableCell class="whitespace-nowrap tabular-nums">{entry.date}</TableCell>
									<TableCell>
										<Badge variant="outline" class="gap-1.5 capitalize">
											<span
												class="h-1.5 w-1.5 rounded-full"
												style="background: {kindTone[entry.kind]}"
												aria-hidden="true"
											></span>
											{entry.kind}
										</Badge>
									</TableCell>
									<TableCell>
										<p class="truncate font-medium" title={entry.description}>{entry.description}</p>
										{#if entry.detail}
											<p class="truncate text-xs text-muted-foreground">{entry.detail}</p>
										{/if}
									</TableCell>
									<TableCell
										class="text-right font-medium whitespace-nowrap tabular-nums {entry.kind === 'expense'
											? 'text-muted-foreground'
											: ''}"
									>
										{signed(entry)}
									</TableCell>
								</TableRow>
							{/each}
						</TableBody>
					</Table>
					<TablePagination bind:page={ledger.page} bind:pageSize={ledger.pageSize} total={entriesTotal} />
				{/if}
			</Card.Content>
		</Card.Root>
	{/if}
</div>
