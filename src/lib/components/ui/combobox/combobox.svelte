<script lang="ts">
	import { Combobox as ComboboxPrimitive } from "bits-ui";
	import type { ComboboxSingleRootProps } from "bits-ui";

	let {
		type = "single",
		value = $bindable(),
		onValueChange,
		disabled = false,
		required = false,
		name,
		open = $bindable(false),
		onOpenChange,
		children,
		...rest
	}: ComboboxSingleRootProps = $props();
</script>

<ComboboxPrimitive.Root {type} bind:value {disabled} {required} {name} bind:open onOpenChange={onOpenChange} {onValueChange} {...rest}>
	{@render children?.()}
</ComboboxPrimitive.Root>