<script lang="ts">
	import * as Dialog from "$lib/components/ui/dialog";
	import * as Tabs from "$lib/components/ui/tabs";
	import * as Table from "$lib/components/ui/table";
	import { Badge } from "$lib/components/ui/badge/index.js";
	import { Button } from "$lib/components/ui/button/index.js";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import { toast } from "svelte-sonner";
	import { t, locale } from "svelte-i18n";
	import { Pencil } from "@lucide/svelte";
	import { getRenterDetail, type RenterDetail } from "$lib/db";
	import { formatIDR, periodLabel } from "$lib/logic/bills";
	import { splitRenterBills } from "$lib/logic/renters";

	/** The list row: enough to title the dialog before the details arrive. */
	interface RenterRow {
		id: string;
		name: string;
		phone: string;
		email: string | null;
		nik: string | null;
		notes: string | null;
	}

	let {
		renter = null,
		onClose,
		onEdit,
	}: {
		renter: RenterRow | null;
		onClose: () => void;
		/** Opens the edit form; provided so the Info tab can offer it too. */
		onEdit?: (renter: RenterRow) => void;
	} = $props();

	let tab = $state("summary");
	let detail = $state<RenterDetail | null>(null);
	let loading = $state(false);

	// One read per opened dialog, and only the newest may write: switching
	// renters quickly can finish the first request last.
	let seq = 0;
	$effect(() => {
		const id = renter?.id ?? null;
		if (!id) {
			detail = null;
			loading = false;
			return;
		}
		const mine = ++seq;
		tab = "summary";
		detail = null;
		loading = true;
		void (async () => {
			const { data, error } = await getRenterDetail(id);
			if (mine !== seq) return;
			loading = false;
			if (error) {
				toast.error($t("renters.detail.loadFailed"), { description: error.message });
				return;
			}
			detail = data;
		})();
	});

	const split = $derived(splitRenterBills(detail?.bills ?? [], detail?.current_period ?? ""));
	// A past-due bill of this month lives in the Arrears tab, so the Current tab
	// must say where it went instead of looking empty.
	const currentIsLate = $derived(
		detail
			? detail.bills.some(
					(b) => b.period === detail?.current_period && b.due_stage === "arrears" && Number(b.balance) > 0,
				)
			: false,
	);

	const shown = (value: string | number | null | undefined) =>
		value === null || value === undefined || value === "" ? "—" : String(value);

	const contractFields = $derived(
		detail?.contract_id
			? [
					{ label: $t("field.room"), value: detail.room_name },
					{ label: $t("field.building"), value: detail.building_name },
					{ label: $t("field.location"), value: detail.location_name },
					{
						label: $t("field.monthlyRent"),
						value: detail.monthly_rent === null ? null : formatIDR(detail.monthly_rent),
					},
					{ label: $t("field.deposit"), value: detail.deposit === null ? null : formatIDR(detail.deposit) },
					{
						label: $t("field.dueDay"),
						value: detail.due_day === null ? null : $t("field.dayOfMonth", { values: { day: detail.due_day } }),
					},
					{ label: $t("field.start"), value: detail.start_date },
					{ label: $t("field.end"), value: detail.end_date ?? $t("field.openEnded") },
				]
			: [],
	);

	const infoFields = $derived([
		{ label: $t("field.name"), value: detail?.name ?? renter?.name },
		{ label: $t("field.phone"), value: detail?.phone ?? renter?.phone },
		{ label: $t("field.email"), value: detail?.email ?? renter?.email },
		{ label: $t("field.nik"), value: detail?.nik ?? renter?.nik },
		{ label: $t("field.notes"), value: detail?.notes ?? renter?.notes, full: true },
		{ label: $t("field.renterId"), value: detail?.id ?? renter?.id, mono: true, full: true },
	]);

	// A bill's badge: the warning window is the one stage a reader must not miss,
	// so it is the only coloured one; everything else is plain status text.
	const stageBadge = (bill: { status: string; due_stage: string }) =>
		bill.due_stage === "incoming" ? $t("status.due.incoming") : $t(`status.bill.${bill.status}`);

	const periodText = (period: string) => periodLabel(period, $locale, $t("common.allMonths"));
