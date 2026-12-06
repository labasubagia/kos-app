<script lang="ts">
	import { formatIDR } from "$lib/logic/bills";
	import { Badge } from "$lib/components/ui/badge";
	import { t } from "svelte-i18n";
	import type { ContractOutstanding } from "$lib/logic/payments";

	/**
	 * Read-only summary of a contract, shown under a contract picker so the
	 * choice can be verified without leaving the dialog.
	 *
	 * `outstanding` is split on purpose: arrears (past due), incoming (inside the
	 * warning window) and the current period's bill are separate lines, so a bill
	 * that is not late yet is never presented as arrears. When the caller has
	 * picked one billing period (`selected`), that period's balance replaces the
	 * whole split — a single figure next to the amount being paid.
	 */
	let {
		contract,
		outstanding = null,
		selected = null,
		notice = "",
		tone = "info",
	}: {
		contract: {
			renter_name: string;
			room_name?: string;
			building_name?: string;
			location_name?: string;
			monthly_rent?: number;
			start_date?: string;
			end_date?: string | null;
		};
		outstanding?: ContractOutstanding | null;
		/** The billing period the dialog is paying, if any. */
		selected?: {
			period: string;
			balance: number;
			due_date?: string;
			due_stage?: "paid" | "upcoming" | "incoming" | "arrears";
		} | null;
		notice?: string;
		tone?: "info" | "warning";
	} = $props();

	const place = $derived(
		[contract.location_name, contract.building_name, contract.room_name].filter(Boolean).join(" – "),
	);
	const stay = $derived([contract.start_date, contract.end_date ?? $t("billing.ongoing")].filter(Boolean).join(" → "));
</script>

<div class="space-y-1.5 rounded-none border bg-muted/40 px-3 py-2.5 text-sm" data-slot="contract-info-card">
	<div class="flex items-baseline justify-between gap-3">
		<span class="font-medium">{contract.renter_name}</span>
		{#if contract.monthly_rent !== undefined}
			<span class="font-mono text-sm"
				>{formatIDR(contract.monthly_rent)}<span class="text-muted-foreground">{$t("billing.perMonth")}</span></span
			>
		{/if}
	</div>
	{#if place}
		<div class="text-muted-foreground truncate">{place}</div>
	{/if}
	{#if stay}
		<div class="text-muted-foreground font-mono text-xs">{stay}</div>
	{/if}
	{#if selected}
		<div class="space-y-1 border-t pt-1.5" data-slot="contract-selected-period">
			<div class="flex items-baseline justify-between gap-3">
				<span class="text-muted-foreground flex items-center gap-1.5 text-xs uppercase tracking-wide">
					{$t("billing.selectedPeriod")} <span class="font-mono tracking-normal normal-case">{selected.period}</span>
					{#if selected.due_stage === "incoming"}
						<Badge variant="secondary" class="h-4 px-1.5 text-[10px] tracking-normal normal-case"
							>{$t("billing.incoming")}</Badge
						>
					{:else if selected.due_stage === "upcoming"}
						<Badge variant="outline" class="h-4 px-1.5 text-[10px] tracking-normal normal-case"
							>{$t("billing.notDueYet")}</Badge
						>
					{/if}
				</span>
				<span class="font-mono text-sm font-semibold">{formatIDR(selected.balance)}</span>
			</div>
			{#if selected.due_date}
				<div class="text-muted-foreground font-mono text-xs">
					{$t("billing.dueOn", { values: { date: selected.due_date } })}
				</div>
			{/if}
		</div>
	{:else if outstanding && outstanding.payable > 0}
		<div class="space-y-1 border-t pt-1.5">
			{#if outstanding.arrears > 0}
				<div class="flex items-baseline justify-between gap-3" data-slot="outstanding-arrears">
					<span class="text-muted-foreground text-xs uppercase tracking-wide">{$t("billing.arrears")}</span>
					<span class="text-destructive font-mono text-sm font-medium">{formatIDR(outstanding.arrears)}</span>
				</div>
			{/if}
			{#if outstanding.incoming > 0}
				<div class="flex items-baseline justify-between gap-3" data-slot="outstanding-incoming">
					<span class="text-muted-foreground text-xs uppercase tracking-wide">{$t("billing.incoming")}</span>
					<span class="font-mono text-sm font-medium">{formatIDR(outstanding.incoming)}</span>
				</div>
			{/if}
			{#if outstanding.current > 0}
				<div class="flex items-baseline justify-between gap-3" data-slot="outstanding-current">
					<span class="text-muted-foreground flex items-center gap-1.5 text-xs uppercase tracking-wide">
						{$t("billing.currentPeriod")}
						{#if outstanding.currentStage === "incoming"}
							<Badge variant="secondary" class="h-4 px-1.5 text-[10px] tracking-normal normal-case"
								>{$t("billing.incoming")}</Badge
							>
						{/if}
					</span>
					<span class="font-mono text-sm font-medium">{formatIDR(outstanding.current)}</span>
				</div>
			{/if}
			{#if outstanding.payable > 0}
				<div class="flex items-baseline justify-between gap-3 border-t pt-1" data-slot="contract-outstanding-total">
					<span class="text-xs font-medium uppercase tracking-wide">{$t("billing.total")}</span>
					<span class="font-mono text-sm font-semibold">{formatIDR(outstanding.payable)}</span>
				</div>
			{/if}
		</div>
	{/if}
	{#if notice}
		<p class={tone === "warning" ? "text-destructive text-xs" : "text-muted-foreground text-xs"}>
			{notice}
		</p>
	{/if}
</div>
