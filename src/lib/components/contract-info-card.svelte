<script lang="ts">
	import { formatIDR } from "$lib/logic/bills";

	/**
	 * Read-only summary of a contract, shown under a contract picker so the
	 * choice can be verified without leaving the dialog.
	 */
	let {
		contract,
		outstanding = null,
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
		outstanding?: number | null;
		notice?: string;
		tone?: "info" | "warning";
	} = $props();

	const place = $derived(
		[contract.location_name, contract.building_name, contract.room_name].filter(Boolean).join(" – ")
	);
	const stay = $derived(
		[contract.start_date, contract.end_date ?? "ongoing"].filter(Boolean).join(" → ")
	);
</script>

<div
	class="space-y-1.5 rounded-none border bg-muted/40 px-3 py-2.5 text-sm"
	data-slot="contract-info-card"
>
	<div class="flex items-baseline justify-between gap-3">
		<span class="font-medium">{contract.renter_name}</span>
		{#if contract.monthly_rent !== undefined}
			<span class="font-mono text-sm">{formatIDR(contract.monthly_rent)}<span class="text-muted-foreground">/mo</span></span>
		{/if}
	</div>
	{#if place}
		<div class="text-muted-foreground truncate">{place}</div>
	{/if}
	{#if stay}
		<div class="text-muted-foreground font-mono text-xs">{stay}</div>
	{/if}
	{#if outstanding !== null}
		<div class="flex items-baseline justify-between gap-3 border-t pt-1.5">
			<span class="text-muted-foreground text-xs uppercase tracking-wide">Outstanding</span>
			<span class="font-mono text-sm font-medium">{formatIDR(outstanding)}</span>
		</div>
	{/if}
	{#if notice}
		<p class={tone === "warning" ? "text-destructive text-xs" : "text-muted-foreground text-xs"}>
			{notice}
		</p>
	{/if}
</div>
