<script lang="ts" module>
	/** A contract the dialog can close: the fields the check-out reads and shows. */
	export type CheckoutTarget = {
		id: string;
		renter_name: string;
		room_name: string;
		deposit: number;
		start_date: string;
		end_date: string | null;
	};
</script>

<script lang="ts">
	import { checkOutContract } from "$lib/db";
	import * as Dialog from "$lib/components/ui/dialog";
	import * as Input from "$lib/components/ui/input";
	import { Label } from "$lib/components/ui/label/index.js";
	import { Button } from "$lib/components/ui/button/index.js";
	import DatePicker from "$lib/components/date-picker.svelte";
	import { toast } from "svelte-sonner";
	import { t } from "svelte-i18n";
	import { depositRefund, defaultLeavingDay } from "$lib/logic/contracts";
	import { formatIDR } from "$lib/logic/bills";
	import { businessToday } from "$lib/stores/auth.svelte";

	// One dialog for two pages: the Contracts list and the dashboard row that passed
	// its end date (#391). A copied dialog would drift from the rule (#390) that
	// decides which day the stay ends.
	let {
		open = $bindable(false),
		contract = null,
		onClosed,
	}: {
		open?: boolean;
		contract?: CheckoutTarget | null;
		onClosed?: () => void | Promise<void>;
	} = $props();

	let deductions = $state<number | null>(null);
	let leaving = $state("");
	/** The owner's reason for the deduction. It goes into the money log line (#393). */
	let note = $state("");
	let busy = $state(false);

	// Reset each time the dialog opens, so a second close never inherits the values
	// of the first one.
	$effect(() => {
		if (!open) return;
		deductions = null;
		note = "";
		leaving = defaultLeavingDay(contract?.end_date ?? null, $businessToday ?? "");
	});

	const idr = formatIDR;

	async function submit() {
		if (!contract) return;
		busy = true;
		const { data, error } = await checkOutContract({
			p_contract_id: contract.id,
			p_deductions: Number(deductions ?? 0),
			p_leaving_day: leaving || null,
			p_note: note.trim() || null,
		});
		busy = false;
		if (error) {
			toast.error(error.message);
			return;
		}
		toast.success($t("contracts.checkedOut", { values: { amount: idr(Number(data)) } }));
		open = false;
		await onClosed?.();
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>{$t("contracts.checkoutTitle")}</Dialog.Title>
			<Dialog.Description>{$t("contracts.checkoutDescription")}</Dialog.Description>
		</Dialog.Header>
		{#if contract}
			<div class="space-y-2 py-4 text-sm">
				<div class="flex justify-between">
					<span class="text-muted-foreground">{$t("field.deposit")}</span><span>{idr(contract.deposit)}</span>
				</div>
				<div class="flex justify-between">
					<span class="text-muted-foreground">{$t("contracts.estimateRefund")}</span><span
						>{idr(depositRefund(contract.deposit, 0, 0))}</span
					>
				</div>
				<div class="grid gap-2 pt-2">
					<Label for="co-leaving">{$t("contracts.leavingDay")}</Label>
					<DatePicker id="co-leaving" bind:value={leaving} placeholder={$t("contracts.leavingDay")} />
					<p class="text-xs text-muted-foreground">{$t("contracts.leavingDayHelp")}</p>
				</div>
				<div class="grid gap-2 pt-2">
					<Label for="co-deductions">{$t("contracts.deductions")}</Label>
					<Input.Root id="co-deductions" type="number" min="0" bind:value={deductions} placeholder="0" />
				</div>
				<div class="grid gap-2 pt-2">
					<Label for="co-note">{$t("contracts.settlementNote")}</Label>
					<Input.Root id="co-note" bind:value={note} placeholder={$t("contracts.settlementNotePlaceholder")} />
					<p class="text-xs text-muted-foreground">{$t("contracts.settlementNoteHelp")}</p>
				</div>
			</div>
		{/if}
		<Dialog.Footer>
			<Button variant="outline" onclick={() => (open = false)}>{$t("common.cancel")}</Button>
			<Button variant="destructive" onclick={submit} disabled={busy}
				>{busy ? $t("common.saving") : $t("contracts.checkOut")}</Button
			>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
