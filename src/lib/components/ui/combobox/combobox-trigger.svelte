<script lang="ts">
	import { Combobox as ComboboxPrimitive } from "bits-ui";
	import { ChevronDown } from "@lucide/svelte";
	import { cn, type WithoutChild } from "$lib/utils.js";

	let {
		ref = $bindable(null),
		class: className,
		disabled = false,
		children,
		...restProps
	}: WithoutChild<ComboboxPrimitive.TriggerProps> = $props();
</script>

<ComboboxPrimitive.Trigger
	bind:ref
	{disabled}
	class={cn(
		"flex h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
		className,
	)}
	{...restProps}
>
	{@render children?.()}
	<ChevronDown class="size-4 opacity-50" />
</ComboboxPrimitive.Trigger>
