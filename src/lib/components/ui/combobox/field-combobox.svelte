<script lang="ts">
	import { tick } from "svelte";
	import { ChevronsUpDown } from "@lucide/svelte";
	import { cn } from "$lib/utils.js";
	import * as Popover from "$lib/components/ui/popover/index.js";
	import * as Command from "$lib/components/ui/command/index.js";

	/**
	 * Searchable single-select used as a form field inside dialogs. Styled like
	 * `Input` so it lines up with the other fields. Options may carry a muted
	 * `hint` shown after the label (e.g. the room of a contract).
	 */
	let {
		id = "",
		value = $bindable(""),
		items = [],
		placeholder = "Select...",
		searchPlaceholder = "Search...",
		emptyText = "No results found.",
		class: className = "",
		disabled = false,
		invalid = false,
		onchange,
	}: {
		id?: string;
		value?: string;
		items?: { value: string; label: string; hint?: string }[];
		placeholder?: string;
		searchPlaceholder?: string;
		emptyText?: string;
		class?: string;
		disabled?: boolean;
		invalid?: boolean;
		onchange?: (value: string) => void;
	} = $props();

	let open = $state(false);
	let triggerRef = $state<HTMLButtonElement | null>(null);

	const selected = $derived(items.find((i) => i.value === value));

	function select(next: string) {
		value = next;
		open = false;
		onchange?.(next);
		tick().then(() => triggerRef?.focus());
	}
</script>

<Popover.Root bind:open>
	<Popover.Trigger bind:ref={triggerRef} {disabled}>
		{#snippet child({ props })}
			<button
				{...props}
				type="button"
				{id}
				role="combobox"
				aria-expanded={open}
				aria-invalid={invalid || undefined}
				data-slot="combobox-trigger"
				class={cn(
					"border-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 flex h-10 w-full min-w-0 items-center justify-between gap-2 rounded-none border bg-transparent px-3 py-1.5 text-left text-sm transition-[color,box-shadow] outline-none focus-visible:ring-3 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 data-[state=open]:border-ring",
					className,
				)}
			>
				{#if selected}
					<span class="min-w-0 flex-1 truncate">{selected.label}</span>
					{#if selected.hint}
						<!-- Same treatment as the dropdown item: hint right-aligned, text-xs, no
						     " · " separator - one value must not be rendered two ways. -->
						<span class="text-muted-foreground shrink-0 truncate text-xs">{selected.hint}</span>
					{/if}
				{:else}
					<span class="min-w-0 flex-1 truncate text-muted-foreground">{placeholder}</span>
				{/if}
				<ChevronsUpDown class="size-4 shrink-0 opacity-50" />
			</button>
		{/snippet}
	</Popover.Trigger>
	<Popover.Content class="w-[var(--bits-floating-anchor-width)] p-0" align="start">
		<Command.Root>
			<Command.Input placeholder={searchPlaceholder} />
			<Command.List class="max-h-64 overflow-y-auto">
				<Command.Empty>{emptyText}</Command.Empty>
				<Command.Group>
					{#each items as item (item.value)}
						<Command.Item
							value={item.hint ? `${item.label} ${item.hint}` : item.label}
							data-checked={value === item.value}
							class="px-3"
							onSelect={() => select(item.value)}
						>
							<span class="min-w-0 flex-1 truncate">{item.label}</span>
							{#if item.hint}
								<span class="text-muted-foreground shrink-0 truncate text-xs">{item.hint}</span>
							{/if}
						</Command.Item>
					{/each}
				</Command.Group>
			</Command.List>
		</Command.Root>
	</Popover.Content>
</Popover.Root>
