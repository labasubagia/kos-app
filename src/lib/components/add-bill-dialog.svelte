<script lang="ts">
	import { Label } from "$lib/components/ui/label/index.js";
	import * as Dialog from "$lib/components/ui/dialog";
	import { Button } from "$lib/components/ui/button/index.js";
	import { FieldCombobox } from "$lib/components/ui/combobox/index.js";
	import MonthFilter from "$lib/components/month-filter.svelte";
	import ContractInfoCard from "$lib/components/contract-info-card.svelte";
	import { toast } from "svelte-sonner";
	import { t } from "svelte-i18n";
	import { isWithinStayWindow, type BillableContract } from "$lib/logic/bills";
	import { businessToday } from "$lib/stores/auth.svelte";

	/**
	 * Create one bill for one contract.
	 *
	 * The Bills page lets the owner pick the period and the contract. The Rooms
	 * page passes `presetContractId`, so the period is the only input and the
	 * contract card states which room the bill belongs to.
	 *
	 * The dialog makes no data call. The page passes `onCheckBilled` and
	 * `onAddBill`, and refreshes its lists through `onAdded`.
	 */
	let {
		open = $bindable(false),
		contracts,
		presetContractId = null,
		initialPeriod = "",
		onCheckBilled,
		onAddBill,
		onAdded = undefined,
	}: {
		open?: boolean;
		contracts: BillableContract[];
		presetContractId?: string | null;
		initialPeriod?: string;
		onCheckBilled: (period: string) => Promise<{ ids: string[]; error?: string }>;
		onAddBill: (period: string, contractId: string) => Promise<{ error: string | null }>;
		onAdded?: (period: string) => void | Promise<void>;
	} = $props();

	let addContract = $state("");
	let addPeriod = $state("");
	let billedContractIds = $state<string[]>([]);
	let addBusy = $state(false);
	let billedSeq = 0;

	const addContractItems = $derived(
		contracts.map((c) => ({
			value: c.id,
			label: c.renter_name,
			hint: c.room_name,
		})),
	);
	const addSelected = $derived(contracts.find((c) => c.id === addContract) ?? null);

	// Why the chosen contract cannot be billed for the chosen period, if it can't.
	const addBlockedReason = $derived.by(() => {
		if (!addSelected) return "";
		if (!isWithinStayWindow(addPeriod, addSelected.start_date, addSelected.end_date)) {
			return $t("bills.blockedOutsideStay", {
				values: { renter: addSelected.renter_name, period: addPeriod },
			});
		}
		if (billedContractIds.includes(addSelected.id)) {
			return $t("bills.blockedAlreadyBilled", { values: { period: addPeriod } });
		}
		return "";
	});

	// Only the newest period's response may set the list, so flipping the month
	// quickly cannot leave a stale "already billed" warning behind.
	async function loadBilledContracts(period: string) {
		const seq = ++billedSeq;
		if (!period) {
			billedContractIds = [];
			return;
		}
		const { ids, error } = await onCheckBilled(period);
		if (seq !== billedSeq) return;
		if (error) {
			// The RPC still refuses duplicates; the card just cannot warn first.
			toast.error($t("bills.errors.checkExisting"), { description: error });
			billedContractIds = [];
			return;
		}
		billedContractIds = ids;
	}

	function changeAddPeriod(period: string) {
		addPeriod = period;
		void loadBilledContracts(period);
	}

	let wasOpen = false;
	$effect(() => {
		if (open === wasOpen) return;
		wasOpen = open;
		if (!open) return;
		addContract = presetContractId ?? "";
		addPeriod = initialPeriod || ($businessToday ?? "").slice(0, 7);
		billedContractIds = [];
		addBusy = false;
		void loadBilledContracts(addPeriod);
	});

	async function submitAddBill() {
		if (!addContract) {
			toast.error($t("bills.errors.selectContract"));
			return;
		}
		if (addBlockedReason) {
			toast.error(addBlockedReason);
			return;
		}
		addBusy = true;
		const { error } = await onAddBill(addPeriod, addContract);
		addBusy = false;
		if (error) {
			toast.error(error);
			return;
		}
		toast.success($t("bills.addedFor", { values: { period: addPeriod } }));
		open = false;
		await onAdded?.(addPeriod);
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>{$t("bills.addBill")}</Dialog.Title>
			<Dialog.Description>{$t("bills.addBillDescription")}</Dialog.Description>
		</Dialog.Header>
		<div class="grid gap-4">
			<div class="grid gap-2">
				<Label for="bill-period">{$t("field.period")}</Label>
				<MonthFilter id="bill-period" value={addPeriod} allowAll={false} onchange={changeAddPeriod} class="w-full" />
			</div>
			{#if !presetContractId}
				<div class="grid gap-2">
					<Label for="bill-contract">{$t("bills.contract")}</Label>
					<FieldCombobox
						id="bill-contract"
						bind:value={addContract}
						items={addContractItems}
						placeholder={$t("contracts.selectRenter")}
						searchPlaceholder={$t("contracts.searchRenters")}
						emptyText={$t("bills.noActiveContract")}
					/>
				</div>
			{/if}
			{#if addSelected}
				<ContractInfoCard contract={addSelected} notice={addBlockedReason} tone="warning" />
			{/if}
		</div>
		<Dialog.Footer>
			<Button variant="outline" onclick={() => (open = false)}>{$t("common.cancel")}</Button>
			<Button onclick={submitAddBill} disabled={addBusy || !addContract || !!addBlockedReason}>
				{addBusy ? $t("bills.adding") : $t("bills.addBill")}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
