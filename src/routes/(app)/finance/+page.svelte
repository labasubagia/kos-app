<script lang="ts">
	import { onMount } from "svelte";
	import { getMonthlyCashflow, type MonthlyCashflowRow } from "$lib/db";
	import * as Card from "$lib/components/ui/card";
	import { Button } from "$lib/components/ui/button";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import { CalendarRange, Scale, TrendingDown, TrendingUp, Wallet } from "@lucide/svelte";
	import { toast } from "svelte-sonner";
	import { MONTH_SHORT, formatIDR, periodLabel } from "$lib/logic/bills";
	import {
		fillMonthlyGaps,
		financeTotals,
		isEmptyCashflow,
		monthKey,
		shiftMonth,
		trailingRange,
	} from "$lib/logic/finance";
	import LineChart, { type ChartSeries } from "$lib/components/line-chart.svelte";
	import MonthFilter from "$lib/components/month-filter.svelte";

	type RangeChoice = "6" | "12" | "24" | "custom";

	const base = import.meta.env.BASE_URL.replace(/\/$/, "");
	const today = new Date();
	const currentMonth = monthKey(today);

	// All-time rows, loaded once: the totals need every month and every chart
	// window is a slice of the same result, so switching 6 / 12 / 24 / custom
	// never hits the database again.
	let rows = $state<MonthlyCashflowRow[]>([]);
	let loading = $state(true);

	let range = $state<RangeChoice>("12");
	let customFrom = $state(shiftMonth(currentMonth, -11));
	let customTo = $state(currentMonth);

	const totals = $derived(financeTotals(rows));
	const empty = $derived(isEmptyCashflow(rows));

	// Custom picks both months; if they end up reversed, chart the ordered pair
	// instead of an empty window.
	const window = $derived.by(() => {
		if (range === "custom") {
			return customFrom <= customTo
				? { from: customFrom, to: customTo }
				: { from: customTo, to: customFrom };
		}
		return trailingRange(Number(range), today);
	});

	const points = $derived(fillMonthlyGaps(rows, window.from, window.to));

	const labels = $derived(points.map((p) => shortMonth(p.month)));
	const chartSeries = $derived<ChartSeries[]>([
		{
			key: "income",
			label: "Income",
			color: "var(--chart-2)",
			values: points.map((p) => p.income),
		},
		{
			key: "expenses",
			label: "Expenses",
			color: "var(--chart-4)",
			values: points.map((p) => p.expenses),
		},
		{
			key: "net",
			label: "Net",
			color: "var(--chart-1)",
			values: points.map((p) => p.net),
			emphasize: true,
		},
	]);

	const idr = formatIDR;
	const netClass = $derived(totals.net < 0 ? "text-destructive" : "text-foreground");

	function shortMonth(month: string): string {
		const [year, m] = month.split("-").map(Number);
		return `${MONTH_SHORT[m - 1] ?? month} ${String(year).slice(2)}`;
	}

	function chooseRange(next: RangeChoice) {
		range = next;
	}

	onMount(async () => {
		try {
			// One function call covers every month that has a payment or an
			// expense; empty months are zero-filled locally.
			const { data, error } = await getMonthlyCashflow("1900-01-01", `${currentMonth}-01`);
			if (error) {
				toast.error("Failed to load cash flow", { description: error.message });
				return;
			}
			rows = (data ?? []) as MonthlyCashflowRow[];
			if (rows.length > 0) customFrom = rows[0].month;
		} finally {
			loading = false;
		}
	});
</script>

<svelte:head><title>Finance</title></svelte:head>

<div class="space-y-6">
	<div>
		<h1 class="text-3xl font-bold tracking-tight">Finance</h1>
		<p class="text-sm text-muted-foreground">Lifetime totals and how the monthly cash flow moves</p>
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
					Record a payment or an expense and the lifetime totals and monthly chart will appear here.
				</p>
				<div class="mt-2 flex flex-wrap justify-center gap-2">
					<Button href={base + "/payments"} size="sm">Go to Payments</Button>
					<Button href={base + "/expenses"} variant="outline" size="sm">Go to Expenses</Button>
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

		<!-- Monthly cash flow -->
		<Card.Root>
			<Card.Header class="gap-3">
				<div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
					<div>
						<Card.Title>Monthly cash flow</Card.Title>
						<Card.Description>
							{periodLabel(window.from)} – {periodLabel(window.to)}
						</Card.Description>
					</div>
					<div class="flex flex-wrap items-center gap-2">
						<div class="flex flex-wrap gap-1" role="group" aria-label="Chart range">
							{#each [{ value: "6", label: "6 months" }, { value: "12", label: "12 months" }, { value: "24", label: "24 months" }, { value: "custom", label: "Custom" }] as option (option.value)}
								<Button
									size="sm"
									variant={range === option.value ? "default" : "outline"}
									aria-pressed={range === option.value}
									onclick={() => chooseRange(option.value as RangeChoice)}
								>
									{option.label}
								</Button>
							{/each}
						</div>
					</div>
				</div>
				{#if range === "custom"}
					<div class="flex flex-wrap items-center gap-2">
						<label class="text-xs text-muted-foreground" for="finance-from">From</label>
						<MonthFilter id="finance-from" bind:value={customFrom} allowAll={false} />
						<label class="text-xs text-muted-foreground" for="finance-to">To</label>
						<MonthFilter id="finance-to" bind:value={customTo} allowAll={false} />
					</div>
				{/if}
			</Card.Header>
			<Card.Content>
				<LineChart
					labels={labels}
					series={chartSeries}
					ariaLabel="Monthly income, expenses and net cash flow for {periodLabel(window.from)} to {periodLabel(window.to)}"
				/>
				<p class="mt-2 text-xs text-muted-foreground">
					Months without a payment or an expense show as zero. Use the arrow keys to step through months.
				</p>
			</Card.Content>
		</Card.Root>
	{/if}
</div>
