<script lang="ts">
	import type { Snippet } from "svelte";
	import * as Dialog from "$lib/components/ui/dialog";
	import { Button } from "$lib/components/ui/button/index.js";
	import { t } from "svelte-i18n";

	interface DetailField {
		label: string;
		value?: string | number | null;
		// Numbers and IDs read better in a monospace cell.
		mono?: boolean;
		// Long values (notes, addresses) take the full width of the grid.
		full?: boolean;
	}

	let {
		open = $bindable(false),
		onOpenChange,
		title,
		description = "",
		fields = [],
		footer,
	}: {
		open: boolean;
		onOpenChange?: (open: boolean) => void;
		title?: string;
		description?: string;
		fields?: DetailField[];
		footer?: Snippet;
	} = $props();

	// An empty value reads as a dash instead of collapsing the row's label.
	const shown = (value: DetailField["value"]) =>
		value === null || value === undefined || value === "" ? "—" : String(value);
</script>

<Dialog.Root bind:open {onOpenChange}>
	<Dialog.Content class="sm:max-w-lg">
		<Dialog.Header>
			<Dialog.Title>{title ?? $t("common.details")}</Dialog.Title>
			{#if description}
				<Dialog.Description>{description}</Dialog.Description>
			{/if}
		</Dialog.Header>

		<div class="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
			{#each fields as field (field.label)}
				<div class={field.full ? "sm:col-span-2" : ""}>
					<div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
						{field.label}
					</div>
					<div class="break-words" class:font-mono={field.mono}>{shown(field.value)}</div>
				</div>
			{/each}
		</div>

		<Dialog.Footer>
			<Button variant="outline" onclick={() => (open = false)}>{$t("common.close")}</Button>
			{#if footer}
				{@render footer()}
			{/if}
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
