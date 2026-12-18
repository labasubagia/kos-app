<script lang="ts">
	import { Button } from "$lib/components/ui/button/index.js";
	import { t } from "svelte-i18n";
	import { formatIDR } from "$lib/logic/bills";
	import type { PaymentRow } from "$lib/logic/payments";

	/**
	 * The outcome line of the last payment run. It stays on the page after the
	 * dialog closes, so the owner can print each receipt it wrote.
	 */
	let {
		result,
		onDismiss,
		onPrint,
		onViewPayments = undefined,
	}: {
		result: { renter: string; amount: number; payments: PaymentRow[] };
		onDismiss: () => void;
		onPrint: (payment: PaymentRow) => void;
		onViewPayments?: () => void;
	} = $props();

	const idr = formatIDR;

	// The result line is one sentence assembled from the catalog, so the language
	// switch and the plural form both stay in one place.
	const message = $derived.by(() => {
		let text = $t("payments.recordedFor", {
			values: { renter: result.renter, amount: idr(result.amount) },
		});
		if (result.payments.length > 1) {
			text += $t("payments.recordedAcross", { values: { count: result.payments.length } });
		}
		text += ".";
		if (result.payments.length === 0) text += $t("payments.recordedNoReceipts");
		return text;
	});
</script>

<div
	class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-muted/40 px-4 py-2 text-sm"
	data-testid="payment-result"
>
	<span role="status">
		{message}
	</span>
	<div class="flex flex-wrap items-center gap-2">
		{#if result.payments.length > 0}
			{#each result.payments as p (p.id)}
				<Button size="sm" variant="outline" onclick={() => onPrint(p)}
					>{$t("payments.printReceipt")}
					{#if result.payments.length > 1}· {p.bill_period}{/if}</Button
				>
			{/each}
		{:else if onViewPayments}
			<Button size="sm" variant="outline" onclick={onViewPayments}>{$t("payments.viewPayments")}</Button>
		{/if}
		<button
			type="button"
			class="text-muted-foreground text-xs underline underline-offset-2 hover:text-foreground"
			onclick={onDismiss}
		>
			{$t("payments.dismiss")}
		</button>
	</div>
</div>
