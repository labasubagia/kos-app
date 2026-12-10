<script lang="ts">
	// patched: table-rhythm overrides. tests/unit/ui-overrides.test.ts pins this marker. Regeneration overwrites it; reapply the overrides.
	import { cn, type WithElementRef } from "$lib/utils.js";
	import type { HTMLAttributes } from "svelte/elements";

	let {
		ref = $bindable(null),
		class: className,
		children,
		...restProps
	}: WithElementRef<HTMLAttributes<HTMLTableRowElement>> = $props();
</script>

<tr
	bind:this={ref}
	data-slot="table-row"
	class={cn(
		// No `border-b` here on purpose: the row separator lives on the cells
		// (`table-cell`), so a cell's `h-10` is border-box and every row — header
		// and data — measures the same 40px despite the collapsed border.
		"hover:bg-muted/50 data-[state=selected]:bg-muted transition-colors has-aria-expanded:bg-muted/50",
		className,
	)}
	{...restProps}
>
	{@render children?.()}
</tr>
