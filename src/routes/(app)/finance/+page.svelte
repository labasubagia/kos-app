<script lang="ts">
	import { onMount } from "svelte";
	import { resolve } from "$app/paths";
	import {
		createBalanceAdjustment,
		deleteBalanceAdjustment,
		getCashflowBeforeDate,
		getDailyCashflow,
		getMonthlyCashflow,
		listCashflowEntriesPage,
		listMoneyEvents,
		MONEY_LOG_LIMIT,
		updateBalanceAdjustment,
		type CashflowEntry,
		type MoneyEventKind,
		type MoneyEventRow,
		type DailyCashflowRow,
		type MonthlyCashflowRow,
	} from "$lib/db";
	import * as Card from "$lib/components/ui/card";
	import { Badge } from "$lib/components/ui/badge";
	import { Button } from "$lib/components/ui/button";
	import { Input } from "$lib/components/ui/input";
	import { Label } from "$lib/components/ui/label";
	import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "$lib/components/ui/select/index.js";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "$lib/components/ui/table/index.js";
	import { CalendarRange, Pencil, Plus, Scale, Trash2, TrendingDown, TrendingUp, Wallet } from "@lucide/svelte";
	import EntityDialog from "$lib/components/app/entity-dialog.svelte";
	import RowActions, { actionsColumnClass } from "$lib/components/app/row-actions.svelte";
	import DatePicker from "$lib/components/date-picker.svelte";
	import { toast } from "svelte-sonner";
	import { t, locale } from "svelte-i18n";
	import { intlTag } from "$lib/i18n";
	import { formatIDR } from "$lib/logic/bills";
	import {
		clampDayWindow,
		fillDailyGaps,
		financeTotals,
		isEmptyCashflow,
		runningBalance,
		shiftMonth,
	} from "$lib/logic/finance";
	import { businessToday, tenant } from "$lib/stores/auth.svelte";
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

	const QUICK_RANGES = $derived<{ value: QuickRange; label: string }[]>([
		{ value: "3", label: $t("finance.range3") },
		{ value: "6", label: $t("finance.range6") },
		{ value: "12", label: $t("finance.range12") },
		{ value: "24", label: $t("finance.range24") },
	]);

	// The quick ranges plus the calendar's custom range, as one compact menu instead
	// of a row of buttons that grows with every preset.
	const RANGE_ITEMS = $derived([...QUICK_RANGES, { value: "custom", label: $t("finance.customRange") }]);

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
	const balanceClass = $derived(totals.balance < 0 ? "text-destructive" : "text-foreground");
	const isOwner = $derived($tenant?.role === "owner");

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
				toast.error($t("finance.errors.loadBalance"), { description: daily.error.message });
				dailyRows = [];
				return;
			}
			if (before.error) {
				// The day rows are still worth showing; only the starting point is unknown.
				toast.error($t("finance.errors.loadBalance"), { description: before.error.message });
			}
			dailyRows = (daily.data ?? []) as DailyCashflowRow[];
			opening = before.data
				? Number(before.data.income_before) -
					Number(before.data.expenses_before) +
					Number(before.data.adjustments_before ?? 0)
				: 0;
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
			label: $t("finance.balance"),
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

	const fmtDay = $derived(
		new Intl.DateTimeFormat(intlTag($locale), { day: "2-digit", month: "short", year: "numeric" }),
	);
	const fmtDayShort = $derived(new Intl.DateTimeFormat(intlTag($locale), { day: "2-digit", month: "short" }));
	const fmtDayYear = $derived(
		new Intl.DateTimeFormat(intlTag($locale), { day: "2-digit", month: "short", year: "2-digit" }),
	);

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

	// ---- money log ----
	// Why a number moved: a refund, a withheld deposit, a deleted bill or a deleted
	// expense. Read only, newest first, capped; the log records a decision and never
	// adds to the totals above (#393).
	let moneyRows = $state<MoneyEventRow[]>([]);
	let moneyLoading = $state(true);
	let moneySeq = 0;

	const KIND_KEY: Record<MoneyEventKind, string> = {
		checked_out: "moneyKind.checkedOut",
		deduction: "moneyKind.deduction",
		bill_deleted: "moneyKind.billDeleted",
		expense_deleted: "moneyKind.expenseDeleted",
		adjustment_added: "moneyKind.adjustmentAdded",
		adjustment_updated: "moneyKind.adjustmentUpdated",
		adjustment_deleted: "moneyKind.adjustmentDeleted",
	};

	async function loadMoneyLog(nextFrom: string, nextTo: string) {
		const seq = ++moneySeq;
		moneyLoading = true;
		try {
			const { data, error } = await listMoneyEvents({ from: nextFrom, to: nextTo });
			if (seq !== moneySeq) return;
			if (error) {
				toast.error($t("finance.moneyLog"), { description: error.message });
				moneyRows = [];
				return;
			}
			moneyRows = data ?? [];
		} finally {
			if (seq === moneySeq) moneyLoading = false;
		}
	}

	$effect(() => {
		void loadMoneyLog(window.from, window.to);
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

	const kindTone = {
		income: "var(--chart-2)",
		expense: "var(--chart-4)",
		adjustment: "var(--chart-3)",
	} as const;
	const signed = (entry: CashflowEntry) =>
		entry.kind === "income"
			? `+${idr(entry.amount)}`
			: entry.kind === "expense"
				? `−${idr(entry.amount)}`
				: `${entry.amount < 0 ? "−" : "+"}${idr(Math.abs(entry.amount))}`;
	const kindLabel = (kind: CashflowEntry["kind"]) =>
		kind === "income" ? "finance.income" : kind === "expense" ? "finance.expense" : "finance.adjustment";

	// ---- balance adjustment dialog ----
	const emptyForm = () => ({ id: "", date: todayIso, amount: "", reason: "" });
	let adjForm = $state(emptyForm());
	let adjDialogOpen = $state(false);
	let adjSubmitting = $state(false);
	let adjError = $state("");
	let deletingAdjustmentId = $state<string | null>(null);

	function openCreateAdjustment() {
		adjForm = emptyForm();
		adjError = "";
		adjDialogOpen = true;
	}

	function openEditAdjustment(entry: CashflowEntry) {
		adjForm = {
			id: entry.id,
			date: entry.date,
			amount: String(entry.amount),
			reason: entry.description,
		};
		adjError = "";
		adjDialogOpen = true;
	}

	async function loadMonthly() {
		const { data, error } = await getMonthlyCashflow("1900-01-01", `${currentMonth}-01`);
		if (error) {
			toast.error($t("finance.errors.loadCashflow"), { description: error.message });
			return;
		}
		rows = (data ?? []) as MonthlyCashflowRow[];
	}

	async function refreshMoney() {
		await Promise.all([
			loadMonthly(),
			loadChart(window.from, window.to),
			loadMoneyLog(window.from, window.to),
			ledger.load(loadEntries),
		]);
	}

	async function saveAdjustment() {
		adjError = "";
		const amount = Number(adjForm.amount);
		if (!adjForm.amount || !Number.isFinite(amount) || amount === 0) {
			adjError = $t("finance.errors.amountRequired");
			return;
		}
		const reason = adjForm.reason.trim();
		if (!reason) {
			adjError = $t("finance.errors.reasonRequired");
			return;
		}
		if (!adjForm.date) {
			adjError = $t("finance.errors.dateRequired");
			return;
		}
		adjSubmitting = true;
		try {
			const payload = { date: adjForm.date, amount, reason };
			const { error } = adjForm.id
				? await updateBalanceAdjustment(adjForm.id, payload)
				: await createBalanceAdjustment(payload);
			if (error) {
				adjError = error.message;
				toast.error($t("finance.errors.save"), { description: error.message });
				return;
			}
			toast.success($t(adjForm.id ? "finance.balanceUpdated" : "finance.balanceCreated"));
			adjDialogOpen = false;
			await refreshMoney();
		} finally {
			adjSubmitting = false;
		}
	}

	async function removeAdjustment(entry: CashflowEntry) {
		deletingAdjustmentId = entry.id;
		const { error } = await deleteBalanceAdjustment(entry.id);
		deletingAdjustmentId = null;
		if (error) {
			toast.error($t("finance.errors.remove"), { description: error.message });
			return;
		}
		toast.success($t("finance.balanceRemoved"));
		await refreshMoney();
	}

	onMount(async () => {
		try {
			// One function call covers every month that has a payment, an expense or
			// an adjustment; empty months are not needed for the lifetime totals.
			await loadMonthly();
		} finally {
			loading = false;
		}
	});
</script>

<svelte:head><title>{$t("finance.title")}</title></svelte:head>

<div class="space-y-6">
	<div>
		<h1 class="text-3xl font-bold tracking-tight">{$t("finance.title")}</h1>
		<p class="text-sm text-muted-foreground">{$t("finance.subtitle")}</p>
	</div>

	{#if loading}
		<div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
			{#each [1, 2, 3, 4, 5] as _, i (i)}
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
				<p class="text-base font-medium">{$t("finance.emptyTitle")}</p>
				<p class="max-w-md text-sm text-muted-foreground">{$t("finance.emptyBody")}</p>
				<div class="mt-2 flex flex-wrap justify-center gap-2">
					{#if isOwner}
						<Button size="sm" onclick={openCreateAdjustment}>
							<Plus class="h-4 w-4" />
							{$t("finance.addBalance")}
						</Button>
					{/if}
					<Button href={resolve("payments")} size="sm">{$t("finance.goPayments")}</Button>
					<Button href={resolve("expenses")} variant="outline" size="sm">{$t("finance.goExpenses")}</Button>
				</div>
			</Card.Content>
		</Card.Root>
	{:else}
		<!-- Lifetime tiles -->
		<div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
			<Card.Root size="sm">
				<Card.Content class="space-y-2">
					<div class="flex items-center gap-2 text-xs font-medium text-muted-foreground">
						<TrendingUp class="h-4 w-4 text-chart-2" />
						{$t("finance.totalIncome")}
					</div>
					<p class="truncate text-2xl font-bold tabular-nums" data-testid="finance-income">{idr(totals.income)}</p>
					<p class="text-xs text-muted-foreground">{$t("finance.allPayments")}</p>
				</Card.Content>
			</Card.Root>

			<Card.Root size="sm">
				<Card.Content class="space-y-2">
					<div class="flex items-center gap-2 text-xs font-medium text-muted-foreground">
						<TrendingDown class="h-4 w-4 text-chart-4" />
						{$t("finance.totalExpenses")}
					</div>
					<p class="truncate text-2xl font-bold tabular-nums" data-testid="finance-expenses">{idr(totals.expenses)}</p>
					<p class="text-xs text-muted-foreground">{$t("finance.allExpenses")}</p>
				</Card.Content>
			</Card.Root>

			<Card.Root size="sm">
				<Card.Content class="space-y-2">
					<div class="flex items-center gap-2 text-xs font-medium text-muted-foreground">
						<Scale class="h-4 w-4 text-chart-1" />
						{$t("finance.net")}
					</div>
					<p class="truncate text-2xl font-bold tabular-nums {netClass}" data-testid="finance-net">{idr(totals.net)}</p>
					<p class="text-xs text-muted-foreground">{$t("finance.incomeMinusExpenses")}</p>
				</Card.Content>
			</Card.Root>

			<Card.Root size="sm">
				<Card.Content class="space-y-2">
					<div class="flex items-center gap-2 text-xs font-medium text-muted-foreground">
						<Wallet class="h-4 w-4 text-chart-3" />
						{$t("finance.balanceTile")}
					</div>
					<p class="truncate text-2xl font-bold tabular-nums {balanceClass}" data-testid="finance-balance">
						{idr(totals.balance)}
					</p>
					<p class="text-xs text-muted-foreground">{$t("finance.balanceTileDesc")}</p>
				</Card.Content>
			</Card.Root>

			<Card.Root size="sm">
				<Card.Content class="space-y-2">
					<div class="flex items-center gap-2 text-xs font-medium text-muted-foreground">
						<CalendarRange class="h-4 w-4 text-chart-3" />
						{$t("finance.monthsWithData")}
					</div>
					<p class="text-2xl font-bold tabular-nums" data-testid="finance-months">{totals.months}</p>
					<p class="text-xs text-muted-foreground">{$t("finance.monthsWithPayment")}</p>
				</Card.Content>
			</Card.Root>
		</div>

		<!-- Balance over the selected range -->
		<Card.Root>
			<Card.Header class="gap-3">
				<div class="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
					<div>
						<Card.Title>{$t("finance.balance")}</Card.Title>
						<Card.Description data-testid="finance-range">{rangeLabel}</Card.Description>
					</div>
					<div class="flex flex-wrap items-center gap-2">
						<Select type="single" value={activeRange} onValueChange={chooseRange} items={RANGE_ITEMS}>
							<SelectTrigger size="sm" class="h-8 w-[9.5rem] bg-background" aria-label={$t("finance.chartRange")}>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{#each RANGE_ITEMS as option (option.value)}
									<SelectItem value={option.value} label={option.label}>{option.label}</SelectItem>
								{/each}
							</SelectContent>
						</Select>
						<DateRangePicker bind:from bind:to bind:open={datePickerOpen} />
						{#if isOwner}
							<Button size="sm" class="h-8" onclick={openCreateAdjustment}>
								<Plus class="h-4 w-4" />
								{$t("finance.addBalance")}
							</Button>
						{/if}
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
						ariaLabel={$t("finance.balanceAria", {
							values: { from: longDay(window.from), to: longDay(window.to) },
						})}
					/>
					<p class="mt-2 text-xs text-muted-foreground">{$t("finance.chartNote")}</p>
				{/if}
			</Card.Content>
		</Card.Root>

		<!-- Income and expense history behind the same range -->
		<Card.Root>
			<Card.Header>
				<Card.Title>{$t("finance.history")}</Card.Title>
				<Card.Description data-testid="finance-history-range">
					{$t("finance.historyRange", { values: { range: rangeLabel } })}
				</Card.Description>
			</Card.Header>
			<Card.Content class="px-0">
				{#if entriesLoading}
					<Table>
						<TableBody>
							{#each [1, 2, 3] as _, i (i)}
								<TableRow>
									<TableCell><Skeleton class="h-4 w-24" /></TableCell>
									<TableCell><Skeleton class="h-4 w-20" /></TableCell>
									<TableCell><Skeleton class="h-4 w-40" /></TableCell>
									<TableCell class="text-right"><Skeleton class="ml-auto h-4 w-24" /></TableCell>
									<TableCell><Skeleton class="ml-auto h-4 w-8" /></TableCell>
								</TableRow>
							{/each}
						</TableBody>
					</Table>
				{:else if entriesTotal === 0}
					<div class="flex h-24 items-center justify-center px-4 text-center text-sm text-muted-foreground">
						{$t("finance.noEntries")}
					</div>
				{:else}
					<Table data-testid="finance-history">
						<TableHeader>
							<TableRow>
								<TableHead class="w-28">{$t("field.date")}</TableHead>
								<TableHead class="w-28">{$t("finance.type")}</TableHead>
								<TableHead>{$t("finance.description")}</TableHead>
								<TableHead class="text-right">{$t("field.amount")}</TableHead>
								<TableHead class={actionsColumnClass(2)}>{$t("field.actions")}</TableHead>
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
											{$t(kindLabel(entry.kind))}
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
											: entry.kind === 'adjustment' && entry.amount < 0
												? 'text-destructive'
												: ''}"
									>
										{signed(entry)}
									</TableCell>
									<TableCell>
										{#if entry.kind === "adjustment" && isOwner}
											<RowActions
												actions={[
													{ label: $t("action.edit"), icon: Pencil, onclick: () => openEditAdjustment(entry) },
													{
														label: $t("action.delete"),
														icon: Trash2,
														tone: "destructive",
														disabled: deletingAdjustmentId === entry.id,
														onclick: () => removeAdjustment(entry),
													},
												]}
											/>
										{/if}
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

	<!-- Why a number moved: the money log of the same range -->
	<Card.Root>
		<Card.Header>
			<Card.Title>{$t("finance.moneyLog")}</Card.Title>
			<Card.Description>
				{$t("finance.moneyLogRange", { values: { range: rangeLabel } })}
			</Card.Description>
		</Card.Header>
		<Card.Content class="px-0">
			{#if moneyLoading}
				<Table>
					<TableBody>
						{#each [1, 2] as _, i (i)}
							<TableRow>
								<TableCell><Skeleton class="h-4 w-24" /></TableCell>
								<TableCell><Skeleton class="h-4 w-24" /></TableCell>
								<TableCell><Skeleton class="h-4 w-40" /></TableCell>
								<TableCell class="text-right"><Skeleton class="ml-auto h-4 w-24" /></TableCell>
							</TableRow>
						{/each}
					</TableBody>
				</Table>
			{:else if moneyRows.length === 0}
				<div class="flex h-24 items-center justify-center px-4 text-center text-sm text-muted-foreground">
					{$t("finance.moneyLogEmpty")}
				</div>
			{:else}
				<Table data-testid="finance-money-log">
					<TableHeader>
						<TableRow>
							<TableHead class="w-28">{$t("field.date")}</TableHead>
							<TableHead class="w-40">{$t("finance.type")}</TableHead>
							<TableHead>{$t("finance.moneyWho")}</TableHead>
							<TableHead class="hidden md:table-cell">{$t("finance.moneyWhy")}</TableHead>
							<TableHead class="text-right">{$t("field.amount")}</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{#each moneyRows as line (line.id)}
							<TableRow>
								<TableCell class="whitespace-nowrap tabular-nums">{line.at}</TableCell>
								<TableCell>
									<Badge variant="outline" class="whitespace-nowrap">{$t(KIND_KEY[line.kind])}</Badge>
								</TableCell>
								<TableCell>
									<p class="truncate font-medium">
										{line.renter_name ?? line.room_name ?? "—"}
									</p>
									<p class="truncate text-xs text-muted-foreground">
										{[line.room_name, line.period].filter(Boolean).join(" · ")}
									</p>
								</TableCell>
								<TableCell class="hidden md:table-cell">
									<p class="truncate text-sm text-muted-foreground" title={line.note ?? ""}>
										{line.note ?? "—"}
									</p>
								</TableCell>
								<TableCell
									class="text-right font-medium whitespace-nowrap tabular-nums {line.amount < 0
										? 'text-destructive'
										: 'text-chart-2'}"
								>
									{line.amount < 0 ? "−" : "+"}{idr(Math.abs(Number(line.amount)))}
								</TableCell>
							</TableRow>
						{/each}
					</TableBody>
				</Table>
				<p class="px-4 pt-2 text-xs text-muted-foreground">
					{$t("finance.moneyLogLimit", { values: { limit: MONEY_LOG_LIMIT } })}
				</p>
			{/if}
		</Card.Content>
	</Card.Root>

	<EntityDialog
		bind:open={adjDialogOpen}
		title={adjForm.id ? $t("finance.editBalance") : $t("finance.addBalance")}
		description={adjForm.id ? $t("finance.editBalanceDescription") : $t("finance.addBalanceDescription")}
		error={adjError}
		submitting={adjSubmitting}
		isEdit={!!adjForm.id}
		size="md"
		layout="form"
		saveLabel={$t("common.saveChanges")}
		createLabel={$t("finance.addBalance")}
		onsubmit={saveAdjustment}
	>
		{#snippet fields()}
			<div class="grid gap-2">
				<Label for="adj-date">{$t("field.date")}</Label>
				<DatePicker id="adj-date" bind:value={adjForm.date} />
			</div>
			<div class="grid gap-2">
				<Label for="adj-amount">{$t("field.amount")}</Label>
				<Input id="adj-amount" type="number" step="0.01" bind:value={adjForm.amount} placeholder="0" />
			</div>
			<div class="grid gap-2">
				<Label for="adj-reason">{$t("finance.reason")}</Label>
				<Input id="adj-reason" bind:value={adjForm.reason} placeholder={$t("finance.reasonPlaceholder")} />
			</div>
		{/snippet}
	</EntityDialog>
</div>
