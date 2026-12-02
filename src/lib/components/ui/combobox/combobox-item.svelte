<script lang="ts">
	import { Combobox as ComboboxPrimitive } from "bits-ui";
	import { Check, ChevronDown } from "@lucide/svelte";
	import { cn, type WithoutChild } from "$lib/utils.js";

	let {
		ref = $bindable(null),
		value = "",
		disabled = false,
		class: className,
		children,
		...restProps
	}: WithoutChild<ComboboxPrimitive.ItemProps> = $props();
</script>

<ComboboxPrimitive.Item
	bind:ref
	{value}
	{disabled}
	class={cn(
		"flex relative flex select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none transition-colors data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[selected]:bg-accent data-[selected]:text-accent-foreground",
		className,
	)}
	{...restProps}
>
	<ChevronDown class="absolute right-2 size-4 opacity-0" />
	<Check class="absolute left-2 size-4 opacity-0" />
	{children || value}
</ComboboxPrimitive.Item>
