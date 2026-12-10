<script lang="ts">
	// patched: table-rhythm overrides. tests/unit/ui-overrides.test.ts pins this marker. Regeneration overwrites it; reapply the overrides.
	import { cn, type WithElementRef } from "$lib/utils.js";
	import type { HTMLAttributes } from "svelte/elements";

	let {
		ref = $bindable(null),
		class: className,
		children,
		...restProps
	}: WithElementRef<HTMLAttributes<HTMLTableSectionElement>> = $props();
</script>

<tfoot
	bind:this={ref}
	data-slot="table-footer"
	class={cn(
		// The totals row is the table's last row: its cells must not carry the row
		// separator (`table-cell` puts `border-b` on every cell), or the footer
		// grows a stray line under it that the old row-level border never had.
		"bg-muted/50 border-t font-medium [&_td]:border-b-0",
		className,
	)}
	{...restProps}
>
	{@render children?.()}
</tfoot>