</script>

<Dialog.Root
	open={renter !== null}
	onOpenChange={(open) => {
		if (!open) onClose();
	}}
>
	<!-- `[&>*]:min-w-0`: a grid item defaults to min-width:auto, so the bill tables
	     would widen the column past the dialog on a phone instead of scrolling. -->
	<Dialog.Content class="sm:max-w-2xl [&>*]:min-w-0">
		<Dialog.Header>
			<Dialog.Title>{renter?.name ?? $t("field.renter")}</Dialog.Title>
			<Dialog.Description>{$t("renters.detail.description")}</Dialog.Description>
		</Dialog.Header>

		<Tabs.Root bind:value={tab}>
			<!-- Compact triggers: four labels plus the arrears count overflow a phone's
			     dialog width at the stock size, and a tab bar that scrolls hides the
			     last tab. `min-w-0` lets each one shrink to an equal quarter. -->
			<Tabs.List class="w-full">
				<Tabs.Trigger value="summary" class="min-w-0 px-1 text-xs sm:px-2 sm:text-sm"
					>{$t("renters.detail.tabSummary")}</Tabs.Trigger
				>
				<Tabs.Trigger value="info" class="min-w-0 px-1 text-xs sm:px-2 sm:text-sm"
					>{$t("renters.detail.tabInfo")}</Tabs.Trigger
				>
				<Tabs.Trigger value="arrears" class="min-w-0 px-1 text-xs sm:px-2 sm:text-sm">
					{$t("billing.arrears")}
					{#if detail && detail.arrears_count > 0}
						<Badge variant="destructive" class="h-4 min-w-4 px-1 text-[10px] leading-none tabular-nums"
							>{detail.arrears_count}</Badge
						>
					{/if}
				</Tabs.Trigger>
				<Tabs.Trigger value="payment" class="min-w-0 px-1 text-xs sm:px-2 sm:text-sm"
					>{$t("field.payment")}</Tabs.Trigger
				>
			</Tabs.List>

			<Tabs.Content value="summary" class="pt-2">
				{#if loading}
					<div class="space-y-3" aria-busy="true">
						<div class="grid gap-x-6 gap-y-3 sm:grid-cols-2">
							{#each [1, 2, 3, 4] as _}
								<div class="space-y-1">
									<Skeleton class="h-3 w-16" />
									<Skeleton class="h-4 w-24" />
								</div>
							{/each}
						</div>
						<div class="grid grid-cols-3 gap-2">
							{#each [1, 2, 3] as _}
								<Skeleton class="h-14 w-full" />
							{/each}
						</div>
					</div>
				{:else if !detail}
					<p class="py-6 text-center text-sm text-muted-foreground">{$t("renters.detail.notFound")}</p>
				{:else}
					<div class="space-y-3">
						{#if contractFields.length > 0}
							<div class="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
								{#each contractFields as field (field.label)}
									<div>
										<div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
											{field.label}
										</div>
										<div class="break-words tabular-nums">{shown(field.value)}</div>
									</div>
								{/each}
							</div>
						{:else}
							<p class="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
								{$t("renters.detail.noContract")}
							</p>
						{/if}

						<!-- One strip with dividers instead of three separate cards: at phone
						     width the odd third card was left hanging on its own row. -->
						<div class="grid divide-y rounded-md border text-sm sm:grid-cols-3 sm:divide-x sm:divide-y-0">
							<div class="px-3 py-2">
								<p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
									{$t("billing.arrears")}{detail.arrears_count > 0
										? ` · ${$t("field.billCount", { values: { count: detail.arrears_count } })}`
										: ""}
								</p>
								<p
									class="text-base font-semibold tabular-nums"
									class:text-destructive={detail.arrears_total > 0}
									data-testid="detail-arrears-total"
								>
									{formatIDR(detail.arrears_total)}
								</p>
							</div>
							<div class="px-3 py-2">
								<p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
									{$t("field.payment")}
								</p>
								<p class="text-base font-semibold tabular-nums">{formatIDR(detail.current_total)}</p>
							</div>
							<div class="px-3 py-2">
								<p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
									{$t("field.lastPayment")}
								</p>
								<p class="text-base font-semibold tabular-nums">{shown(detail.last_payment_date)}</p>
							</div>
						</div>
					</div>
				{/if}
			</Tabs.Content>

			<Tabs.Content value="info" class="pt-2">
				<div class="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
					{#each infoFields as field (field.label)}
						<div class={field.full ? "sm:col-span-2" : ""}>
							<div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
								{field.label}
							</div>
							<div class="break-words" class:font-mono={field.mono}>{shown(field.value)}</div>
						</div>
					{/each}
				</div>
				{#if onEdit && renter}
					<div class="mt-3">
						<Button variant="outline" size="sm" onclick={() => onEdit(renter)}>
							<Pencil class="h-4 w-4" />
							{$t("renters.edit")}
						</Button>
					</div>
				{/if}
			</Tabs.Content>

			<Tabs.Content value="arrears" class="pt-2">
				{#if loading}
					<div class="space-y-2" aria-busy="true">
						{#each [1, 2, 3] as _}
							<Skeleton class="h-6 w-full" />
						{/each}
					</div>
				{:else if split.arrears.length === 0}
					<div
						class="flex h-24 flex-col items-center justify-center gap-0.5 rounded-md border border-dashed text-sm text-muted-foreground"
						data-testid="detail-arrears-empty"
					>
						<p class="font-medium text-foreground">{$t("renters.detail.noArrears")}</p>
						<p class="text-xs">{$t("renters.detail.allSettled")}</p>
					</div>
				{:else}
					<!-- Bounded height with a pinned header: a renter years behind cannot push
					     the dialog past the viewport, and the columns keep their labels. -->
					<div class="soft-scrollbar max-h-64 overflow-auto [&>[data-slot=table-container]]:overflow-visible">
						<Table.Root data-testid="detail-arrears-table">
							<Table.Header class="sticky top-0 z-10 bg-popover">
								<Table.Row>
									<Table.Head class="h-9">{$t("field.period")}</Table.Head>
									<Table.Head class="h-9">{$t("field.due")}</Table.Head>
									<Table.Head class="h-9 text-right">{$t("field.amount")}</Table.Head>
									<Table.Head class="h-9 text-right">{$t("field.paid")}</Table.Head>
									<Table.Head class="h-9 text-right">{$t("field.balance")}</Table.Head>
								</Table.Row>
							</Table.Header>
							<Table.Body>
								{#each split.arrears as bill (bill.id)}
									<Table.Row>
										<Table.Cell class="whitespace-nowrap font-mono tabular-nums">{bill.period}</Table.Cell>
										<Table.Cell class="whitespace-nowrap tabular-nums">{bill.due_date}</Table.Cell>
										<Table.Cell class="whitespace-nowrap text-right tabular-nums">{formatIDR(bill.amount)}</Table.Cell>
										<Table.Cell class="whitespace-nowrap text-right tabular-nums text-muted-foreground"
											>{formatIDR(bill.paid)}</Table.Cell
										>
										<Table.Cell class="whitespace-nowrap text-right font-medium tabular-nums"
											>{formatIDR(bill.balance)}</Table.Cell
										>
									</Table.Row>
								{/each}
							</Table.Body>
							<!-- The total is the server's arrears figure, so it cannot drift from
							     the column the dialog was opened from, and it sits under Balance
							     instead of floating in its own bar. -->
							<Table.Footer>
								<Table.Row class="border-t">
									<Table.Cell colspan={3} class="text-xs text-muted-foreground">
										{$t("field.billCount", { values: { count: split.arrears.length } })}
									</Table.Cell>
									<Table.Cell class="text-right text-xs font-medium text-muted-foreground"
										>{$t("billing.total")}</Table.Cell
									>
									<Table.Cell class="text-right font-semibold tabular-nums text-destructive"
										>{formatIDR(detail?.arrears_total ?? 0)}</Table.Cell
									>
								</Table.Row>
							</Table.Footer>
						</Table.Root>
					</div>
				{/if}
			</Tabs.Content>

			<Tabs.Content value="payment" class="pt-2">
				{#if loading}
					<div class="space-y-2" aria-busy="true">
						{#each [1, 2] as _}
							<Skeleton class="h-6 w-full" />
						{/each}
					</div>
				{:else if !detail}
					<p class="py-6 text-center text-sm text-muted-foreground">{$t("renters.detail.notFound")}</p>
				{:else if split.current.length === 0}
					<div
						class="flex h-24 flex-col items-center justify-center gap-0.5 rounded-md border border-dashed text-sm text-muted-foreground"
					>
						<p class="font-medium text-foreground" data-testid="detail-payment-empty">
							{$t("renters.detail.noBillFor", { values: { period: periodText(detail.current_period) } })}
						</p>
						<p class="text-xs">
							{currentIsLate ? $t("renters.detail.pastDue") : $t("renters.detail.nothingGenerated")}
						</p>
					</div>
				{:else}
					<div class="flex flex-wrap items-baseline justify-between gap-x-3 pb-1">
						<p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
							{periodText(detail.current_period)}
						</p>
						<p class="text-xs text-muted-foreground">
							{$t("field.balance")}
							<span class="text-sm font-semibold text-foreground tabular-nums">{formatIDR(detail.current_total)}</span>
						</p>
					</div>
					<Table.Root data-testid="detail-payment-table">
						<Table.Header>
							<Table.Row>
								<Table.Head class="h-9">{$t("field.period")}</Table.Head>
								<Table.Head class="h-9">{$t("field.due")}</Table.Head>
								<Table.Head class="h-9 text-right">{$t("field.amount")}</Table.Head>
								<Table.Head class="h-9 text-right">{$t("field.paid")}</Table.Head>
								<Table.Head class="h-9 text-right">{$t("field.balance")}</Table.Head>
								<Table.Head class="h-9 text-right">{$t("field.status")}</Table.Head>
							</Table.Row>
						</Table.Header>
						<Table.Body>
							{#each split.current as bill (bill.id)}
								<Table.Row>
									<Table.Cell class="whitespace-nowrap font-mono tabular-nums">{bill.period}</Table.Cell>
									<Table.Cell class="whitespace-nowrap tabular-nums">{bill.due_date}</Table.Cell>
									<Table.Cell class="whitespace-nowrap text-right tabular-nums">{formatIDR(bill.amount)}</Table.Cell>
									<Table.Cell class="whitespace-nowrap text-right tabular-nums text-muted-foreground"
										>{formatIDR(bill.paid)}</Table.Cell
									>
									<Table.Cell class="whitespace-nowrap text-right font-medium tabular-nums"
										>{formatIDR(bill.balance)}</Table.Cell
									>
									<Table.Cell class="text-right">
										<Badge variant={bill.due_stage === "incoming" ? "secondary" : "outline"} class="capitalize"
											>{stageBadge(bill)}</Badge
										>
									</Table.Cell>
								</Table.Row>
							{/each}
						</Table.Body>
					</Table.Root>
				{/if}
			</Tabs.Content>
		</Tabs.Root>

		<Dialog.Footer>
			<Button variant="outline" onclick={onClose}>{$t("common.close")}</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
