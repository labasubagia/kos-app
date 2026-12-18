<script lang="ts">
	import { Label } from "$lib/components/ui/label/index.js";
	import * as Input from "$lib/components/ui/input";
	import * as Dialog from "$lib/components/ui/dialog";
	import { Button } from "$lib/components/ui/button/index.js";
	import { FieldCombobox } from "$lib/components/ui/combobox/index.js";
	import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "$lib/components/ui/select/index.js";
	import ContractInfoCard from "$lib/components/contract-info-card.svelte";
	import DatePicker from "$lib/components/date-picker.svelte";
	import { toast } from "svelte-sonner";
	import { t } from "svelte-i18n";
	import { formatIDR } from "$lib/logic/bills";
	import { buildRenterChoices, oldestOpenBill, type PayableContract, type PaymentRow } from "$lib/logic/payments";

	/**
	 * Record a payment for one contract.
	 *
	 * `mode: "free"` is the Payments page: the owner picks the renter first, then
	 * the contract when the renter holds more than one.
	 * `mode: "room"` is the Rooms page: the room fixes the renter, so the renter
	 * picker is hidden and the contract picker lists only that room's contracts.
	 *
	 * The dialog makes no data call. The page passes `onRecord`, and the dialog
	 * passes the booked rows back through `onBooked` so the page can show the
	 * result bar and the receipt.
	 */
	let {
		open = $bindable(false),
		contracts,
		mode = "free",
		presetContractId = null,
		defaultDate = "",
		onRecord,
		onBooked = undefined,
	}: {
		open?: boolean;
		contracts: PayableContract[];
		mode?: "free" | "room";
		presetContractId?: string | null;
		defaultDate?: string;
		onRecord: (input: {
			p_contract_id: string;
			p_amount: number;
			p_method: "cash" | "transfer";
			p_date?: string;
			p_notes: string | null;
			p_bill_id: string | null;
		}) => Promise<{ error: string | null; payments: PaymentRow[] }>;
		onBooked?: (result: { renter: string; amount: number; payments: PaymentRow[] }) => void | Promise<void>;
	} = $props();

	const idr = formatIDR;
	const FIFO = "fifo";

	let payRenter = $state("");
	let payContract = $state("");
	let payBillId = $state<string>(FIFO);
	let payAmount = $state<number | null>(null);
	let payMethod = $state<"cash" | "transfer">("cash");
	let payDate = $state("");
	let payNotes = $state("");
	let payBusy = $state(false);
	let allocationOpen = $state(false);
	// A typed amount survives a period change. A different renter or a different
	// contract is a different debt, so the prefill takes over again.
	let payAmountDirty = $state(false);
	let lastPayRenter = "";
	let lastPayContract = "";

	const renterChoices = $derived(buildRenterChoices(contracts, idr));
	const renterContracts = $derived(mode === "room" ? contracts : contracts.filter((c) => c.renter_id === payRenter));
	const paySelected = $derived(
		renterContracts.find((c) => c.id === payContract) ?? (renterContracts.length === 1 ? renterContracts[0] : null),
	);
	const contractItems = $derived(
		renterContracts.map((c) => ({
			value: c.id,
			label:
				mode === "room"
					? `${c.renter_name} · ${c.start_date} → ${c.end_date ?? $t("payments.contractOpen")}`
					: `${c.room_name} · ${c.start_date} → ${c.end_date ?? $t("payments.contractOpen")}`,
			hint: idr(c.outstanding.payable),
		})),
	);
	const payBills = $derived(paySelected?.bills ?? []);
	const payBill = $derived(payBillId === FIFO ? null : (payBills.find((b) => b.id === payBillId) ?? null));
	// What one click should be able to settle: the payable split, never `total`,
	// because a bill that is not owed yet is not part of what the owner is paying.
	const payFull = $derived(paySelected?.outstanding.payable ?? 0);
	// The oldest open bill is the only period a payment may address (#413): money fills
	// the oldest month first, so a later month waits while an earlier bill is open.
	const payOldest = $derived(oldestOpenBill(payBills));
	const payPeriodItems = $derived(
		payOldest === null
			? []
			: [
					{
						value: payOldest.id,
						label: [
							payOldest.period,
							payOldest.due_date ? $t("billing.dueOn", { values: { date: payOldest.due_date } }) : "",
							idr(payOldest.balance),
							$t("payments.oldestOpenHint"),
						]
							.filter(Boolean)
							.join(" · "),
					},
				],
	);
	const payAllocationItems = $derived([{ value: FIFO, label: $t("payments.oldestFirst") }, ...payPeriodItems]);

	// A payment above the chosen period's balance is explained before the RPC is
	// called. Only the chosen period is blocked here: the FIFO default keeps the
	// RPC's own cumulative guard (and its message) as the single source of truth.
	const payBlockedReason = $derived.by(() => {
		if (!payBill) return "";
		const amount = Number(payAmount ?? 0);
		if (!(amount > 0)) return "";
		return amount > payBill.balance
			? $t("payments.amountExceeds", { values: { amount: idr(payBill.balance), period: payBill.period } })
			: "";
	});

	// Reset the form each time the dialog opens: a closed payment dialog must not
	// carry the previous contract or amount into the next one. This effect comes
	// before the prefill effect, so a preset room contract gets its amount in the
	// same flush.
	let wasOpen = false;
	$effect(() => {
		if (open === wasOpen) return;
		wasOpen = open;
		if (!open) return;
		const preset = presetContractId ? contracts.find((c) => c.id === presetContractId) : null;
		const selected = preset ?? (mode === "room" && contracts.length === 1 ? contracts[0] : null);
		payRenter = "";
		payContract = selected?.id ?? "";
		payBillId = FIFO;
		// Set the prefill here, not only in the effect below: a reopened room dialog
		// keeps the same preset contract, so no dependency value changes.
		payAmount = selected && selected.outstanding.payable > 0 ? selected.outstanding.payable : null;
		payMethod = "cash";
		payDate = defaultDate;
		payNotes = "";
		payBusy = false;
		allocationOpen = false;
		payAmountDirty = false;
		lastPayRenter = mode === "room" ? (selected?.id ?? "") : "";
		lastPayContract = selected?.id ?? "";
	});

	$effect(() => {
		const renterKey = mode === "room" ? (paySelected?.id ?? "") : payRenter;
		const contractId = paySelected?.id ?? "";
		const renterChanged = renterKey !== lastPayRenter;
		const contractChanged = contractId !== lastPayContract;
		if (!renterChanged && !contractChanged) return;
		lastPayRenter = renterKey;
		lastPayContract = contractId;
		payBillId = FIFO;
		allocationOpen = false;
		// A new renter or a new room contract always re-prefills; a new contract
		// inside the same renter keeps a typed amount.
		if (renterChanged) payAmountDirty = false;
		if (!payAmountDirty) payAmount = payFull > 0 ? payFull : null;
	});

	async function submitPayment() {
		if (mode === "free" && !payRenter) {
			toast.error($t("payments.errors.selectRenter"));
			return;
		}
		if (!paySelected) {
			toast.error($t("payments.errors.selectContract"));
			return;
		}
		if (!payAmount) {
			toast.error($t("payments.errors.enterAmount"));
			return;
		}
		if (!(Number(payAmount) > 0)) {
			toast.error($t("payments.errors.amountPositive"));
			return;
		}
		if (payBlockedReason) {
			toast.error(payBlockedReason);
			return;
		}
		const paid = Number(payAmount);
		const renterName = paySelected.renter_name;
		payBusy = true;
		const { error, payments } = await onRecord({
			p_contract_id: paySelected.id,
			p_amount: paid,
			p_method: payMethod,
			p_date: payDate || undefined,
			p_notes: payNotes || null,
			p_bill_id: payBill?.id ?? null,
		});
		payBusy = false;
		if (error) {
			toast.error(error);
			return;
		}
		open = false;
		await onBooked?.({ renter: renterName, amount: paid, payments });
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>{$t("payments.record")}</Dialog.Title>
			<Dialog.Description>{$t("payments.recordDescription")}</Dialog.Description>
		</Dialog.Header>
		<div class="grid gap-4 py-4">
			{#if mode === "free"}
				<div class="grid gap-2">
					<Label for="pay-renter">{$t("field.renter")}</Label>
					<FieldCombobox
						id="pay-renter"
						bind:value={payRenter}
						items={renterChoices}
						placeholder={$t("payments.selectRenter")}
						searchPlaceholder={$t("contracts.searchRenters")}
						emptyText={$t("payments.noRenterOutstanding")}
						onchange={() => (payContract = "")}
					/>
				</div>
			{/if}
			{#if renterContracts.length > 1}
				<div class="grid gap-2">
					<Label for="pay-contract">{$t("payments.contract")}</Label>
					<FieldCombobox
						id="pay-contract"
						bind:value={payContract}
						items={contractItems}
						placeholder={$t("payments.selectContract")}
						searchPlaceholder={mode === "room" ? $t("contracts.searchRenters") : $t("contracts.searchRooms")}
						emptyText={$t("payments.noContractOutstanding")}
					/>
					{#if mode === "free"}
						<p class="text-muted-foreground text-xs">
							{$t("payments.renterHolds", { values: { count: renterContracts.length } })}
						</p>
					{/if}
				</div>
			{/if}
			{#if paySelected}
				<ContractInfoCard
					contract={paySelected}
					outstanding={paySelected.outstanding}
					selected={payBill
						? {
								period: payBill.period,
								balance: payBill.balance,
								due_date: payBill.due_date,
								due_stage: payBill.due_stage,
							}
						: null}
				/>
			{/if}
			<details class="rounded-none border" bind:open={allocationOpen}>
				<summary class="cursor-pointer px-3 py-2 text-sm font-medium" data-testid="allocation-toggle">
					{$t("payments.allocation", {
						values: {
							value: payBill
								? $t("payments.periodOnly", { values: { period: payBill.period } })
								: $t("payments.oldestFirstInline"),
						},
					})}
				</summary>
				<div class="grid gap-2 border-t p-3">
					<Label for="pay-allocation">{$t("payments.applyTo")}</Label>
					<Select type="single" bind:value={payBillId} items={payAllocationItems} disabled={!paySelected}>
						<SelectTrigger class="w-full" id="pay-allocation"><SelectValue /></SelectTrigger>
						<SelectContent>
							<SelectItem value={FIFO} label={$t("payments.oldestFirst")}>{$t("payments.oldestFirst")}</SelectItem>
							{#each payPeriodItems as item (item.value)}
								<SelectItem value={item.value} label={item.label}>{item.label}</SelectItem>
							{/each}
						</SelectContent>
					</Select>
					<p class="text-muted-foreground text-xs">
						{#if payBill}
							{#if payBill.due_date}
								{$t("payments.paysPeriodOnlyDue", {
									values: { period: payBill.period, amount: idr(payBill.balance), date: payBill.due_date },
								})}
							{:else}
								{$t("payments.paysPeriodOnly", {
									values: { period: payBill.period, amount: idr(payBill.balance) },
								})}
							{/if}
						{:else}
							{$t("payments.appliedOldestFirst")}
						{/if}
					</p>
				</div>
			</details>
			<div class="grid grid-cols-2 gap-4">
				<div class="grid content-start gap-2">
					<Label for="pay-amount">{$t("payments.amountIdr")}</Label>
					<Input.Root
						id="pay-amount"
						type="number"
						min="0"
						bind:value={payAmount}
						oninput={() => (payAmountDirty = true)}
						placeholder="0"
					/>
					{#if payFull > 0 && Number(payAmount ?? 0) !== payFull}
						<button
							type="button"
							class="justify-self-start text-muted-foreground text-xs underline underline-offset-2 hover:text-foreground"
							data-testid="pay-full"
							onclick={() => {
								payAmount = payFull;
								payAmountDirty = false;
							}}
						>
							{$t("payments.useFull", { values: { amount: idr(payFull) } })}
						</button>
					{/if}
				</div>
				<div class="grid content-start gap-2">
					<Label for="pay-method">{$t("payments.method")}</Label>
					<Select
						type="single"
						bind:value={payMethod}
						items={[
							{ value: "cash", label: $t("status.method.cash") },
							{ value: "transfer", label: $t("status.method.transfer") },
						]}
					>
						<SelectTrigger id="pay-method" class="w-full"><SelectValue /></SelectTrigger>
						<SelectContent>
							<SelectItem value="cash" label={$t("status.method.cash")}>{$t("status.method.cash")}</SelectItem>
							<SelectItem value="transfer" label={$t("status.method.transfer")}
								>{$t("status.method.transfer")}</SelectItem
							>
						</SelectContent>
					</Select>
				</div>
			</div>
			<div class="grid grid-cols-2 gap-4">
				<div class="grid content-start gap-2">
					<Label for="pay-date">{$t("field.date")}</Label>
					<DatePicker id="pay-date" bind:value={payDate} placeholder={$t("payments.selectPaymentDate")} />
				</div>
				<div class="grid content-start gap-2">
					<Label for="pay-notes">{$t("payments.notesOptional")}</Label>
					<Input.Root id="pay-notes" type="text" bind:value={payNotes} />
				</div>
			</div>
			{#if payBlockedReason}
				<p class="text-destructive text-sm" data-slot="payment-blocked">{payBlockedReason}</p>
			{/if}
		</div>
		<Dialog.Footer>
			<Button variant="outline" onclick={() => (open = false)}>{$t("common.cancel")}</Button>
			<Button onclick={submitPayment} disabled={payBusy || !!payBlockedReason}>
				{payBusy ? $t("common.saving") : $t("payments.record")}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
