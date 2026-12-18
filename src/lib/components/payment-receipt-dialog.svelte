<script lang="ts">
	import { Printer } from "@lucide/svelte";
	import { Separator } from "$lib/components/ui/separator";
	import * as Dialog from "$lib/components/ui/dialog";
	import { Button } from "$lib/components/ui/button/index.js";
	import { t } from "svelte-i18n";
	import { tenant } from "$lib/stores/auth.svelte";
	import { formatIDR } from "$lib/logic/bills";
	import type { PaymentRow } from "$lib/logic/payments";

	/** The printable receipt of one booked payment row. */
	let { payment = null, onClose }: { payment?: PaymentRow | null; onClose: () => void } = $props();
	const idr = formatIDR;
</script>

<Dialog.Root
	open={payment !== null}
	onOpenChange={(o) => {
		if (!o) onClose();
	}}
>
	<Dialog.Content class="sm:max-w-sm">
		<Dialog.Header>
			<Dialog.Title>{$t("payments.receiptTitle")}</Dialog.Title>
		</Dialog.Header>
		{#if payment}
			<div class="space-y-3 py-2 text-sm">
				<div class="text-center">
					<div class="text-lg font-bold">{$tenant?.tenantName ?? $t("payments.receiptFallback")}</div>
					<div class="text-muted-foreground">{$t("payments.receiptTitle")}</div>
				</div>
				<Separator />
				<div class="flex justify-between">
					<span class="text-muted-foreground">{$t("payments.receiptNumber")}</span><span class="font-mono"
						>{payment.id.slice(-6).toUpperCase()}</span
					>
				</div>
				<div class="flex justify-between">
					<span class="text-muted-foreground">{$t("field.renter")}</span><span>{payment.renter_name}</span>
				</div>
				<div class="flex justify-between">
					<span class="text-muted-foreground">{$t("field.room")}</span><span>{payment.room_name}</span>
				</div>
				<div class="flex justify-between">
					<span class="text-muted-foreground">{$t("field.period")}</span><span class="font-mono"
						>{payment.bill_period}</span
					>
				</div>
				<div class="flex justify-between">
					<span class="text-muted-foreground">{$t("field.date")}</span><span>{payment.date}</span>
				</div>
				<div class="flex justify-between">
					<span class="text-muted-foreground">{$t("payments.method")}</span><span
						>{$t(`status.method.${payment.method}`)}</span
					>
				</div>
				<div class="flex justify-between border-t pt-2 text-base font-semibold">
					<span>{$t("field.amount")}</span><span>{idr(payment.amount)}</span>
				</div>
			</div>
		{/if}
		<Dialog.Footer>
			<Button variant="outline" onclick={onClose}>{$t("common.close")}</Button>
			<Button onclick={() => window.print()}><Printer class="h-4 w-4" /> {$t("payments.print")}</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
