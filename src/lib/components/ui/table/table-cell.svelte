<script lang="ts">
	// patched: table-rhythm overrides. tests/unit/ui-overrides.test.ts pins this marker. Regeneration overwrites it; reapply the overrides.
	import { cn, type WithElementRef } from "$lib/utils.js";
	import type { HTMLTdAttributes } from "svelte/elements";

	let { ref = $bindable(null), class: className, children, ...restProps }: WithElementRef<HTMLTdAttributes> = $props();
</script>

<td
	bind:this={ref}
	data-slot="table-cell"
	class={cn(
		// `h-10` is border-box and includes the row separator (`border-b`), so a
		// single-line row is exactly as tall as the `h-10` header, and the 32px
		// row-action buttons fit inside it with the slim `py-1`. Taller content
		// (badges, hints) grows the row.
		"h-10 border-b px-3 py-1 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0",
		className,
	)}
	{...restProps}
>
	{@render children?.()}
</td>
