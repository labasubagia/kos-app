<script lang="ts">
	import { Combobox as ComboboxPrimitive } from "bits-ui";
	import { cn, type WithoutChild } from "$lib/utils.js";
	import type { ComponentProps } from "svelte";

	let {
		ref = $bindable(null),
		class: className,
		...restProps
	}: WithoutChild<ComponentProps<typeof ComboboxPrimitive.Separator>> = $props();
</script>

<ComboboxPrimitive.Separator
	bind:ref
	class={cn("-mx-1 h-px bg-border", className)}
	{...restProps}
/>