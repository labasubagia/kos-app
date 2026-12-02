<script lang="ts">
	import { Combobox as ComboboxPrimitive } from "bits-ui";
	import type { Snippet } from "svelte";

	let { children }: { children: Snippet } = $props();
</script>

<ComboboxPrimitive.Group>
	{@render children()}
</ComboboxPrimitive.Group>
