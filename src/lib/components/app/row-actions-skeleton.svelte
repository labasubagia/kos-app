<script lang="ts">
	import { Skeleton } from "$lib/components/ui/skeleton";

	// Mirrors `row-actions.svelte` exactly — same size, same gap — so the actions
	// column does not jump when the rows arrive.
	let { count = 1 }: { count?: number } = $props();
</script>

<div class="-my-1 flex items-center justify-end gap-1">
	{#each Array(count) as _, index (index)}
		<Skeleton class="size-8" />
	{/each}
</div>
