<script lang="ts">
	// patched: table-rhythm overrides. tests/unit/ui-overrides.test.ts pins this marker. Regeneration overwrites it; reapply the overrides.
	import { cn, type WithElementRef } from "$lib/utils.js";
	import type { HTMLThAttributes } from "svelte/elements";

	let { ref = $bindable(null), class: className, children, ...restProps }: WithElementRef<HTMLThAttributes> = $props();
</script>

<th
	bind:this={ref}
	data-slot="table-head"
	class={cn(
		// Same height as a data row (cells carry the matching `h-10` minimum), so a
		// header and its rows align instead of the header reading as a caption
		// above them.
		"text-foreground h-10 px-3 text-left align-middle font-medium whitespace-nowrap [&:has([role=checkbox])]:pr-0",
		className,
	)}
	{...restProps}
>
	{@render children?.()}
</th>
