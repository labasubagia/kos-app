<script lang="ts">
	import { Combobox as ComboboxPrimitive } from "bits-ui";
	import { cn, type WithoutChild } from "$lib/utils.js";
	import { Portal } from "bits-ui";

	let {
		ref = $bindable(null),
		class: className,
		sideOffset = 4,
		preventScroll = true,
		children,
		...restProps
	}: WithoutChild<ComboboxPrimitive.ContentProps> = $props();
</script>

<Portal>
	<ComboboxPrimitive.Content
		bind:ref
		{sideOffset}
		{preventScroll}
		class={cn(
			"min-w-[200px] z-50 rounded-md border border-popover-border bg-popover px-1 py-1.5 text-popover-foreground shadow-md outline-none data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:zoom-out-95 data-open:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2",
			className,
		)}
		{...restProps}
	>
		{@render children?.()}
	</ComboboxPrimitive.Content>
</Portal>
