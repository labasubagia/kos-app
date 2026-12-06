<script lang="ts">
	import { tick } from "svelte";
	import { ChevronsUpDown } from "@lucide/svelte";
	import { cn } from "$lib/utils.js";
	import * as Popover from "$lib/components/ui/popover/index.js";
	import * as Command from "$lib/components/ui/command/index.js";

	/**
	 * Single-select filter control with a searchable dropdown, meant to live
	 * inside a popup (page filter menu). The first item is normally the
	 * "All ..." option, whose value is "".
	 */
	let {
		value = $bindable(""),
		items = [],
		placeholder = "Select...",
		class: className = "",
		disabled = false,
		id = undefined,
	}: {
		value?: string;
		items?: { value: string; label: string }[];
		placeholder?: string;
		class?: string;
		disabled?: boolean;
		id?: string;
	} = $props();

	let open = $state(false);
	let triggerRef = $state<HTMLButtonElement | null>(null);

	const selectedLabel = $derived(items.find((i) => i.value === value)?.label ?? placeholder);

	function select(next: string) {
		value = next;
		open = false;
		tick().then(() => triggerRef?.focus());
	}
</script>

<Popover.Root bind:open>
	<Popover.Trigger bind:ref={triggerRef} {disabled} {id}>
		{#snippet child({ props })}
			<button
				{...props}
				type="button"
				role="combobox"
				aria-expanded={open}
				class={cn(
					"flex h-10 w-full items-center justify-between gap-2 border border-input bg-transparent px-3 text-sm transition-colors outline-none hover:bg-muted/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50",
					className,
				)}
			>
				<span class="truncate">{selectedLabel}</span>
				<ChevronsUpDown class="size-4 shrink-0 opacity-50" />
			</button>
		{/snippet}
	</Popover.Trigger>
	<Popover.Content class="w-[var(--bits-floating-anchor-width)] p-0" align="start">
		<Command.Root>
			<Command.Input placeholder="Search..." />
			<Command.List>
				<Command.Empty>No results found.</Command.Empty>
				<Command.Group>
					{#each items as item (item.value)}
						<Command.Item value={item.label} data-checked={value === item.value} onSelect={() => select(item.value)}>
							{item.label}
						</Command.Item>
					{/each}
				</Command.Group>
			</Command.List>
		</Command.Root>
	</Popover.Content>
</Popover.Root>
